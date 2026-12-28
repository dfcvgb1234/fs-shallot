import { Meshes, type MeshHandle, MeshInstance, MeshMaterial, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import type { MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import type { Point2 } from "../fields/geometry";
import { Roads } from "../roads";
import { Structures } from "../structures";
import { heightAt, type Heightmap, shownMap, Terrain } from "../terrain";
import { axisAngle, multiply } from "../vehicles/rig";
import { drapedLine, post, postSize } from "../view/ground";
import { Barriers, gateEnds, planGate } from ".";
import { BarrierDraft } from "./draft";
import { barrierReach, snapBarrierPoint } from "./input";
import { gateMesh, PaintedMaterial, PaintedMaterialPlugin, panelMesh, postMesh } from "./meshes";
import { BARRIER_TYPE_LIST, BARRIER_TYPES, GATE_LENGTH, type Piece, piecesOf, segmentLength } from "./pieces";
import { picked, pickedGate, pointedAt } from "../selection";
import { ConnectPlugin } from "../protocol/local";

/** Shapes per hedge, so its pieces don't all look alike. */
const VARIANTS = 3;

/** A piece on the map, with the entity that draws it. */
interface Stood extends Piece {
    entity: number;
    /** length of the mesh along x, meters */
    nominal: number;
}

/** What the barriers are drawn with. */
export const BarrierViews = {
    create: () => ({
        /** by the barrier's id */
        pieces: new Map<number, Stood[]>(),
        /** what the pieces were last made and stood for */
        piecesFor: "",
        shape: -1,
        meshes: new Map<string, MeshHandle>(),
        material: null as MaterialHandle | null,
    }),
};

/** Make the entities for every barrier, leaving out pieces on a road, in a building or under water. */
function buildPieces(world: World, map: Heightmap): void {
    const state = world.resource(BarrierViews);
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
    for (const barrier of world.resource(Barriers).list) {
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
    for (const pieces of world.resource(BarrierViews).pieces.values())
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

export const BarriersViewPlugin: Plugin = {
    name: "BarriersView",
    dependencies: [ConnectPlugin, LinesPlugin, PaintedMaterialPlugin],
    initialize(world) {
        const state = world.resource(BarrierViews);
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
            name: "Barriers/Pieces",
            update(world) {
                const state = world.resource(BarrierViews);
                const terrain = world.resource(Terrain);
                const map = terrain.map;
                if (!map) return;
                const piecesFor = [
                    world.resource(Barriers).built,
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
                const [picks, hovers] = [picked(world, "barrier"), pointedAt(world, "barrier")];
                for (const barrier of state.list) {
                    const selected = barrier.id === picks;
                    if (!selected && barrier.id !== hovers) continue;
                    const { points } = barrier;
                    const gate = selected ? barrier.gates.find((g) => g.id === pickedGate(world)) : undefined;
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
                const { drawing, gating, cursor, draft } = world.resource(BarrierDraft);
                if (gating && cursor) {
                    const plan = planGate(world, cursor[0], cursor[2], barrierReach(world));
                    if (typeof plan === "string") post(world, map, [cursor[0], cursor[2]], REFUSED, height * 0.7, 2);
                    else {
                        const [a, b] = gateEnds(plan.barrier.points, plan.segment, plan.along);
                        drapedLine(world, map, a, b, SNAPPED, 4);
                        for (const p of [a, b]) post(world, map, p, SNAPPED, Math.max(height, 1.8), 3);
                    }
                }
                if (!drawing) return;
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
