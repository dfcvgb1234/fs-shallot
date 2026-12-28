import type { World } from "@dylanebert/shallot";
import { soilKnown } from "./countryside/samples";
import { monthText, today } from "./economy/clock";
import { formatMoney } from "./economy/money";
import { type Field, type FieldStats, shareLeft, stageText } from "./fields";
import { baleProblem, startBaling } from "./fields/baling";
import { cancelMowing, hayYield, mowingProblem, mowingStatus, type MowStatus, startMowing } from "./fields/mowing";
import { nextStep, rotationOf } from "./fields/rotation";
import { hasSward, ploughUp, ploughUpProblem } from "./fields/sward";
import { weedLoss } from "./fields/weeds";
import { amountText, worthOf } from "./goods";
import { missingToCollect } from "./haul/bales";
import { element, row, tonnes } from "./ui-fields";
import { weatherLoss } from "./weather/loss";

/** What the card and the list of fields say about grass, and the buttons to mow it and bale its hay. */

/** What the mowers sent to a field are doing. */
export function mowText({ state, progress }: Exclude<MowStatus, { state: "none" }>): string {
    return {
        ordered: "Waiting for a free worker, tractor and mower, and a dry day…",
        fetching: "Tractor fetching the mower…",
        travelling: "Tractor driving to the field…",
        mowing: `Mowing… ${Math.floor(progress * 100)}%`,
        waiting: "Mower waiting for dry weather",
        returning: "Mown · tractor returning to its space",
    }[state];
}

/** What the card's look depends on, to tell when it has changed. */
export const grassKey = (world: World, field: Field): string => (hasSward(field) ? `${mowingStatus(world, field.id).state}:${mowingProblem(world, field.id)}:${ploughUpProblem(world, field.id)}` : "");

/** Rows for grass that stands: how far it is, when it can be cut next, and what that gives. */
export function swardRows(world: World, field: Field, stats: FieldStats): HTMLElement[] {
    const now = today(world);
    const growth = field.growth!;
    const rows = [row("Growing", "Grass", "It stays when it is cut, and grows again"), row("Stage", stageText(growth, now))];
    rows.push(row("Next cut", growth.ripe <= now ? "Now" : `From ${monthText(growth.ripe, now)}`, "Up to three times between May and September. The longer it has grown, the more it gives, until it is old and its hay poorer"));
    const kg = hayYield(field, now) * stats.area * stats.farmable;
    const lost = 1 - (1 - weedLoss(growth, now)) * (1 - weatherLoss(growth));
    const poorer = growth.ripe <= now && shareLeft(growth, now + 0.1) < shareLeft(growth, now);
    if (soilKnown(world, field.points)) rows.push(row("Expected", `${amountText("hay", Math.round(kg / 10) * 10)} of hay${lost >= 0.005 ? ` · ${Math.round(lost * 100)}% lost` : ""}`, `Worth ${formatMoney(worthOf("hay", kg))} at usual prices${poorer ? ". It gives less the longer it stands now" : ""}`));
    if (rotationOf(world, field)) rows.push(row("Stays", nextStep(world, field) === "grass" ? "Year after year" : `Until ${monthText(growth.sward!.until - 0.5, now)}`, "What its rotation says"));
    return rows;
}

const hint = (text: string, tone = "harvest-hint") => element("div", { className: `field-hint ${tone}` }, `${text}.`);

/** The hay that lies on grass, and buttons for what can be done with it and the grass. A rotation presses them itself. */
export function grassWork(world: World, field: Field): HTMLElement[] {
    const { id, straw } = field;
    const rows: HTMLElement[] = [];
    const { state } = mowingStatus(world, id);
    if (state !== "none" && state !== "returning") {
        if (state !== "ordered" || field.rotation) return rows;
        const cancel = element("button", { className: "button cancel-mowing", title: "Take the field out of the queue" }, "Cancel");
        cancel.addEventListener("click", () => cancelMowing(world, id));
        return [cancel];
    }
    if (straw) rows.push(row("Hay", `${tonnes(straw.kg)} in rows`, "The grass grows on under it, but can't be cut again until it is baled"));
    if (field.rotation) return rows;
    if (straw) {
        const problem = baleProblem(world, id);
        const bale = element("button", { className: "button primary bale", disabled: problem !== null, title: problem ?? "A tractor fetches the baler and presses the hay into bales" }, "Bale hay");
        bale.addEventListener("click", () => startBaling(world, id));
        rows.push(bale);
        const missing = problem ?? missingToCollect(world);
        if (missing) rows.push(hint(missing, "muted"));
    } else {
        const problem = mowingProblem(world, id);
        const mow = element("button", { className: "button primary mow", disabled: problem !== null, title: problem ?? "A tractor fetches the mower and cuts the grass for hay" }, "Mow");
        mow.addEventListener("click", () => startMowing(world, id));
        rows.push(mow, ...(problem ? [hint(problem)] : []));
    }
    const problem = ploughUpProblem(world, id);
    const plough = element("button", { className: "button plough-up", disabled: problem !== null, title: problem ?? "The grass is gone for good, and what lies on it too. Another crop can follow" }, "Plough up the grass");
    plough.addEventListener("click", () => ploughUp(world, id));
    return [...rows, plough];
}
