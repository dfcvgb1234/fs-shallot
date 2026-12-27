import { type MeshHandle, Meshes, MeshInstance, MeshMaterial, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import type { MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import { Areas, AreasPlugin } from "../areas";
import { Fields, FieldsPlugin } from "../fields";
import type { Point2 } from "../fields/geometry";
import { DOUBLE_CLICK, drapedLine, nearestCorner, post, postSize } from "../fields/outline";
import type { Vec3 } from "../picking";
import { Intake, planned } from "../planning/intake";
import { landProblem, ontoLand } from "../countryside/land";
import { confirmRemoval } from "../removal";
import { Roads, RoadsPlugin } from "../roads";
import { RtsCamera } from "../rts-camera";
import { Structures, StructuresPlugin } from "../structures";
import { heightAt, type Heightmap, shownMap, Terrain, TerrainPlugin } from "../terrain";
import { axisAngle, multiply } from "../vehicles/rig";
import { gateMesh, PaintedMaterial, PaintedMaterialPlugin, panelMesh, postMesh } from "./meshes";
import {
    type Barrier,
    BARRIER_TYPE_LIST,
    BARRIER_TYPES,
    type BarrierType,
    type Gate,
    GATE_LENGTH,
    gateSpot,
    nearestOn,
    type Piece,
    piecesOf,
    segmentLength,
} from "./pieces";

export * from "./pieces";

/** Shapes per hedge, so its pieces don't all look alike. */
const VARIANTS = 3;

/** A piece on the map, with the entity that draws it. */
interface Stood extends Piece {
    entity: number;
    /** length of the mesh along x, meters */
    nominal: number;
}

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
        /** what each barrier is drawn with, by id */
        pieces: new Map<number, Stood[]>(),
        /** what the pieces were last made and stood for */
        piecesFor: "",
        shape: -1,
        meshes: new Map<string, MeshHandle>(),
        material: null as MaterialHandle | null,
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

/**
 * Where a point placed at (x, z) lands: on the start of the line, to close it, or on a nearby corner of a
 * field or an area or the end of another barrier.
 */
export function snapBarrierPoint(world: World, x: number, z: number): { at: Point2; snapped: boolean } {
    const state = world.resource(Barriers);
    const corners: Point2[] = [
        ...world.resource(Fields).list,
        ...world.resource(Areas).list,
        ...world.resource(Intake).fields,
        ...world.resource(Intake).areas,
    ].flatMap((a) => a.points);
    for (const { points } of [...state.list, ...world.resource(Intake).barriers]) corners.push(points[0]!, points[points.length - 1]!);
    if (state.draft.length > 2) corners.push(state.draft[0]!);
    const corner = nearestCorner(world, x, z, corners);
    return corner ? { at: [corner[0], corner[1]], snapped: true } : { at: ontoLand(world, x, z), snapped: false };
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

/** A left click while drawing: add a point; a double-click, or a click on the start, finishes the line. */
export function barrierClick(world: World, x: number, z: number): void {
    const state = world.resource(Barriers);
    const now = world.time.realElapsed;
    const last = state.lastClick;
    const reach = Math.max(0.5, world.resource(RtsCamera).shownDistance / 100);
    const isDouble = now - last.time < DOUBLE_CLICK && Math.hypot(x - last.x, z - last.z) < reach;
    state.lastClick = { time: now, x, z };
    if (isDouble && state.draft.length >= 2) {
        finishBarrier(world);
        return;
    }
    const { at } = snapBarrierPoint(world, x, z);
    const first = state.draft[0];
    addBarrierPoint(world, ...at);
    if (state.draft.length > 3 && first && at[0] === first[0] && at[1] === first[1]) finishBarrier(world);
}

/** The barrier, or the gate in one, at a ground point; also planned ones with `all`. */
export function barrierAt(world: World, x: number, z: number, all = false): { barrier: Barrier; gate: Gate | null } | null {
    // A little slack, more from high up, as fences are thin.
    const slack = Math.max(0.5, world.resource(RtsCamera).shownDistance / 120);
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
function planGate(world: World, x: number, z: number): { barrier: Barrier; segment: number; along: number } | string {
    const hit = barrierAt(world, x, z, true);
    if (!hit) return "Point at a hedge or fence";
    const { segment, along } = nearestOn(hit.barrier.points, x, z);
    const taken = world.resource(Intake).gates.filter((g) => g.barrier === hit.barrier.id).map((g) => g.gate);
    const spot = gateSpot({ points: hit.barrier.points, gates: [...hit.barrier.gates, ...taken] }, segment, along);
    return spot === null ? `A gate needs a free, straight ${GATE_LENGTH} m` : { barrier: hit.barrier, segment, along: spot };
}

/** Open a gap in the hedge or fence at a ground point and hang a gate in it. */
export function placeGate(world: World, x: number, z: number): Gate | null {
    const state = world.resource(Barriers);
    const plan = planGate(world, x, z);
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

/** Make the entities for every barrier, leaving out pieces on a road, in a building or under water. */
function buildPieces(world: World, map: Heightmap): void {
    const state = world.resource(Barriers);
    const roads = world.resource(Roads).graph;
    const structures = world.resource(Structures).list;
    for (const pieces of state.pieces.values()) for (const { entity } of pieces) world.destroy(entity);
    state.pieces.clear();
    const half = map.settings.size / 2;
    const free = (x: number, z: number) =>
        Math.abs(x) < half &&
        Math.abs(z) < half &&
        heightAt(map, x, z) >= 0 &&
        roads.surfaceDistance(x, z) >= 0.2 &&
        !structures.some((s) => s.contains(x, z, 0.1));
    for (const barrier of state.list) {
        const stood: Stood[] = [];
        for (const [k, piece] of piecesOf(barrier).entries()) {
            const middle: Point2 = [(piece.from[0] + piece.to[0]) / 2, (piece.from[1] + piece.to[1]) / 2];
            // A gate over a road is what gates are for.
            const clear =
                piece.kind === "gate" ? heightAt(map, ...middle) >= 0 : [piece.from, middle, piece.to].every((p) => free(...p));
            if (!clear) continue;
            const name = piece.kind === "gate" ? "gate" : `${barrier.type} ${piece.kind === "post" ? "post" : k % VARIANTS}`;
            const entity = world.create();
            world.add(entity, Transform);
            world.add(entity, MeshInstance, { mesh: state.meshes.get(name)! });
            world.add(entity, MeshMaterial, state.material!);
            stood.push({ ...piece, entity, nominal: piece.kind === "gate" ? GATE_LENGTH : BARRIER_TYPES[barrier.type].piece });
        }
        state.pieces.set(barrier.id, stood);
    }
}

/** Stand every piece on the ground, tilted along it. */
function standPieces(world: World, map: Heightmap): void {
    const transform = world.storage(Transform);
    for (const pieces of world.resource(Barriers).pieces.values())
        for (const { kind, from, to, entity, nominal } of pieces) {
            const [y0, y1] = [heightAt(map, ...from), heightAt(map, ...to)];
            transform.translation.set(entity, (from[0] + to[0]) / 2, (y0 + y1) / 2, (from[1] + to[1]) / 2);
            if (kind === "post") continue;
            const flat = segmentLength(from, to);
            const yaw = axisAngle([0, 1, 0], -Math.atan2(to[1] - from[1], to[0] - from[0]));
            const pitch = axisAngle([0, 0, 1], Math.atan2(y1 - y0, flat));
            transform.rotation.set(entity, ...multiply(yaw, pitch));
            transform.scale.set(entity, Math.hypot(flat, y1 - y0) / nominal, 1, 1);
        }
}

const HIGHLIGHT = 0xf2c14e;
const SNAPPED = 0x9be37a;
const REFUSED = 0xe5533d;

export const BarriersPlugin: Plugin = {
    name: "Barriers",
    dependencies: [
        TerrainPlugin,
        FieldsPlugin,
        AreasPlugin,
        RoadsPlugin,
        StructuresPlugin,
        LinesPlugin,
        PaintedMaterialPlugin,
    ],
    initialize(world) {
        const state = world.resource(Barriers);
        const meshes = world.resource(Meshes);
        for (const type of BARRIER_TYPE_LIST) {
            for (let v = 0; v < VARIANTS; v++)
                state.meshes.set(`${type} ${v}`, meshes.add({ name: `${type} ${v}`, ...panelMesh(type, v) }));
            state.meshes.set(`${type} post`, meshes.add({ name: `${type} post`, ...postMesh(type) }));
        }
        state.meshes.set("gate", meshes.add({ name: "gate", ...gateMesh() }));
        state.material = world.resource(PaintedMaterial).add({ shade: 1 });
    },
    systems: [
        {
            name: "Barriers/Input",
            update(world) {
                const state = world.resource(Barriers);
                const { keys } = world.resource(Devices);
                if (state.drawing) {
                    if (keys.pressed.has("Backspace")) undoBarrierPoint(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishBarrier(world);
                } else if (state.selected && keys.pressed.has("Delete")) {
                    if (confirmRemoval(world, `barrier ${state.selectedGate || state.selected}`)) deleteSelectedBarrier(world);
                }
                else if (state.selected && keys.pressed.has("Escape")) selectBarrier(world, 0);
            },
        },
        {
            name: "Barriers/Sync",
            update(world) {
                const state = world.resource(Barriers);
                const terrain = world.resource(Terrain);
                const map = terrain.map;
                if (!map) return;
                const piecesFor = [
                    state.built,
                    world.resource(Roads).graph.version,
                    world.resource(Structures).list.map((s) => `${s.id}@${s.position}/${s.heading}`).join(";"),
                    terrain.version,
                    terrain.settled,
                ].join("|");
                if (piecesFor !== state.piecesFor) {
                    state.piecesFor = piecesFor;
                    buildPieces(world, map);
                    state.shape = -1;
                }
                if (state.shape === terrain.shape) return;
                state.shape = terrain.shape;
                standPieces(world, shownMap(world)!);
            },
        },
        {
            name: "Barriers/Draw",
            update(world) {
                const state = world.resource(Barriers);
                const map = shownMap(world);
                if (!map) return;
                const height = postSize(world);
                for (const barrier of state.list) {
                    const selected = barrier.id === state.selected;
                    if (!selected && barrier.id !== state.hovered) continue;
                    const { points } = barrier;
                    const gate = selected ? barrier.gates.find((g) => g.id === state.selectedGate) : undefined;
                    if (gate) {
                        const [a, b] = gateEnds(points, gate.segment, gate.along);
                        drapedLine(world, map, a, b, HIGHLIGHT, 4);
                        for (const p of [a, b]) post(world, map, p, HIGHLIGHT, Math.max(height, 1.8), 3);
                        continue;
                    }
                    for (let i = 0; i + 1 < points.length; i++)
                        drapedLine(world, map, points[i]!, points[i + 1]!, HIGHLIGHT, selected ? 4 : 2);
                    if (selected) for (const p of points) post(world, map, p, HIGHLIGHT, Math.max(height, 2), 2);
                }
                const { cursor, draft } = state;
                if (state.gating && cursor) {
                    const plan = planGate(world, cursor[0], cursor[2]);
                    if (typeof plan === "string") post(world, map, [cursor[0], cursor[2]], REFUSED, height * 0.7, 2);
                    else {
                        const [a, b] = gateEnds(plan.barrier.points, plan.segment, plan.along);
                        drapedLine(world, map, a, b, SNAPPED, 4);
                        for (const p of [a, b]) post(world, map, p, SNAPPED, Math.max(height, 1.8), 3);
                    }
                }
                if (!state.drawing) return;
                for (let i = 0; i + 1 < draft.length; i++) drapedLine(world, map, draft[i]!, draft[i + 1]!, 0xffffff, 3);
                for (const p of draft) post(world, map, p, 0xffffff, height, 3);
                if (!cursor) return;
                const { at, snapped } = snapBarrierPoint(world, cursor[0], cursor[2]);
                const color = snapped ? SNAPPED : HIGHLIGHT;
                post(world, map, at, color, height * 0.7, 2);
                const last = draft[draft.length - 1];
                if (last) drapedLine(world, map, last, at, color, 2);
            },
        },
    ],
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
