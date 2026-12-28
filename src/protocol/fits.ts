import type { World } from "@dylanebert/shallot";
import { Areas } from "../areas";
import { Barriers } from "../barriers";
import { Fields } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Intake } from "../planning/intake";

/**
 * How something would fit on the map. The build tools ask it in every frame while something is drawn, which can't wait
 * for an answer: the page is to have a copy of all that these look at, which is who owns the land, how high it lies, and
 * what stands or is planned on it. They change nothing. What was drawn goes to the rules through `send`, where it is
 * looked at once more.
 */

export { areaProblem } from "../areas";
export { barrierProblem, planGate, stretchProblem } from "../barriers";
export { landProblem, mayChange, ontoLand } from "../countryside/land";
export { fieldProblem } from "../fields";
export { pieceProblem, planGraph } from "../roads";
export { besideSpace, placementProblem } from "../structures";
/** The ground that is drawn: as it is, or as it is planned. Null before there is any. */
export { shownMap as groundNow } from "../terrain";
export { plantProblem } from "../vegetation/planted";

/** The corners of all fields and areas there are or that are planned, for new ones to join. */
export function corners(world: World): Point2[] {
    const { areas, fields } = world.resource(Intake);
    return [...world.resource(Areas).list, ...world.resource(Fields).list, ...areas, ...fields].flatMap((a) => a.points);
}

/** The ends of all hedges and fences. */
export const lineEnds = (world: World): Point2[] => [...world.resource(Barriers).list, ...world.resource(Intake).barriers].flatMap(({ points }) => [points[0]!, points.at(-1)!]);
