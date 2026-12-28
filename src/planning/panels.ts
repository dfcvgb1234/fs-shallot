import type { World } from "@dylanebert/shallot";
import { newOffers } from "../contracts";
import { Land } from "../countryside/land";
import { durationText } from "../economy/clock";
import { Money, spendable } from "../economy/money";
import type { Point2 } from "../fields/geometry";
import type { RoadType } from "../roads/graph";
import { Weather } from "../weather/state";
import { barrierOf, confirmProblem, linesOf, planCost, planJobs, Planning, planProblem, refundFor, waitingFor, type Work } from ".";
import { Intake } from "./intake";

/** What the player is shown of the plan and of what is being built, as plain data (see ../sim/panels). */

/** What the buttons at the foot of the screen tell and need to know. */
export function dock(world: World) {
    const { active, items } = world.resource(Planning);
    const { enforced, fresh } = world.resource(Land);
    return {
        /** whether the plan is open, and how many things are in it */
        planning: active,
        planned: items.length,
        sandbox: world.resource(Intake).sandbox,
        /** whether land has owners, and whether that of a new game is still to be looked at */
        land: enforced,
        freshLand: fresh,
        weather: world.resource(Weather).on,
        offers: newOffers(world),
    };
}

/** The plan in hand with its prices, or null while it is closed. */
export function plan(world: World) {
    const { active, items } = world.resource(Planning);
    if (!active) return null;
    // This also looks whether each thing still fits.
    const problem = confirmProblem(world);
    const { balance } = world.resource(Money);
    const cost = planCost(world);
    return {
        empty: items.length === 0,
        jobs: planJobs(world).map(({ items: parts, label, detail, price, work }) => ({
            items: parts.map(({ id }) => id),
            label, detail,
            cost: price.cost,
            /** why it can't be built, or "" */
            wrong: parts.find((item) => item.problem)?.problem ?? "",
            time: work.kind === "field" ? "Ploughed by your tractor" : price.months > 0 ? durationText(price.months) : "Ready at once",
        })),
        cost,
        left: Math.round(balance - cost),
        /** whether paying takes money from the credit line */
        onCredit: balance < cost && spendable(world) >= cost,
        /** why it can't be confirmed, or null */
        problem,
        /** whether that is so whatever it costs */
        unfit: planProblem(world) !== null,
    };
}

/** What is being built. */
export const projects = (world: World) =>
    world.resource(Planning).projects.map((project) => ({
        id: project.id,
        label: project.label,
        detail: project.detail,
        progress: project.progress,
        left: durationText(project.price.months * (1 - project.progress)),
        /** what has to be finished before it, or null */
        waitsFor: waitingFor(world, project)?.label ?? null,
        refund: refundFor(project),
    }));

/** Where something will be, to be drawn on the ground. */
interface Outline {
    state: "planned" | "problem" | "building";
    lines: { points: Point2[]; closed: boolean }[];
    /** where posts stand, and where plants are to be cleared */
    posts: Point2[];
    stakes: Point2[];
    bridge: { points: Point2[]; type: RoadType } | null;
}

/** The outlines of all that is planned and being built: null while they are as at version `since`. */
export function planMap(world: World, { since }: { since: string }) {
    const { active, items, projects: building, version: changes } = world.resource(Planning);
    const drawn = active ? items : [];
    const version = [changes, active, ...drawn.flatMap(({ id, problem }) => (problem ? [id] : []))].join();
    if (version === since) return null;
    const outline = (state: Outline["state"], work: Work, structure: { footprint(): Point2[] } | null): Outline => {
        const lines = linesOf(work, (id) => barrierOf(world, id));
        return {
            state,
            lines: structure ? [...lines, { points: structure.footprint(), closed: true }] : lines,
            posts: work.kind === "planting" ? work.plants.map(({ x, z }): Point2 => [x, z]) : work.kind === "road" ? [] : lines.flatMap(({ points }) => points),
            stakes: work.kind === "clear" ? [...work.plants.values()] : [],
            bridge: work.kind === "road" && work.bridge ? { points: work.points, type: work.type } : null,
        };
    };
    return {
        version,
        outlines: [
            ...building.map(({ work, structure }) => outline("building", work, structure)),
            ...drawn.flatMap(({ spec, problem, structure }) => (spec.kind === "stroke" || spec.kind === "plant" ? [] : [outline(problem ? "problem" : "planned", spec, structure)])),
        ],
    };
}
