import type { World } from "@dylanebert/shallot";
import { drivers, PathDebug, pathColor, type PathStep, pathSteps, postTop } from "./path-debug";
import { projectToScreen } from "./picking";
import { RtsCamera } from "./rts-camera";
import { element } from "./ui-fields";
import type { Vehicle } from "./vehicles";

/** Most labels on the map at once. */
const MOST_LABELS = 60;
const LABEL_HEIGHT = 18;

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;
const numbers = ({ first, last }: PathStep) => (first === last ? `${first}` : `${first}–${last}`);
const kmh = (speed: number) => `${Math.round(speed * 3.6)} km/h`;

/** The line under a vehicle's name: what it does now, and how far along its path it is. */
function summary(vehicle: Vehicle, steps: readonly PathStep[]): string {
    const next = steps[0];
    if (!next) return vehicle.task ? `${vehicle.task} · standing still` : "Parked";
    const pace = vehicle.holding ? "holding" : kmh(vehicle.speed);
    return `${vehicle.task ?? "Driving"} · ${pace} · waypoint ${next.first} of ${vehicle.path.length}`;
}

const stepText = (step: PathStep) => `${step.why}${step.stop ? " · stops here until sent on" : ""}`;

/** The Debug section of the panel: turns vehicle paths on and off, as the V key does. */
export function debugSection(world: World): { node: HTMLElement; update(): void } {
    const debug = world.resource(PathDebug);
    const enabled = element("input", { type: "checkbox", checked: debug.enabled });
    enabled.addEventListener("change", () => (debug.enabled = enabled.checked));
    const node = element(
        "details",
        { className: "section" },
        element("summary", {}, "Debug"),
        element("div", { className: "hint" }, "Where each vehicle is going, and what each waypoint is for"),
        element("label", { className: "switch-row" }, enabled, element("span", { className: "switch" }), element("span", {}, "Vehicle paths (V)")),
    );
    return {
        node,
        update() {
            if (enabled.checked !== debug.enabled) enabled.checked = debug.enabled;
        },
    };
}

/** While path debugging is on: a label at each waypoint on the map, and every vehicle's waypoints in a list. */
export function pathOverlay(world: World): { labels: HTMLElement; panel: HTMLElement; update(): void } {
    const debug = world.resource(PathDebug);
    const labels = element("div", { className: "path-labels" });
    const pool: HTMLElement[] = [];
    const list = element("div", { className: "path-list" });
    const close = element("button", { className: "button", title: "Hide vehicle paths (V)" }, "×");
    close.addEventListener("click", () => (debug.enabled = false));
    const panel = element(
        "div",
        { className: "path-panel" },
        element("div", { className: "card-head" }, element("span", { className: "card-title" }, "Vehicle paths"), close),
        list,
    );
    /** what the list was built for; its live numbers are written in place */
    let shown = "";
    let live: { vehicle: Vehicle; summary: HTMLElement; distances: HTMLElement[] }[] = [];

    const rebuild = (all: { vehicle: Vehicle; steps: PathStep[] }[]) => {
        live = [];
        list.replaceChildren(
            ...all.map(({ vehicle, steps }) => {
                const swatch = element("span", { className: "swatch" });
                swatch.style.background = hex(pathColor(world, vehicle));
                const line = element("div", { className: "path-summary" });
                const distances = steps.map(() => element("span", { className: "path-distance" }));
                live.push({ vehicle, summary: line, distances });
                return element(
                    "div",
                    { className: "path-vehicle" },
                    element("div", { className: "path-name" }, swatch, vehicle.model),
                    line,
                    ...steps.map((step, i) =>
                        element(
                            "div",
                            { className: `path-step${i ? "" : " current"}${step.reverse ? " reverse" : ""}`, title: `Up to ${kmh(step.speed)}` },
                            element("span", { className: "path-number" }, numbers(step)),
                            element("span", {}, stepText(step)),
                            distances[i]!,
                        ),
                    ),
                );
            }),
        );
        if (!all.length) list.replaceChildren(element("div", { className: "muted" }, "No vehicles yet. Buy one in a vehicle barn."));
    };

    const placeLabels = (all: { vehicle: Vehicle; steps: PathStep[] }[]) => {
        const { camera } = world.resource(RtsCamera);
        const taken: [x: number, y: number, width: number][] = [];
        // Every vehicle's next waypoint first, then the ones after it: where labels would overlap, the sooner stays.
        const wanted = all
            .flatMap(({ vehicle, steps }) => steps.map((step, i) => ({ vehicle, step, i })))
            .sort((a, b) => a.i - b.i);
        let used = 0;
        for (const { vehicle, step, i } of wanted) {
            if (used >= MOST_LABELS) break;
            const at = projectToScreen(world, camera, postTop(world, step.at, i === 0));
            if (!at || at[0] < 0 || at[1] < 0 || at[0] > labels.clientWidth || at[1] > labels.clientHeight) continue;
            const text = `${numbers(step)} · ${stepText(step)}`;
            const width = text.length * 6.2 + 14;
            const [x, y] = [at[0], at[1] - LABEL_HEIGHT / 2];
            if (taken.some(([tx, ty, w]) => Math.abs(tx - x) < (w + width) / 2 && Math.abs(ty - y) < LABEL_HEIGHT)) continue;
            taken.push([x, y, width]);
            let label = pool[used];
            if (!label) labels.append((label = pool[used] = element("div", { className: "path-label" })));
            used++;
            label.hidden = false;
            label.className = `path-label${i ? "" : " current"}`;
            if (label.textContent !== text) label.textContent = text;
            label.style.borderColor = step.reverse ? "#ff4d3d" : hex(pathColor(world, vehicle));
            label.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        }
        for (const label of pool.slice(used)) label.hidden = true;
    };

    return {
        labels,
        panel,
        update() {
            labels.hidden = panel.hidden = !debug.enabled;
            if (!debug.enabled) return;
            const all = drivers(world).map((vehicle) => ({ vehicle, steps: pathSteps(vehicle) }));
            const key = all.map(({ vehicle, steps }) => `${vehicle.model}:${steps.map((s) => `${numbers(s)}${stepText(s)}`).join()}`).join("|");
            if (key !== shown) {
                shown = key;
                rebuild(all);
            }
            live.forEach((row, v) => {
                const { vehicle, steps } = all[v]!;
                const text = summary(vehicle, steps);
                if (row.summary.textContent !== text) row.summary.textContent = text;
                row.distances.forEach((node, i) => {
                    const left = `${Math.round(steps[i]!.distance)} m`;
                    if (node.textContent !== left) node.textContent = left;
                });
            });
            placeLabels(all);
        },
    };
}
