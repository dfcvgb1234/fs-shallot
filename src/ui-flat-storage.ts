import type { World } from "@dylanebert/shallot";
import { CROP_TYPES, type Grain, GRAINS } from "./fields/crop-types";
import { GOODS } from "./goods";
import { look, send } from "./protocol";
import { element } from "./ui-fields";
import { bayLines } from "./ui-structures";

const css = ([r, g, b]: readonly number[]) => `rgb(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)})`;
const liters = (amount: number) => Math.round(amount).toLocaleString("en");
const section = (title: string) => element("div", { className: "card-section" }, title);
const write = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text;
};

/** Rows of a flat grain storage's card: how many compartments it has, what is in each and which grain it is for, and what is parked in it. `update` keeps the live figures current. Null while nothing is known of it. */
export function flatStorageRows(world: World, id: number): { rows: HTMLElement[]; update(): void } | null {
    const first = look(world, "flatStorage", { id });
    const kept = look(world, "parking", { id });
    if (!first || !kept) return null;

    const whole = first.compartments.reduce((sum, { capacity }) => sum + capacity, 0);
    const counts = first.divide.map((_, i) => {
        const button = element("button", { className: "button storage-divide" }, String(i + 1));
        button.addEventListener("click", () => send(world, { type: "divideStorage", storage: id, count: i + 1 }).then(update));
        return button;
    });
    const loader = element("div", { className: "field-hint muted storage-loader" });
    const why = element("div", { className: "field-hint muted storage-problem" });

    // The card is made anew when it is divided otherwise.
    const compartments = first.compartments.map(({ capacity }, i) => {
        const level = element("span", {});
        const amount = element("span", { className: "stock-amount" });
        const choice = element(
            "select",
            { className: "control-input storage-grain", title: "What may be brought to this compartment" },
            element("option", { value: "" }, "Any grain"),
            ...GRAINS.map((grain) => element("option", { value: grain }, `Only ${CROP_TYPES[grain].grain}`)),
        );
        choice.addEventListener("change", () => {
            choice.blur();
            send(world, { type: "reserveCompartment", storage: id, compartment: i, grain: (choice.value || null) as Grain | null }).then(update);
        });
        const node = element("div", { className: "compartment" }, element("span", { className: "bay-number" }, String(i + 1)), element("div", { className: "bar" }, level), amount, choice);
        return {
            node,
            show({ holds, there, reserved, problems }: (typeof first.compartments)[number]) {
                const width = `${((there / capacity) * 100).toFixed(1)}%`;
                if (level.style.width !== width) level.style.width = width;
                if (holds) level.style.background = css(GOODS[holds].color);
                write(amount, `${holds ? `${GOODS[holds].name} · ` : ""}${liters(there)} of ${liters(capacity)} L`);
                for (const [g, problem] of problems.entries()) {
                    const option = choice.options[g + 1]!;
                    option.disabled = problem !== null;
                    option.title = problem ?? "";
                }
                if (document.activeElement !== choice) choice.value = reserved ?? "";
            },
        };
    });
    const bays = bayLines(world);

    function update(): void {
        const now = look(world, "flatStorage", { id });
        const parking = look(world, "parking", { id });
        if (parking) bays.update(parking);
        if (!now || now.compartments.length !== compartments.length) return;
        for (const [i, button] of counts.entries()) {
            const problem = now.divide[i]!;
            button.disabled = problem !== null;
            button.title = problem ?? (i ? `${i + 1} compartments of ${liters(whole / (i + 1))} L` : `One compartment of ${liters(whole)} L`);
            button.classList.toggle("active", i + 1 === now.compartments.length);
        }
        write(loader, `${now.loader}.`);
        // What keeps it from more of them, or from fewer.
        const problems = now.divide.flatMap((problem, i) => (problem ? [{ problem, count: i + 1 }] : []));
        write(why, problems.length ? `${new Set(problems.map(({ problem }) => problem)).size === 1 && problems.length > 1 ? "" : `Not in ${problems[0]!.count}: `}${problems[0]!.problem}.` : "");
        why.hidden = !why.textContent;
        for (const [i, compartment] of compartments.entries()) compartment.show(now.compartments[i]!);
    }
    update();
    return {
        rows: [
            section("Compartments"),
            element("div", { className: "takes-row" }, ...counts),
            why,
            ...compartments.map(({ node }) => node),
            section("Loader"),
            loader,
            section("Parking space"),
            bays.node,
        ],
        update,
    };
}
