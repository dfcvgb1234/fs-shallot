import { MeshInstance, MeshMaterial, Meshes, type MeshHandle, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { boxMaterial, type Color } from "../boxes";
import { GOODS } from "../goods";
import { RtsCamera, RtsCameraPlugin } from "../rts-camera";
import { HayShelter, Structures, StructuresPlugin } from "../structures";
import { Terrain } from "../terrain";
import { BaleTrailer, standingHeight, Vehicles, VehiclesPlugin } from "../vehicles";
import { axisAngle, compose, type Pose } from "../vehicles/rig";
import { shownVehicle } from "../view/between";
import { BALE_GOODS, BALE_KINDS, BALE_SIZES, type BaleGood, type BaleKind, Bales, deckSlot, visibleSlots } from ".";

/** Draws the bales there are: on fields near the camera, on trailers and in shelters. */

/** What is drawn alike: bales of a size, of one good. */
type Look = `${BaleKind} ${BaleGood}`;
const LOOKS = BALE_KINDS.flatMap((kind) => BALE_GOODS.map((good) => ({ kind, good, look: `${kind} ${good}` as Look })));
/** Meters from what the camera looks at within which a kind of bale is drawn, as a share of how far away the camera is, and at least. */
const RANGE: Record<BaleKind, number> = { small: 2.5, medium: 5, large: 5 };
const NEAREST = 160;
/** What they are drawn in: hay a duller green than its sign in the lists, or it would look like straw in the sun. */
const COLORS: Record<BaleGood, Color> = { straw: GOODS.straw.color, hay: [0.31, 0.34, 0.11] };
/** Most bales drawn of one look. */
const MOST = 6000;

/** Entities that draw the bales, reused from frame to frame. */
const BaleView = { create: () => ({ pools: new Map<Look, number[]>(), shown: new Map<Look, number>(), meshes: new Map<BaleKind, MeshHandle>(), lying: { key: "", poses: new Map<Look, Pose[]>() }, sheltered: new WeakMap<HayShelter, { key: string; poses: { look: Look; pose: Pose }[] }>(), drawn: new Map<number, Pose>() }) };

/** A bale: a box with its edges taken off, and the strings around it standing out a little. */
export function baleMesh(kind: BaleKind): { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> } {
    const { width, height, length } = BALE_SIZES[kind];
    const vertices: number[] = [];
    const indices: number[] = [];
    /** A ring of the bale's outline at z, `inset` from its full size. */
    const cut = Math.min(width, height) * 0.09;
    const ring = (z: number, inset: number): [number, number, number][] => {
        const [x, y] = [width / 2 - inset, height / 2 - inset];
        return ([[x - cut, -y], [x, -y + cut], [x, y - cut], [x - cut, y], [-x + cut, y], [-x, y - cut], [-x, -y + cut], [-x + cut, -y]] as const).map(([a, b]) => [a, b, z]);
    };
    const face = (points: readonly (readonly [number, number, number])[]) => {
        const [a, b, c] = [points[0]!, points[1]!, points[2]!];
        const [u, v] = [b.map((n, i) => n - a[i]!), c.map((n, i) => n - a[i]!)] as [number[], number[]];
        const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
        const l = Math.hypot(...n) || 1;
        const base = vertices.length / 8;
        for (const p of points) vertices.push(...p, 0, n[0]! / l, n[1]! / l, n[2]! / l, 0);
        for (let i = 1; i + 1 < points.length; i++) indices.push(base, base + i, base + i + 1);
    };
    // Along the bale: its ends taken in, and shallow waists where the wads press apart.
    const wads = kind === "small" ? 3 : 5;
    const rings = [ring(-length / 2, cut * 0.8)];
    for (let i = 0; i < wads; i++) {
        const [from, to] = [-length / 2 + (i * length) / wads, -length / 2 + ((i + 1) * length) / wads];
        const edge = length / wads / 6;
        rings.push(ring(from + edge, 0), ring(to - edge, 0));
        if (i + 1 < wads) rings.push(ring(to, cut * 0.35));
    }
    rings.push(ring(length / 2, cut * 0.8));
    for (let r = 0; r + 1 < rings.length; r++)
        for (let i = 0; i < 8; i++) {
            const [a, b] = [rings[r]!, rings[r + 1]!];
            face([a[i]!, a[(i + 1) % 8]!, b[(i + 1) % 8]!, b[i]!]);
        }
    face([...rings[0]!].reverse());
    face(rings.at(-1)!);
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

function draw(world: World, { kind, good, look }: (typeof LOOKS)[number], poses: readonly Pose[]): void {
    const view = world.resource(BaleView);
    const transform = world.storage(Transform);
    let pool = view.pools.get(look);
    if (!pool) view.pools.set(look, (pool = []));
    if (!view.meshes.has(kind)) view.meshes.set(kind, world.resource(Meshes).add({ name: `${kind} bale`, ...baleMesh(kind) }));
    const count = Math.min(MOST, poses.length);
    // One of each is made at once, so its pipeline compiles at start.
    while (pool.length < Math.max(1, count)) {
        const entity = world.create();
        world.add(entity, Transform);
        world.add(entity, MeshInstance, { mesh: view.meshes.get(kind)! });
        world.add(entity, MeshMaterial, boxMaterial(world, COLORS[good], 1, 0.95));
        pool.push(entity);
    }
    for (let i = 0; i < count; i++) {
        const entity = pool[i]!;
        // Those that lie still are where they were drawn before.
        if (view.drawn.get(entity) === poses[i]) continue;
        view.drawn.set(entity, poses[i]!);
        const { translation, rotation } = poses[i]!;
        transform.translation.set(pool[i]!, ...translation);
        transform.rotation.set(pool[i]!, ...rotation);
        transform.scale.set(pool[i]!, 1, 1, 1);
    }
    const before = view.shown.get(look) ?? pool.length;
    for (let i = count; i < Math.max(before, 1) && i < pool.length; i++) {
        view.drawn.delete(pool[i]!);
        transform.translation.set(pool[i]!, 0, -1000, 0);
    }
    view.shown.set(look, count);
}

/** Where the bales on fields near the camera are. They lie still, so this is only worked out again when something changed. */
function lying(world: World): Map<Look, Pose[]> {
    const view = world.resource(BaleView);
    const { onFields, version } = world.resource(Bales);
    const { focusX, focusZ, shownDistance } = world.resource(RtsCamera);
    const terrain = world.resource(Terrain);
    const step = Math.max(20, shownDistance / 6);
    const [cx, cz] = [Math.round(focusX / step) * step, Math.round(focusZ / step) * step];
    const away = 2 ** Math.round(Math.log2(Math.max(1, shownDistance)));
    const key = `${version}:${terrain.version}:${terrain.settled}:${cx}:${cz}:${away}`;
    if (key === view.lying.key) return view.lying.poses;
    const poses = new Map(LOOKS.map(({ look }) => [look, [] as Pose[]]));
    for (const bales of onFields.values())
        for (const { kind, good, at, heading } of bales) {
            const range = Math.max(NEAREST, away * RANGE[kind]);
            if (Math.abs(at[0] - cx) > range || Math.abs(at[1] - cz) > range) continue;
            poses.get(`${kind} ${good}`)!.push({ translation: [at[0], standingHeight(world, ...at) + BALE_SIZES[kind].height / 2 - 0.02, at[1]], rotation: axisAngle([0, 1, 0], heading), scale: 1 });
        }
    view.lying = { key, poses };
    return poses;
}

/** Where the bales in a shelter that can be seen are, worked out again when some come or go. */
function sheltered(world: World, shelter: HayShelter): { look: Look; pose: Pose }[] {
    const { sheltered } = world.resource(BaleView);
    const key = `${shelter.position} ${shelter.floor} ${shelter.heading} ${shelter.bays.map(({ kind, good, count }) => `${kind} ${good} ${count}`)}`;
    const known = sheltered.get(shelter);
    if (known?.key === key) return known.poses;
    const rotation = axisAngle([0, 1, 0], shelter.heading);
    const poses = shelter.bays.flatMap(({ deck, x, kind, good, count }) =>
        visibleSlots(deck, kind, count).map((i) => {
            const [dx, y, z] = deckSlot(deck, kind, i);
            const [wx, wz] = shelter.toWorld(x + dx, z);
            return { look: `${kind} ${good}` as Look, pose: { translation: [wx, shelter.floor + y, wz], rotation, scale: 1 } as Pose };
        }),
    );
    sheltered.set(shelter, { key, poses });
    return poses;
}

/** Draw all the bales there are to see. */
export function syncBales(world: World): void {
    const all = new Map<Look, Pose[]>([...lying(world)].map(([look, poses]) => [look, [...poses]]));
    const { focusX, focusZ, shownDistance } = world.resource(RtsCamera);
    for (const shelter of world.resource(Structures).list) {
        if (!(shelter instanceof HayShelter) || Math.hypot(shelter.position[0] - focusX, shelter.position[1] - focusZ) > Math.max(NEAREST, shownDistance * 5)) continue;
        for (const { look, pose } of sheltered(world, shelter)) all.get(look)!.push(pose);
    }
    // Last, so that those that lie still keep their places while these move.
    for (const vehicle of world.resource(Vehicles).list) {
        if (!(vehicle instanceof BaleTrailer)) continue;
        const { kind, good, count } = vehicle.bales;
        if (!count) continue;
        const shown = shownVehicle(world, vehicle);
        const root = shown.groundPose(world);
        for (const pose of shown.balePoses()) all.get(`${kind} ${good}`)!.push(compose(root, pose));
    }
    for (const look of LOOKS) draw(world, look, all.get(look.look)!);
}

export const BalesPlugin: Plugin = {
    name: "Bales",
    dependencies: [VehiclesPlugin, StructuresPlugin, RtsCameraPlugin],
    initialize: syncBales,
    systems: [{ name: "Bales/Draw", update: syncBales }],
};
