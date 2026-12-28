import type { World } from "@dylanebert/shallot";
import { send } from "./protocol";
import { element, type FieldData, row, tonnes } from "./ui-fields";

/** What the card of a field says about grass, and the buttons to mow it and bale its hay. */

/** Rows for grass that stands: how far it is, when it can be cut next, and what that gives, which `expected` tells. */
export function swardRows({ growth, rotation }: FieldData, expected: HTMLElement[]): HTMLElement[] {
    const { stage, ripe, sward } = growth!;
    return [
        row("Growing", "Grass", "It stays when it is cut, and grows again"),
        row("Stage", stage),
        row("Next cut", ripe ? "Now" : `From ${sward!.from}`, "Up to three times between May and September. The longer it has grown, the more it gives, until it is old and its hay poorer"),
        ...expected,
        ...(rotation ? [row("Stays", sward!.until === null ? "Year after year" : `Until ${sward!.until}`, "What its rotation says")] : []),
    ];
}

const hint = (text: string, tone = "harvest-hint") => element("div", { className: `field-hint ${tone}` }, `${text}.`);

/** The hay that lies on grass, and buttons for what can be done with it and the grass. A rotation presses them itself. */
export function grassWork(world: World, field: FieldData): HTMLElement[] {
    const { id, straw, mow: work } = field;
    const rows: HTMLElement[] = [];
    const state = field.states.mow;
    if (state !== "none" && state !== "returning") {
        if (state !== "ordered" || field.rotation) return rows;
        const cancel = element("button", { className: "button cancel-mowing", title: "Take the field out of the queue" }, "Cancel");
        cancel.addEventListener("click", () => send(world, { type: "cancelWork", field: id, work: "mow" }));
        return [cancel];
    }
    if (straw) rows.push(row("Hay", `${tonnes(straw.kg)} in rows`, "The grass grows on under it, but can't be cut again until it is baled"));
    if (!work) return rows;
    if (straw) {
        const { problem } = straw;
        const bale = element("button", { className: "button primary bale", disabled: problem !== null, title: problem ?? "A tractor fetches the baler and presses the hay into bales" }, "Bale hay");
        bale.addEventListener("click", () => send(world, { type: "bale", field: id }));
        rows.push(bale);
        const missing = problem ?? straw.missing;
        if (missing) rows.push(hint(missing, "muted"));
    } else {
        const { problem } = work;
        const mow = element("button", { className: "button primary mow", disabled: problem !== null, title: problem ?? "A tractor fetches the mower and cuts the grass for hay" }, "Mow");
        mow.addEventListener("click", () => send(world, { type: "mow", field: id }));
        rows.push(mow, ...(problem ? [hint(problem)] : []));
    }
    const problem = work.plough;
    const plough = element("button", { className: "button plough-up", disabled: problem !== null, title: problem ?? "The grass is gone for good, and what lies on it too. Another crop can follow" }, "Plough up the grass");
    plough.addEventListener("click", () => send(world, { type: "ploughUp", field: id }));
    return [...rows, plough];
}
