import type { World } from "@dylanebert/shallot";
import { DepthOfField } from "./depth-of-field";
import { FrameStats } from "./frame-stats";
import {
    applySurfaces,
    farmableFraction,
    MAP_SIZES,
    PRESETS,
    randomSeed,
    requestRegenerate,
    Terrain,
    type TerrainSettings,
    waterFraction,
} from "./terrain";
import { buildBar } from "./ui-build";
import { consolePanel } from "./ui-console";
import { decorCard } from "./ui-decor";
import { roadCard, structureCard, vehicleCard } from "./ui-structures";
import { economyBar } from "./ui-economy";
import { fieldCard, fieldsSection, refreshDeleteButtons } from "./ui-fields";
import { planPanel } from "./ui-plan";
import { pathOverlay } from "./ui-paths";
import { shopWindow } from "./ui-shop";
import { vegetationSection } from "./ui-vegetation";

type NumericKey = Exclude<keyof TerrainSettings, "seed" | "size">;

interface Slider {
    key: NumericKey;
    label: string;
    min: number;
    max: number;
    step: number;
    unit?: string;
    hint?: string;
}

interface Group {
    title: string;
    hint: string;
    open?: boolean;
    /** surface sliders only recolor; everything else regenerates */
    surfaces?: boolean;
    sliders: Slider[];
}

const GROUPS: Group[] = [
    {
        title: "Land",
        hint: "Broad shape of the ground",
        open: true,
        sliders: [
            { key: "flatness", label: "Flatness", min: 0, max: 1, step: 0.01, hint: "Presses the land layer toward flat plains" },
            { key: "landHeight", label: "Relief", min: 0, max: 80, step: 1, unit: "m" },
            { key: "landScale", label: "Feature size", min: 300, max: 4000, step: 50, unit: "m" },
        ],
    },
    {
        title: "Hills",
        hint: "Medium bumps on top of the land",
        sliders: [
            { key: "hillHeight", label: "Height", min: 0, max: 30, step: 0.5, unit: "m" },
            { key: "hillScale", label: "Size", min: 100, max: 1000, step: 10, unit: "m" },
            { key: "detail", label: "Roughness", min: 0, max: 2, step: 0.05, unit: "m" },
        ],
    },
    {
        title: "Mountains",
        hint: "Ridged peaks, placed by their own mask noise",
        open: true,
        sliders: [
            { key: "mountainCoverage", label: "Coverage", min: 0, max: 1, step: 0.01 },
            { key: "mountainHeight", label: "Height", min: 0, max: 600, step: 5, unit: "m" },
            { key: "mountainScale", label: "Size", min: 300, max: 4000, step: 50, unit: "m" },
            { key: "ridgeSharpness", label: "Ridge sharpness", min: 0, max: 1, step: 0.01 },
        ],
    },
    {
        title: "Lakes",
        hint: "Basins below the water line",
        open: true,
        sliders: [
            { key: "lakeCoverage", label: "Coverage", min: 0, max: 1, step: 0.01 },
            { key: "lakeDepth", label: "Depth", min: 0, max: 40, step: 0.5, unit: "m" },
            { key: "lakeScale", label: "Size", min: 150, max: 2000, step: 25, unit: "m" },
        ],
    },
    {
        title: "Rivers",
        hint: "Winding channels with low banks",
        sliders: [
            { key: "riverWidth", label: "Width", min: 0, max: 1, step: 0.01 },
            { key: "riverDepth", label: "Depth", min: 0, max: 15, step: 0.25, unit: "m" },
            { key: "riverScale", label: "Meander size", min: 500, max: 4000, step: 50, unit: "m" },
        ],
    },
    {
        title: "Coast",
        hint: "How much the map edge sinks into the sea",
        sliders: [{ key: "coast", label: "Island", min: 0, max: 1, step: 0.01 }],
    },
    {
        title: "Surfaces",
        hint: "Where sand, grass, rock and snow meet (recolor only)",
        surfaces: true,
        sliders: [
            { key: "beachHeight", label: "Beach top", min: 0, max: 10, step: 0.1, unit: "m" },
            { key: "rockLine", label: "Rock line", min: 20, max: 300, step: 1, unit: "m" },
            { key: "snowLine", label: "Snow line", min: 40, max: 600, step: 1, unit: "m" },
        ],
    },
];

function format(value: number, step: number, unit = ""): string {
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
    return `${value.toFixed(digits)}${unit ? ` ${unit}` : ""}`;
}

function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
    ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
}

/** FPS readout in the top-left corner: engine frames counted over half-second windows. */
function fpsCounter(world: World): { node: HTMLElement; frame(now: number): void } {
    const stats = world.resource(FrameStats);
    const value = element("span", { className: "fps-value" }, "–");
    const detail = element("span", { className: "fps-detail" });
    const node = element("div", { className: "fps" }, value, " FPS", detail);
    let windowStart = performance.now();
    let framesAtStart = stats.frames;
    return {
        node,
        frame(now) {
            node.hidden = !stats.shown;
            const elapsed = now - windowStart;
            if (elapsed < 500) return;
            const frames = stats.frames - framesAtStart;
            const fps = (frames * 1000) / elapsed;
            value.textContent = fps.toFixed(0);
            detail.textContent =
                frames > 0
                    ? ` · ${(elapsed / frames).toFixed(1)} ms avg · ${stats.worstMs.toFixed(1)} ms worst`
                    : " · engine not running";
            node.dataset.level = fps >= 55 ? "good" : fps >= 30 ? "ok" : "bad";
            windowStart = now;
            framesAtStart = stats.frames;
            stats.worstMs = 0;
        },
    };
}

/** The Graphics section: depth of field on or off, and how strong. */
function graphicsSection(world: World): { node: HTMLElement; update(): void } {
    const effect = world.resource(DepthOfField);
    const enabled = element("input", { type: "checkbox", checked: effect.enabled });
    const strength = element("input", { type: "range", min: "0", max: "1", step: "0.01" });
    strength.value = String(effect.strength);
    const readout = element("span", { className: "value" });
    const show = () => {
        readout.textContent = format(effect.strength, 0.01);
        strength.disabled = !effect.enabled;
    };
    enabled.addEventListener("change", () => {
        effect.enabled = enabled.checked;
        show();
    });
    strength.addEventListener("input", () => {
        effect.strength = Number(strength.value);
        show();
    });
    show();
    const node = element(
        "details",
        { className: "section" },
        element("summary", {}, "Graphics"),
        element("div", { className: "hint" }, "Blur around the point in focus; fades out as you zoom out"),
        element(
            "label",
            { className: "switch-row" },
            enabled,
            element("span", { className: "switch" }),
            element("span", {}, "Depth of field"),
        ),
        element(
            "label",
            { className: "slider" },
            element("span", { className: "slider-head" }, element("span", {}, "Strength"), readout),
            strength,
        ),
    );
    return {
        node,
        // The console turns it on and off too.
        update() {
            if (enabled.checked === effect.enabled) return;
            enabled.checked = effect.enabled;
            show();
        },
    };
}

/** The HUD: FPS counter, camera help, and the terrain control panel. Mounted through runApp's `ui`. */
export function hud(container: HTMLElement, world: World): () => void {
    const terrain = world.resource(Terrain);
    const settings = terrain.settings;
    const refreshers: (() => void)[] = [];

    // FPS + camera help (top left).
    const fps = fpsCounter(world);
    const help = element(
        "div",
        { className: "help" },
        "WASD / arrows / screen edge: pan · Right-drag: drag map",
        element("br"),
        "Middle-drag or Q/E: rotate · Wheel or +/−: zoom · R: new seed",
        element("br"),
        "Left-click: select what you built, or a vehicle for its stats · Del twice: delete selected · Space: pause · L: plan",
        element("br"),
        "Plan: F field · B vehicle barn · P ground · G roads · H hedges and fences · N plants · X clear plants · T terrain",
        element("br"),
        "Again for the next of a kind · C road shape · V shop · Esc stop · Key left of 1, or F2: console",
    );
    const corner = element("div", { className: "corner" }, fps.node, help);

    // Map section: size, seed, preset.
    const size = element("select", { className: "control-input" });
    for (const value of MAP_SIZES)
        size.append(element("option", { value: String(value) }, `${value / 1024} × ${value / 1024} km`));
    size.addEventListener("change", () => requestRegenerate(world, { size: Number(size.value) }, 0));
    refreshers.push(() => (size.value = String(settings.size)));

    const seed = element("input", { className: "control-input seed", type: "text", spellcheck: false });
    seed.addEventListener("change", () => {
        const parsed = Number.parseInt(seed.value, 16);
        if (Number.isFinite(parsed)) requestRegenerate(world, { seed: parsed >>> 0 }, 0);
        else seed.value = settings.seed.toString(16);
    });
    const dice = element("button", { className: "button", title: "Random seed" }, "Random");
    dice.addEventListener("click", () => requestRegenerate(world, { seed: randomSeed() }, 0));
    refreshers.push(() => (seed.value = settings.seed.toString(16).padStart(8, "0")));

    const preset = element("select", { className: "control-input" });
    preset.append(element("option", { value: "" }, "Choose a preset…"));
    for (const name of Object.keys(PRESETS)) preset.append(element("option", { value: name }, name));
    preset.addEventListener("change", () => {
        const chosen = PRESETS[preset.value];
        if (chosen) requestRegenerate(world, chosen, 0);
        preset.value = "";
    });

    const mapSection = element(
        "div",
        { className: "section map" },
        element("label", { className: "row" }, element("span", {}, "Size"), size),
        element("label", { className: "row" }, element("span", {}, "Seed"), element("span", { className: "seed-row" }, seed, dice)),
        element("label", { className: "row" }, element("span", {}, "Preset"), preset),
    );

    // One collapsible group per noise layer.
    const groups = GROUPS.map((group) => {
        const rows = group.sliders.map((slider) => {
            const input = element("input", {
                type: "range",
                min: String(slider.min),
                max: String(slider.max),
                step: String(slider.step),
            });
            const readout = element("span", { className: "value" });
            const show = () => (readout.textContent = format(settings[slider.key], slider.step, slider.unit));
            input.addEventListener("input", () => {
                settings[slider.key] = Number(input.value);
                show();
                if (group.surfaces) applySurfaces(world);
                else requestRegenerate(world);
            });
            refreshers.push(() => {
                input.value = String(settings[slider.key]);
                show();
            });
            return element(
                "label",
                { className: "slider", title: slider.hint ?? "" },
                element("span", { className: "slider-head" }, element("span", {}, slider.label), readout),
                input,
            );
        });
        return element(
            "details",
            { className: "section", open: group.open ?? false },
            element("summary", { title: group.hint }, group.title),
            element("div", { className: "hint" }, group.hint),
            ...rows,
        );
    });

    const stats = element("div", { className: "stats" });
    refreshers.push(() => {
        const map = terrain.map;
        if (!map) return;
        stats.textContent =
            `Farmable land ${(farmableFraction(map) * 100).toFixed(0)}% · ` +
            `water ${(waterFraction(map) * 100).toFixed(0)}% · ` +
            `built in ${terrain.generateMs.toFixed(0)} ms`;
    });

    const toggle = element("button", { className: "button collapse", title: "Hide or show the panel" }, "Hide");
    const fields = fieldsSection(world);
    const card = fieldCard(world);
    const barnCard = structureCard(world);
    const vehicle = vehicleCard(world);
    const road = roadCard(world);
    const decor = decorCard(world);
    const bar = buildBar(world);
    const economy = economyBar(world);
    const plan = planPanel(world);
    const paths = pathOverlay(world);
    const shop = shopWindow(world);
    const commands = consolePanel(world);
    const graphics = graphicsSection(world);
    const body = element("div", { className: "panel-body" }, fields.node, mapSection, vegetationSection(world), ...groups, graphics.node, stats);
    toggle.addEventListener("click", () => {
        const hidden = body.hidden = !body.hidden;
        toggle.textContent = hidden ? "Terrain" : "Hide";
    });
    const panel = element(
        "div",
        { className: "panel" },
        element("div", { className: "panel-head" }, element("span", {}, "Terrain"), toggle),
        body,
    );

    const nodes = [paths.labels, corner, panel, paths.panel, card.node, barnCard.node, vehicle.node, road.node, decor.node, bar.node, economy.node, plan.node, shop.node, commands.node];
    const cards = [card.node, barnCard.node, road.node, decor.node];
    // A clicked button would take the next Space for itself, which pauses the game.
    for (const node of nodes)
        node.addEventListener("click", ({ target }) => {
            if (target instanceof Element) target.closest("button")?.blur();
        });
    // Letters typed into a name or the seed are text, not shortcuts: keep them from the game's own key listener.
    for (const node of nodes)
        node.addEventListener("keydown", (event) => {
            const { target } = event;
            if (target instanceof HTMLInputElement && target.type !== "range" && target.type !== "checkbox") event.stopPropagation();
        });
    container.append(...nodes);

    let shownVersion = "";
    let frame = 0;
    const tick = (now: number) => {
        fps.frame(now);
        fields.update();
        card.update(terrain.version);
        barnCard.update();
        vehicle.update();
        road.update();
        decor.update();
        bar.update();
        economy.update();
        plan.update();
        shop.update();
        refreshDeleteButtons(world, cards);
        paths.update();
        commands.update();
        graphics.update();
        help.hidden = !paths.panel.hidden;
        // A new map, or edits settled: the terrain panel's statistics change.
        const version = `${terrain.version}.${terrain.settled}`;
        if (version !== shownVersion) {
            shownVersion = version;
            for (const refresh of refreshers) refresh();
        }
        frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    for (const refresh of refreshers) refresh();
    fields.update();
    card.update(terrain.version);
    barnCard.update();
    vehicle.update();
    road.update();
    decor.update();
    bar.update();
    economy.update();
    plan.update();
    shop.update();

    return () => {
        cancelAnimationFrame(frame);
        corner.remove();
        panel.remove();
        card.node.remove();
        barnCard.node.remove();
        vehicle.node.remove();
        road.node.remove();
        decor.node.remove();
        bar.node.remove();
        economy.node.remove();
        plan.node.remove();
        shop.node.remove();
        paths.labels.remove();
        paths.panel.remove();
        commands.dispose();
    };
}
