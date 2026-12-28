import type { Plugin, World } from "@dylanebert/shallot";
import { AreasPlugin } from "../areas";
import { FieldsPlugin } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Intake, planned } from "../planning/intake";
import { landProblem } from "../countryside/land";
import { RoadsPlugin } from "../roads";
import { StructuresPlugin } from "../structures";
import { heightAt, shownMap, TerrainPlugin } from "../terrain";
import { type Barrier, BARRIER_TYPES, type BarrierType, type Gate, GATE_LENGTH, gateSpot, nearestOn, segmentLength } from "./pieces";

export * from "./pieces";

export const Barriers = {
    create: () => ({
        list: [] as Barrier[],
        nextId: 1,
        /** bumped on any change the UI should show */
        version: 0,
        /** bumped when a barrier or gate comes, goes or changes */
        built: 0,
    }),
};

function changed(world: World): void {
    world.resource(Barriers).version++;
}

/** Why a line can't go on from one point to the next, or start at one, or "". */
export function stretchProblem(world: World, points: Point2[]): string {
    const map = shownMap(world);
    if (!map) return "No terrain";
    return points.some(([x, z]) => heightAt(map, x, z) < 0) ? "That is under water" : landProblem(world, points);
}

/** Why a drawn line can't be put up, or "". */
export const barrierProblem = (world: World, type: BarrierType, points: Point2[]): string =>
    points.length < 2 || barrierLength(points) < 1 ? `A ${BARRIER_TYPES[type].label.toLowerCase()} needs at least 2 points` : stretchProblem(world, points);

/** Put up what the player drew, or put it into the plan. Returns why it can't be, or "". */
export function layBarrier(world: World, type: BarrierType, points: Point2[]): string {
    const problem = barrierProblem(world, type, points);
    if (problem) return problem;
    const barrier: Barrier = { id: world.resource(Barriers).nextId++, type, points, gates: [] };
    if (!planned(world, { kind: "barrier", barrier })) addBarrier(world, barrier);
    return "";
}

/** Put a barrier on the map. */
export function addBarrier(world: World, barrier: Barrier): void {
    const state = world.resource(Barriers);
    state.list.push(barrier);
    state.built++;
    changed(world);
}

/** Hang a gate in a barrier. Returns false when that is gone. */
export function addGate(world: World, id: number, gate: Gate): boolean {
    const state = world.resource(Barriers);
    const barrier = state.list.find((b) => b.id === id);
    if (!barrier) return false;
    barrier.gates.push(gate);
    state.built++;
    changed(world);
    return true;
}

/** The barrier, or the gate in one, within `slack` meters of a ground point; also planned ones with `all`. */
export function barrierAt(world: World, x: number, z: number, slack = 0.5, all = false): { barrier: Barrier; gate: Gate | null } | null {
    let best: { barrier: Barrier; gate: Gate | null } | null = null;
    let bestDistance = Infinity;
    const list = world.resource(Barriers).list;
    for (const barrier of all ? [...list, ...world.resource(Intake).barriers] : list) {
        const { segment, along, distance } = nearestOn(barrier.points, x, z);
        if (distance > BARRIER_TYPES[barrier.type].width / 2 + slack || distance >= bestDistance) continue;
        bestDistance = distance;
        const gate = barrier.gates.find((g) => g.segment === segment && Math.abs(g.along - along) <= GATE_LENGTH / 2);
        best = { barrier, gate: gate ?? null };
    }
    return best;
}

/** Where a gate placed at a ground point would go, or why it can't. */
export function planGate(world: World, x: number, z: number, slack = 0.5): { barrier: Barrier; segment: number; along: number } | string {
    const hit = barrierAt(world, x, z, slack, true);
    if (!hit) return "Point at a hedge or fence";
    const { segment, along } = nearestOn(hit.barrier.points, x, z);
    const taken = world.resource(Intake).gates.filter((g) => g.barrier === hit.barrier.id).map((g) => g.gate);
    const spot = gateSpot({ points: hit.barrier.points, gates: [...hit.barrier.gates, ...taken] }, segment, along);
    return spot === null ? `A gate needs a free, straight ${GATE_LENGTH} m` : { barrier: hit.barrier, segment, along: spot };
}

/** Open a gap in the hedge or fence at a ground point and hang a gate in it, or plan to. Returns why it can't be, or "". */
export function hangGate(world: World, x: number, z: number, slack = 0.5): string {
    const plan = planGate(world, x, z, slack);
    if (typeof plan === "string") return plan;
    const gate: Gate = { id: world.resource(Barriers).nextId++, segment: plan.segment, along: plan.along };
    if (!planned(world, { kind: "gate", barrier: plan.barrier.id, gate })) addGate(world, plan.barrier.id, gate);
    return "";
}

/** Remove a barrier and its gates. */
export function deleteBarrier(world: World, id: number): void {
    const state = world.resource(Barriers);
    state.list = state.list.filter((b) => b.id !== id);
    state.built++;
    changed(world);
}

/** Take a gate out; the hedge or fence closes up again. */
export function deleteGate(world: World, id: number): void {
    const state = world.resource(Barriers);
    for (const barrier of state.list) barrier.gates = barrier.gates.filter((g) => g.id !== id);
    state.built++;
    changed(world);
}

/** Total length of a line, meters. */
export function barrierLength(points: readonly Point2[]): number {
    let sum = 0;
    for (let i = 0; i + 1 < points.length; i++) sum += segmentLength(points[i]!, points[i + 1]!);
    return sum;
}

export const BarriersPlugin: Plugin = {
    name: "Barriers",
    dependencies: [TerrainPlugin, FieldsPlugin, AreasPlugin, RoadsPlugin, StructuresPlugin],
};

export function gateEnds(points: readonly Point2[], segment: number, along: number): [Point2, Point2] {
    const a = points[segment]!;
    const b = points[segment + 1]!;
    const length = segmentLength(a, b);
    const at = (v: number): Point2 => [a[0] + ((b[0] - a[0]) * v) / length, a[1] + ((b[1] - a[1]) * v) / length];
    return [at(along - GATE_LENGTH / 2), at(along + GATE_LENGTH / 2)];
}

