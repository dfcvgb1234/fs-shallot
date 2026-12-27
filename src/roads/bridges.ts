import { MeshInstance, MeshMaterial, Transform, type World } from "@dylanebert/shallot";
import { boxMaterial, type Color } from "../boxes";
import { axisAngle, compose, IDENTITY, type Pose, type Quat, type Vec3 } from "../vehicles/rig";
import { closestOnSegment, deckHeight, type Road, ROAD_TYPES, type RoadGraph } from "./graph";

const ASPHALT: Color = [0.24, 0.24, 0.25];
const PLANKS: Color = [0.46, 0.36, 0.25];
const CONCRETE: Color = [0.62, 0.6, 0.56];
const TIMBER: Color = [0.36, 0.26, 0.17];
const STEEL: Color = [0.55, 0.58, 0.6];

/** Meters of deck past each side of the road on it. */
const KERB = 0.5;
/** Meters between the piers, about, and how far down they go: through any river's bed. */
const PIER_EVERY = 14;
const PIER_DEPTH = 12;

/** The entities each bridge is drawn with, by its road's id. */
export const Bridges = { create: () => new Map<number, { road: Road; entities: number[] }>() };

const ends = ({ points }: Road) => {
    const [a, b] = [points[0]!, points.at(-1)!];
    return { a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]) };
};

/** The deck's height over a ground point, or null where no bridge is. */
export function deckAt(graph: RoadGraph, x: number, z: number): number | null {
    for (const road of bridgesOf(graph)) {
        const { a, b, length } = ends(road);
        if (Math.abs(x - a[0]) > length + 5 || Math.abs(z - a[1]) > length + 5) continue;
        const { t, distance } = closestOnSegment(x, z, { x: a[0], z: a[1] }, { x: b[0], z: b[1] });
        // Past its ends the nearest point is the end itself: the ground takes over there.
        if (t <= 0 || t >= 1 || distance > ROAD_TYPES[road.type].width / 2 + KERB) continue;
        return deckHeight(road.bridge!, t);
    }
    return null;
}

const listed = new WeakMap<RoadGraph, { version: number; bridges: Road[] }>();
/** A network's bridges, looked up once for each version of it. */
function bridgesOf(graph: RoadGraph): readonly Road[] {
    let known = listed.get(graph);
    if (known?.version !== graph.version) {
        known = { version: graph.version, bridges: [...graph.roads.values()].filter((road) => road.bridge) };
        listed.set(graph, known);
    }
    return known.bridges;
}

interface Part {
    offset: Vec3;
    size: Vec3;
    rotation: Quat;
    color: Color;
}

/** What a bridge is built of, in a frame on its first bank: x to the left, y absolute, z along it. */
function parts(road: Road): Part[] {
    const { length } = ends(road);
    const { width, surface } = ROAD_TYPES[road.type];
    const paved = surface === "asphalt";
    const out: Part[] = [];
    const steps = Math.max(4, Math.round(length / 4));
    const y = (s: number) => deckHeight(road.bridge!, s / length);
    const add = (offset: Vec3, size: Vec3, color: Color, rotation: Quat = IDENTITY) => out.push({ offset, size, rotation, color });
    for (let i = 0; i < steps; i++) {
        const [s0, s1] = [(i * length) / steps, ((i + 1) * length) / steps];
        const [y0, y1] = [y(s0), y(s1)];
        const middle = (s0 + s1) / 2;
        const pitch = axisAngle([1, 0, 0], -Math.atan2(y1 - y0, s1 - s0));
        const run = Math.hypot(s1 - s0, y1 - y0) + 0.04;
        const h = (y0 + y1) / 2;
        add([0, h - 0.06, middle], [width, 0.12, run], paved ? ASPHALT : PLANKS, pitch);
        add([0, h - 0.4, middle], [width + 2 * KERB, 0.56, run], paved ? CONCRETE : TIMBER, pitch);
        for (const side of [-1, 1]) {
            const x = side * (width / 2 + KERB / 2);
            add([x, h, middle], [KERB, 0.3, run], paved ? CONCRETE : TIMBER, pitch);
            for (const up of [0.65, 1.05]) add([x, h + up, middle], [0.09, 0.09, run], paved ? STEEL : TIMBER, pitch);
            add([x, y0 + 0.55, s0 + 0.05], [0.13, 1.1, 0.13], paved ? STEEL : TIMBER);
            if (i === steps - 1) add([x, y1 + 0.55, s1 - 0.05], [0.13, 1.1, 0.13], paved ? STEEL : TIMBER);
        }
    }
    const spans = Math.max(2, Math.round(length / PIER_EVERY));
    for (let i = 1; i < spans; i++) {
        const s = (i * length) / spans;
        const top = y(s) - 0.6;
        add([0, top - 0.25, s], [width + 0.4, 0.5, 1.1], paved ? CONCRETE : TIMBER);
        for (const side of [-1, 1]) add([side * (width / 2 - 0.9), top - PIER_DEPTH / 2, s], [0.8, PIER_DEPTH, 0.8], paved ? CONCRETE : TIMBER);
    }
    return out;
}

function spawn(world: World, road: Road): number[] {
    const { a, b } = ends(road);
    const root: Pose = { translation: [a[0], 0, a[1]], rotation: axisAngle([0, 1, 0], Math.atan2(b[0] - a[0], b[1] - a[1])), scale: 1 };
    return parts(road).map(({ offset, size, rotation, color }) => {
        const pose = compose(root, { translation: offset, rotation, scale: 1 });
        const entity = world.create();
        world.add(entity, Transform, { translation: pose.translation, rotation: pose.rotation, scale: size });
        world.add(entity, MeshInstance);
        world.add(entity, MeshMaterial, boxMaterial(world, color));
        return entity;
    });
}

/** Stand the bridges of a network, and take away those that are gone. */
export function syncBridges(world: World, graph: RoadGraph): void {
    const standing = world.resource(Bridges);
    for (const [id, { road, entities }] of standing) {
        if (graph.roads.get(id) === road) continue;
        for (const entity of entities) world.destroy(entity);
        standing.delete(id);
    }
    for (const road of bridgesOf(graph)) if (!standing.has(road.id)) standing.set(road.id, { road, entities: spawn(world, road) });
}

/** Make the bridges' materials now, so they are compiled when the first one appears. */
export function warmBridges(world: World): void {
    for (const color of [ASPHALT, PLANKS, CONCRETE, TIMBER, STEEL]) boxMaterial(world, color);
}
