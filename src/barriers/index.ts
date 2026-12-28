import type { Plugin, World } from "@dylanebert/shallot";
import { AreasPlugin } from "../areas";
import { FieldsPlugin } from "../fields";
import type { Point2 } from "../fields/geometry";
import type { Vec3 } from "../picking";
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
        /** id of the selected barrier, or 0, and of the selected gate in it, or 0 */
        selected: 0,
        selectedGate: 0,
        /** id of the barrier under the cursor, or 0 */
        hovered: 0,
        /** type being drawn, or null */
        drawing: null as BarrierType | null,
        draft: [] as Point2[],
        /** where the next point, or the gate being placed, would go */
        cursor: null as Vec3 | null,
        /** whether the gate tool is active */
        gating: false,
        message: "",
        lastClick: { time: -1, x: 0, z: 0 },
        /** bumped on any change the UI should show */
        version: 0,
        /** bumped when a barrier or gate comes, goes or changes */
        built: 0,
    }),
};

function changed(world: World): void {
    world.resource(Barriers).version++;
}

/** Draw barriers of a type; switching type keeps the points placed so far. */
export function startBarrier(world: World, type: BarrierType): void {
    const state = world.resource(Barriers);
    if (!state.drawing) state.draft = [];
    state.drawing = type;
    state.message = "";
    changed(world);
}

export function cancelBarrier(world: World): void {
    const state = world.resource(Barriers);
    state.drawing = null;
    clearBarrierDraft(world);
}

/** Drop the points drawn so far, keeping the tool. */
export function clearBarrierDraft(world: World): void {
    const state = world.resource(Barriers);
    state.draft = [];
    state.message = "";
    changed(world);
}

/** Start or stop placing gates. */
export function setGating(world: World, on: boolean): void {
    const state = world.resource(Barriers);
    if (state.gating === on) return;
    state.gating = on;
    state.message = "";
    changed(world);
}

/** Add a point to the line being drawn. */
export function addBarrierPoint(world: World, x: number, z: number): boolean {
    const state = world.resource(Barriers);
    const map = shownMap(world);
    if (!state.drawing || !map) return false;
    const last = state.draft[state.draft.length - 1];
    if (last && segmentLength(last, [x, z]) < 0.3) return false;
    state.message = heightAt(map, x, z) < 0 ? "That is under water" : landProblem(world, last ? [last, [x, z]] : [[x, z]]);
    if (!state.message) state.draft.push([x, z]);
    changed(world);
    return !state.message;
}

export function undoBarrierPoint(world: World): void {
    const state = world.resource(Barriers);
    if (!state.drawing || state.draft.length === 0) return;
    state.draft.pop();
    state.message = "";
    changed(world);
}

/** Build the drawn line. Returns it, or null with `message` saying why not, or when it was planned. Stays in drawing mode. */
export function finishBarrier(world: World): Barrier | null {
    const state = world.resource(Barriers);
    if (!state.drawing) return null;
    const points = state.draft;
    let length = 0;
    for (let i = 0; i + 1 < points.length; i++) length += segmentLength(points[i]!, points[i + 1]!);
    if (points.length < 2 || length < 1) {
        state.message = `A ${BARRIER_TYPES[state.drawing].label.toLowerCase()} needs at least 2 points`;
        changed(world);
        return null;
    }
    const barrier: Barrier = { id: state.nextId++, type: state.drawing, points, gates: [] };
    clearBarrierDraft(world);
    if (planned(world, { kind: "barrier", barrier })) return null;
    addBarrier(world, barrier);
    return barrier;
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

/** Open a gap in the hedge or fence at a ground point and hang a gate in it. */
export function placeGate(world: World, x: number, z: number, slack = 0.5): Gate | null {
    const state = world.resource(Barriers);
    const plan = planGate(world, x, z, slack);
    state.message = typeof plan === "string" ? plan : "";
    changed(world);
    if (typeof plan === "string") return null;
    const gate: Gate = { id: state.nextId++, segment: plan.segment, along: plan.along };
    if (planned(world, { kind: "gate", barrier: plan.barrier.id, gate })) return null;
    addGate(world, plan.barrier.id, gate);
    return gate;
}

export function selectBarrier(world: World, id: number, gate = 0): void {
    const state = world.resource(Barriers);
    if (state.selected === id && state.selectedGate === gate) return;
    state.selected = id;
    state.selectedGate = gate;
    changed(world);
}

/** Remove a barrier and its gates. */
export function deleteBarrier(world: World, id: number): void {
    const state = world.resource(Barriers);
    state.list = state.list.filter((b) => b.id !== id);
    if (state.selected === id) selectBarrier(world, 0);
    state.built++;
    changed(world);
}

/** Take a gate out; the hedge or fence closes up again. */
export function deleteGate(world: World, id: number): void {
    const state = world.resource(Barriers);
    for (const barrier of state.list) barrier.gates = barrier.gates.filter((g) => g.id !== id);
    if (state.selectedGate === id) selectBarrier(world, 0);
    state.built++;
    changed(world);
}

/** Delete what is selected: the gate, or the whole barrier. */
export function deleteSelectedBarrier(world: World): void {
    const { selected, selectedGate } = world.resource(Barriers);
    if (selectedGate) deleteGate(world, selectedGate);
    else if (selected) deleteBarrier(world, selected);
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

/** Length of the line being drawn, through the cursor, for the live readout. */
export function barrierDraftLength(world: World): number {
    const { draft, cursor } = world.resource(Barriers);
    return barrierLength(cursor && draft.length > 0 ? [...draft, [cursor[0], cursor[2]]] : draft);
}
