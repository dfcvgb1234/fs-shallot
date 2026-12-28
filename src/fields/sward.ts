import type { World } from "@dylanebert/shallot";
import { notAllowed } from "../contracts/state";
import { today } from "../economy/clock";
import { Intake } from "../planning/intake";
import { CROP, CUT, Ground, STRAW } from "../terrain";
import { type Field, Fields, harvested, regrown } from ".";
import { changeCells } from "./cover";
import { workedOn } from "./sowing";
import { chooseTool, missingToTill, startTilling, usableTools } from "./tillage";
import { TREATMENTS } from "./treatment";

/** Grass on a field: it stays when it is cut, year after year, until it is ploughed up. */

/** Whether grass stands on a field, long or short, rather than what is left of it. */
export const hasSward = ({ growth, bareSince }: Pick<Field, "growth" | "bareSince">): boolean => growth?.sward !== undefined && bareSince === null;

/** Have a field's grass stand again after it was cut. The next cut is fertilized anew. */
export function mown(world: World, field: Field): void {
    const growth = regrown(field.growth!, today(world));
    if (field.fertilized) growth.yield /= 1 + TREATMENTS[field.fertilized].gain;
    Object.assign(field, { growth, fertilized: null, note: "" });
    changeCells(world.resource(Ground).cover, field, (value) => value & ~CUT);
    world.resource(Fields).version++;
}

/** Give up a field's grass: only its stubble is left, to be worked for another crop. */
export function endSward(world: World, field: Field): void {
    if (!hasSward(field)) return;
    changeCells(world.resource(Ground).cover, field, (value) => (value & CROP ? (value & ~STRAW) | CUT : value));
    field.straw = null;
    harvested(world, field);
}

/** The tool to plough a field's grass up with, or null when there is none. */
const breaker = (world: World, field: Field) => chooseTool(usableTools(world), { points: field.points, soil: "stubble" }, Infinity) ?? (world.resource(Intake).sandbox ? "plough" : null);

/** Why a field's grass can't be ploughed up now, or null. */
export function ploughUpProblem(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field) return "No such field";
    const barred = notAllowed(world, field, "plough up");
    if (barred) return barred;
    if (!hasSward(field)) return "No grass grows on it";
    return workedOn(world, id) ?? (breaker(world, field) ? null : missingToTill(world, { soil: "stubble" }));
}

/** Have a field's grass ploughed up, or worked in with what there is, for another crop. */
export function ploughUp(world: World, id: number): boolean {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || ploughUpProblem(world, id)) return false;
    const tool = breaker(world, field)!;
    endSward(world, field);
    return startTilling(world, id, tool);
}
