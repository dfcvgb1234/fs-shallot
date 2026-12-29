import type { World } from "@dylanebert/shallot";
import { cropMonths, CROP_TYPES, CROPS } from "./fields";
import { FALLOW_GAIN, MAX_STEPS, REPEAT_LOSS, type Step } from "./fields/rotation";
import { ask, look, type PanelData, send } from "./protocol";
import { deleteButton, element, type FieldData, yieldText } from "./ui-fields";
import { landUnit } from "./units";

type Rotation = PanelData<"rotations">[number];
type Effect = Rotation["steps"][number]["effect"];

const stepName = (step: Step) => (step === "fallow" ? "Fallow year" : CROP_TYPES[step].name);
const stepMonths = (step: Step) =>
    step === "fallow" ? "The field rests" : cropMonths(step);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Whether a list or a text box in here is in use, which building it anew would take away. */
export function inUse(node: HTMLElement): boolean {
    const active = document.activeElement;
    return node.contains(active) && (active instanceof HTMLSelectElement || (active instanceof HTMLInputElement && active.type === "text"));
}

/** What a step's place in the rotation does to its yield, as a stamp. */
function effectTag(effect: Effect): HTMLElement[] {
    if (!effect) return [];
    const tag = element(
        "span",
        { className: "tag", title: effect === "rested" ? "After a fallow year a crop gives more" : "A crop that follows itself gives less" },
        effect === "rested" ? `+${FALLOW_GAIN * 100}% rested` : `−${REPEAT_LOSS * 100}% repeat`,
    );
    if (effect === "repeat") tag.dataset.tone = "due";
    return [tag];
}

/** A list to choose a rotation from, with working by hand first. */
export function rotationPicker(rotations: readonly Pick<Rotation, "id" | "name">[], className: string, chosen: number, pick: (id: number) => void): HTMLSelectElement {
    const select = element(
        "select",
        { className: `control-input ${className}`, title: "What the field grows in turn. It is sown and harvested by itself" },
        element("option", { value: "0" }, "By hand"),
        ...rotations.map((r) => element("option", { value: String(r.id) }, r.name)),
    );
    select.value = String(chosen);
    select.addEventListener("change", () => {
        select.blur();
        pick(Number(select.value));
    });
    return select;
}

/** Rows for a field's rotation: the choice of one, and its steps with the one that comes next. */
export function rotationRows(world: World, { id: field, rotation, rotations }: FieldData): HTMLElement[] {
    const picker = element(
        "label",
        { className: "row rotation-choice" },
        element("span", { className: "stat-label" }, "Rotation"),
        rotationPicker(rotations, "rotation-pick", rotation?.id ?? 0, (id) => send(world, { type: "assignRotation", fields: [field], rotation: id })),
    );
    if (!rotation) return [picker];
    const { next } = rotation;
    return [
        picker,
        ...rotation.steps.map(({ step, effect, yield: gives }, i) => {
            const button = element(
                "button",
                { className: `crop-row rotation-step${i === next ? " active" : ""}`, title: i === next ? "Comes next" : `Go on with ${stepName(step).toLowerCase()} next` },
                element("span", { className: "crop-name" }, `${i + 1}. ${stepName(step)}`, ...(i === next ? [element("span", { className: "step-next" }, " · next")] : [])),
                element("span", { className: "step-marks" }, ...effectTag(effect)),
                element("span", { className: "crop-months" }, stepMonths(step)),
                element("span", { className: "crop-yield" }, step === "fallow" || gives === null ? "" : yieldText(world, gives, step)),
            );
            button.addEventListener("click", () => {
                if (i !== next) send(world, { type: "chooseStep", field, step: i });
            });
            return button;
        }),
    ];
}

/** What a field with a rotation waits for, or needs from the player, and the button that leaves out what is next. */
export function rotationStatus(world: World, { id, note, bare, rotation, states }: FieldData): HTMLElement[] {
    if (!rotation) return [];
    const { need, care, plans } = rotation;
    const next = rotation.next === null ? null : rotation.steps[rotation.next]!.step;
    const rows: HTMLElement[] = [];
    if (note) rows.push(element("div", { className: "field-hint muted" }, `${note}.`));
    if (need) rows.push(element("div", { className: "field-hint harvest-hint" }, `${need}.`));
    if (care) rows.push(element("div", { className: "field-hint muted" }, `${care}.`));
    if (!need && bare && next) rows.push(element("div", { className: "field-hint rotation-plans" }, next === "fallow" ? `${plans}.` : `Next sowing: ${plans.replace(/^./, (c) => c.toLowerCase())}.`));
    if (next && (bare || states.sow === "waiting")) {
        const skip = element("button", { className: "button skip-step", title: "Leave it out this time and go on with what comes after" }, next === "fallow" ? "Skip the rest" : "Skip this crop");
        skip.addEventListener("click", () => send(world, { type: "skipStep", field: id }));
        rows.push(skip);
    }
    return rows;
}

/** The Fields panel's page of rotations: each with its steps, which open for changing. */
export function rotationsPage(world: World): { node: HTMLElement; update(): void } {
    const list = element("div", { className: "list-rows rotation-list" });
    const create = element("button", { className: "button primary new-rotation" }, "New rotation");
    let open = 0;
    let shown = "";
    create.addEventListener("click", async () => {
        await send(world, { type: "newRotation" });
        open = (await ask(world, "rotations"))?.at(-1)?.id ?? 0;
        shown = "";
        update();
        list.lastElementChild?.scrollIntoView({ block: "nearest" });
    });
    const node = element(
        "div",
        { className: "rotations-page" },
        element("div", { className: "hint" }, "What fields grow in turn. A field with a rotation is worked, sown, looked after and harvested by itself, and a change reaches every field that uses it."),
        list,
        create,
    );

    const editor = (rotation: Rotation): HTMLElement[] => {
        const { id, steps } = rotation;
        const small = (text: string, title: string, disabled: boolean, press: () => void) => {
            const button = element("button", { className: "button step-button", title, disabled }, text);
            button.addEventListener("click", press);
            return button;
        };
        const add = [...CROPS, "fallow" as const].map((step) => {
            const full = steps.length >= MAX_STEPS;
            const rested = step === "fallow" && steps.at(-1)?.step === "fallow";
            const button = element("button", { className: "button add-step", disabled: full || rested, title: full ? `At most ${MAX_STEPS} steps` : stepMonths(step) }, `+ ${stepName(step)}`);
            button.addEventListener("click", () => send(world, { type: "addStep", rotation: id, step }));
            return button;
        });
        const check = (care: "fertilize" | "herbicide" | "irrigate", label: string, title: string) => {
            const box = element("input", { type: "checkbox", className: `rotation-${care}`, checked: rotation[care] });
            box.addEventListener("change", () => {
                box.blur();
                send(world, { type: "setCare", rotation: id, care, on: box.checked });
            });
            return element("label", { className: "tick-label rotation-care", title }, box, label);
        };
        const name = element("input", { className: "control-input rotation-name", type: "text", value: rotation.name, maxLength: 40, title: "Name" });
        name.addEventListener("change", () => send(world, { type: "renameRotation", rotation: id, name: name.value }));
        name.addEventListener("keydown", (event) => {
            if (event.key === "Enter") name.blur();
        });
        const bale = element("input", { type: "checkbox", className: "rotation-bale", checked: rotation.bale });
        bale.addEventListener("change", () => send(world, { type: "setCare", rotation: id, care: "bale", on: bale.checked }));
        const straw = element("label", { className: "tick-label", title: "Before the soil is worked, if there is time: with a baler, a self-loading bale trailer and a hay shelter. Maize leaves no straw to bale. Hay is always baled" }, bale, "Bale straw after each harvest");
        return [
            name,
            ...steps.map(({ step, effect }, i) =>
                element(
                    "div",
                    { className: "step-row" },
                    element("span", { className: "crop-name" }, `${i + 1}. ${stepName(step)}`),
                    element("span", { className: "step-marks" }, ...effectTag(effect)),
                    small("↑", "Move up", i === 0, () => send(world, { type: "moveStepUp", rotation: id, at: i })),
                    small("×", "Take out", false, () => send(world, { type: "removeStep", rotation: id, at: i })),
                ),
            ),
            element("div", { className: "add-steps" }, ...add),
            check("fertilize", "Fertilize crops", "With manure before sowing, if you have a manure spreader and enough of it in store. Else once each crop has sprouted, with a sprayer if you have one and a spreader if not, and what is in store"),
            check("herbicide", "Spray weeds", "Once weeds have come up, if you have a sprayer and herbicide"),
            check("irrigate", "Water dry crops", "When the soil gets too dry, with a water tanker and a water tank or pump to fill it at. Sprinklers do their part without it"),
            straw,
            deleteButton(world, `rotation ${id}`, "Its fields are worked by hand again", () => send(world, { type: "removeRotation", rotation: id }), "Delete rotation"),
        ];
    };

    function update(): void {
        const rotations = look(world, "rotations");
        if (!rotations) return;
        const key = JSON.stringify([open, rotations, landUnit(world)]);
        if (key === shown || inUse(list)) return;
        shown = key;
        const top = list.scrollTop;
        list.replaceChildren(
            ...rotations.map((rotation) => {
                const { harvests, years, fields } = rotation;
                const head = element(
                    "button",
                    { className: `field-row rotation-row${rotation.id === open ? " selected" : ""}` },
                    element("span", { className: "field-name" }, rotation.name),
                    element("span", { className: "rotation-pace" }, harvests ? `${plural(harvests, "harvest")} in ${plural(years, "year")}` : "No crops yet"),
                    element("span", { className: "field-size" }, plural(fields, "field")),
                );
                head.addEventListener("click", () => {
                    open = open === rotation.id ? 0 : rotation.id;
                });
                return element("div", { className: "rotation" }, head, ...(rotation.id === open ? [element("div", { className: "rotation-edit" }, ...editor(rotation))] : []));
            }),
        );
        list.scrollTop = top;
    }
    return { node, update };
}
