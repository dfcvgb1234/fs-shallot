import type { World } from "@dylanebert/shallot";
import { soilKnown } from "./countryside/samples";
import { monthNames } from "./economy/clock";
import { CROP_TYPES, CROPS, type Field, Fields } from "./fields";
import { attention, careProblem, chooseStep, plansText, skipStep } from "./fields/automation";
import {
    addStep,
    assignRotation,
    createRotation,
    cycle,
    deleteRotation,
    FALLOW_GAIN,
    MAX_STEPS,
    moveStepUp,
    nextStep,
    removeStep,
    renameRotation,
    setBaling,
    REPEAT_LOSS,
    type Rotation,
    rotationOf,
    Rotations,
    setCare,
    type Step,
    stepEffect,
} from "./fields/rotation";
import { groundYield, sowStatus } from "./fields/sowing";
import { deleteButton, element, perHectare } from "./ui-fields";

const stepName = (step: Step) => (step === "fallow" ? "Fallow year" : CROP_TYPES[step].name);
const stepMonths = (step: Step) =>
    step === "fallow" ? "The field rests" : `Sow ${monthNames(CROP_TYPES[step].sow, "–", true)} · harvest ${monthNames(CROP_TYPES[step].harvest, "–", true)}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Whether a list or a text box in here is in use, which building it anew would take away. */
export function inUse(node: HTMLElement): boolean {
    const active = document.activeElement;
    return node.contains(active) && (active instanceof HTMLSelectElement || (active instanceof HTMLInputElement && active.type === "text"));
}

/** What a step's place in the rotation does to its yield, as a stamp. */
function effectTag(steps: readonly Step[], i: number): HTMLElement[] {
    const effect = stepEffect(steps, i);
    if (!effect) return [];
    const tag = element(
        "span",
        { className: "tag", title: effect === "rested" ? "After a fallow year a crop gives more" : "A crop that follows itself gives less" },
        effect === "rested" ? `+${FALLOW_GAIN * 100}% rested` : `−${REPEAT_LOSS * 100}% repeat`,
    );
    if (effect === "repeat") tag.dataset.tone = "due";
    return [tag];
}

/** What a step's place in the rotation multiplies its yield by. */
function stepFactor(steps: readonly Step[], i: number): number {
    const effect = stepEffect(steps, i);
    return effect === "rested" ? 1 + FALLOW_GAIN : effect === "repeat" ? 1 - REPEAT_LOSS : 1;
}

/** A list to choose a rotation from, with working by hand first. */
export function rotationPicker(world: World, className: string, chosen: number, pick: (id: number) => void): HTMLSelectElement {
    const select = element(
        "select",
        { className: `control-input ${className}`, title: "What the field grows in turn. It is sown and harvested by itself" },
        element("option", { value: "0" }, "By hand"),
        ...world.resource(Rotations).list.map((r) => element("option", { value: String(r.id) }, r.name)),
    );
    select.value = String(chosen);
    select.addEventListener("change", () => {
        select.blur();
        pick(Number(select.value));
    });
    return select;
}

/** Rows for a field's rotation: the choice of one, and its steps with the one that comes next. */
export function rotationRows(world: World, field: Field): HTMLElement[] {
    const picker = element(
        "label",
        { className: "row rotation-choice" },
        element("span", { className: "stat-label" }, "Rotation"),
        rotationPicker(world, "rotation-pick", field.rotation, (id) => assignRotation(world, [field.id], id)),
    );
    const rotation = rotationOf(world, field);
    if (!rotation) return [picker];
    const known = soilKnown(world, field.points);
    const next = nextStep(world, field) === null ? -1 : field.step % rotation.steps.length;
    return [
        picker,
        ...rotation.steps.map((step, i) => {
            const button = element(
                "button",
                { className: `crop-row rotation-step${i === next ? " active" : ""}`, title: i === next ? "Comes next" : `Go on with ${stepName(step).toLowerCase()} next` },
                element("span", { className: "crop-name" }, `${i + 1}. ${stepName(step)}`, ...(i === next ? [element("span", { className: "step-next" }, " · next")] : [])),
                element("span", { className: "step-marks" }, ...effectTag(rotation.steps, i)),
                element("span", { className: "crop-months" }, stepMonths(step)),
                element("span", { className: "crop-yield" }, step === "fallow" || !known ? "" : `${perHectare(groundYield(world, field.id, step) * stepFactor(rotation.steps, i))} L/ha`),
            );
            button.addEventListener("click", () => {
                if (i !== next) chooseStep(world, field, i);
            });
            return button;
        }),
    ];
}

/** What a field with a rotation waits for, or needs from the player, and the button that leaves out what is next. */
export function rotationStatus(world: World, field: Field, bare: boolean): HTMLElement[] {
    const need = attention(world, field);
    const care = need ? null : careProblem(world, field);
    const next = nextStep(world, field);
    const waiting = sowStatus(world, field.id).state === "waiting";
    const rows: HTMLElement[] = [];
    if (field.note) rows.push(element("div", { className: "field-hint muted" }, `${field.note}.`));
    if (need) rows.push(element("div", { className: "field-hint harvest-hint" }, `${need.full}.`));
    if (care) rows.push(element("div", { className: "field-hint muted" }, `${care}.`));
    if (!need && bare && next) rows.push(element("div", { className: "field-hint rotation-plans" }, next === "fallow" ? `${plansText(world, field)}.` : `Next sowing: ${plansText(world, field).replace(/^./, (c) => c.toLowerCase())}.`));
    if (next && (bare || waiting)) {
        const skip = element("button", { className: "button skip-step", title: "Leave it out this time and go on with what comes after" }, next === "fallow" ? "Skip the rest" : "Skip this crop");
        skip.addEventListener("click", () => skipStep(world, field));
        rows.push(skip);
    }
    return rows;
}

/** The Fields panel's page of rotations: each with its steps, which open for changing. */
export function rotationsPage(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Rotations);
    const fields = world.resource(Fields);
    const list = element("div", { className: "list-rows rotation-list" });
    const create = element("button", { className: "button primary new-rotation" }, "New rotation");
    let open = 0;
    let shown = "";
    create.addEventListener("click", () => {
        open = createRotation(world).id;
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
            const rested = step === "fallow" && steps.at(-1) === "fallow";
            const button = element("button", { className: "button add-step", disabled: full || rested, title: full ? `At most ${MAX_STEPS} steps` : stepMonths(step) }, `+ ${stepName(step)}`);
            button.addEventListener("click", () => addStep(world, id, step));
            return button;
        });
        const check = (care: "fertilize" | "herbicide" | "irrigate", label: string, title: string) => {
            const box = element("input", { type: "checkbox", className: `rotation-${care}`, checked: rotation[care] });
            box.addEventListener("change", () => {
                box.blur();
                setCare(world, id, care, box.checked);
            });
            return element("label", { className: "tick-label rotation-care", title }, box, label);
        };
        const name = element("input", { className: "control-input rotation-name", type: "text", value: rotation.name, maxLength: 40, title: "Name" });
        name.addEventListener("change", () => renameRotation(world, id, name.value));
        name.addEventListener("keydown", (event) => {
            if (event.key === "Enter") name.blur();
        });
        const bale = element("input", { type: "checkbox", className: "tick rotation-bale", checked: rotation.bale });
        bale.addEventListener("change", () => setBaling(world, id, bale.checked));
        const straw = element("label", { className: "tick-label", title: "Before the soil is worked, if there is time: with a baler, a self-loading bale trailer and a hay shelter. Maize leaves no straw to bale" }, bale, "Bale straw after each harvest");
        return [
            name,
            ...steps.map((step, i) =>
                element(
                    "div",
                    { className: "step-row" },
                    element("span", { className: "crop-name" }, `${i + 1}. ${stepName(step)}`),
                    element("span", { className: "step-marks" }, ...effectTag(steps, i)),
                    small("↑", "Move up", i === 0, () => moveStepUp(world, id, i)),
                    small("×", "Take out", false, () => removeStep(world, id, i)),
                ),
            ),
            element("div", { className: "add-steps" }, ...add),
            check("fertilize", "Fertilize crops", "Once each crop has sprouted, with a sprayer if you have one and a spreader if not, and what is in store"),
            check("herbicide", "Spray weeds", "Once weeds have come up, if you have a sprayer and herbicide"),
            check("irrigate", "Water dry crops", "When the soil gets too dry, with a water tanker and a water tank or pump to fill it at. Sprinklers do their part without it"),
            straw,
            deleteButton(world, `rotation ${id}`, "Its fields are worked by hand again", () => deleteRotation(world, id), "Delete rotation"),
        ];
    };

    function update(): void {
        const key = `${state.version}:${open}:${fields.list.map((f) => f.rotation).join()}`;
        if (key === shown || inUse(list)) return;
        shown = key;
        const top = list.scrollTop;
        list.replaceChildren(
            ...state.list.map((rotation) => {
                const { harvests, years } = cycle(rotation.steps);
                const used = fields.list.filter((f) => f.rotation === rotation.id).length;
                const head = element(
                    "button",
                    { className: `field-row rotation-row${rotation.id === open ? " selected" : ""}` },
                    element("span", { className: "field-name" }, rotation.name),
                    element("span", { className: "rotation-pace" }, harvests ? `${plural(harvests, "harvest")} in ${plural(years, "year")}` : "No crops yet"),
                    element("span", { className: "field-size" }, plural(used, "field")),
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
