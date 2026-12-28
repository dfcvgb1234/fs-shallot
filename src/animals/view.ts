import { type MeshHandle, MeshInstance, MeshMaterial, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { loadModels, ModelAssets } from "../assets";
import { boxMaterial, type Color } from "../boxes";
import { Clock } from "../economy/clock";
import type { Point2 } from "../fields/geometry";
import { GOODS } from "../goods";
import { mayBeSeen, RtsCamera, RtsCameraPlugin } from "../rts-camera";
import { heightAt, shownMap } from "../terrain";
import { VegetationPlugin } from "../vegetation";
import type { Animal } from "../vehicles/cargo";
import { axisAngle, compose, IDENTITY, multiply, type Pose, type Vec3 } from "../vehicles/rig";
import { buildRig } from "../vehicles/vehicle";
import { AnimalsPlugin, animalBarns } from ".";
import { SheepBarn } from "./buildings";
import { outsideNow, placesOutside } from "./outside";
import { SPOTS, standAt, standsAt } from "./spots";

/** Draws animals in and around their barns, near the camera: as many as live there, up to a number that fills it. */

const MODELS: Record<Animal, string> = { cattle: "models/cow.glb", sheep: "models/sheep.glb", pigs: "models/pig.glb" };
const KINDS = Object.keys(MODELS) as Animal[];
/** Size of each as a box, for when its model is missing. */
const BOXES: Record<Animal, Vec3> = { cattle: [0.7, 1.4, 2.4], sheep: [0.55, 0.85, 1.4], pigs: [0.5, 0.75, 1.6] };
/** Meters from what the camera looks at within which they are drawn, as a share of how far away it is, and at least; and how far away it can be. */
const RANGE = 2;
const NEAREST = 120;
const FARTHEST = 700;
/** Meters of their legs from their middle. */
const LEGS = 0.6;

/** One piece of an animal that is drawn as a whole: its mesh, what it is made of, and where it sits in the animal. */
interface Piece {
    mesh: MeshHandle | null;
    material: Parameters<World["add"]>[2] | null;
    color: Color;
    pose: Pose;
    size: Vec3;
}

export const AnimalView = { create: () => ({ pieces: new Map<Animal, Piece[]>(), pools: new Map<Animal, number[][]>(), shown: new Map<Animal, number>(), time: 0 }) };

/** What an animal is drawn with: its model's pieces, or a box. */
function piecesOf(world: World, animal: Animal): Piece[] {
    const view = world.resource(AnimalView);
    let pieces = view.pieces.get(animal);
    if (pieces) return pieces;
    const gltf = world.resource(ModelAssets).models.get(MODELS[animal]);
    const { color } = GOODS[animal];
    if (!gltf) pieces = [{ mesh: null, material: null, color, pose: { translation: [0, BOXES[animal][1] / 2, 0], rotation: IDENTITY, scale: 1 }, size: BOXES[animal] }];
    else {
        const rig = buildRig(gltf);
        const poses: Pose[] = [];
        for (const node of rig.nodes) poses.push(node.parent < 0 ? node : compose(poses[node.parent]!, node));
        pieces = gltf.primitives.map(({ mesh, material }, i) => ({ mesh, material, color, pose: poses[rig.primitiveNodes[i]!]!, size: [1, 1, 1] }));
    }
    view.pieces.set(animal, pieces);
    return pieces;
}

function draw(world: World, animal: Animal, at: readonly Pose[]): void {
    const view = world.resource(AnimalView);
    const transform = world.storage(Transform);
    const pieces = piecesOf(world, animal);
    let pools = view.pools.get(animal);
    if (!pools) view.pools.set(animal, (pools = pieces.map(() => [])));
    const before = view.shown.get(animal) ?? 0;
    for (const [p, { mesh, material, color, pose, size }] of pieces.entries()) {
        const pool = pools[p]!;
        // One of each is made at once, so its pipeline compiles at start.
        while (pool.length < Math.max(1, at.length)) {
            const entity = world.create();
            world.add(entity, Transform, { translation: [0, -1000, 0] });
            world.add(entity, MeshInstance, mesh === null ? undefined : { mesh });
            world.add(entity, MeshMaterial, material ?? boxMaterial(world, color));
            pool.push(entity);
        }
        for (const [i, root] of at.entries()) {
            const { translation, rotation, scale } = compose(root, pose);
            transform.translation.set(pool[i]!, ...translation);
            transform.rotation.set(pool[i]!, ...rotation);
            transform.scale.set(pool[i]!, scale * size[0], scale * size[1], scale * size[2]);
        }
        for (let i = at.length; i < before; i++) transform.translation.set(pool[i]!, 0, -1000, 0);
    }
    view.shown.set(animal, at.length);
}

/** An animal on the ground, its legs along the slope it faces. */
function onGround(world: World, [x, z]: Point2, heading: number): Pose {
    const map = shownMap(world)!;
    const at = (along: number) => heightAt(map, x + Math.sin(heading) * along, z + Math.cos(heading) * along);
    const [back, front] = [at(-LEGS), at(LEGS)];
    return { translation: [x, (back + front) / 2, z], rotation: multiply(axisAngle([0, 1, 0], heading), axisAngle([1, 0, 0], -Math.atan2(front - back, 2 * LEGS))), scale: 1 };
}

/** Draw the animals there are to see. They walk on real time, and stand still while the game is paused. */
/** Meters around a barn that its animals and their shadows are within. */
const ROOM = 60;

export function syncAnimals(world: World): void {
    const view = world.resource(AnimalView);
    if (!world.resource(Clock).paused) view.time += Math.min(0.1, world.time.deltaTime);
    const { focusX, focusZ, shownDistance } = world.resource(RtsCamera);
    const all: Record<Animal, Pose[]> = { cattle: [], sheep: [], pigs: [] };
    const range = shownDistance > FARTHEST ? 0 : Math.max(NEAREST, shownDistance * RANGE);
    for (const barn of animalBarns(world)) {
        if (Math.hypot(barn.position[0] - focusX, barn.position[1] - focusZ) > range || !mayBeSeen(world, barn.position[0], barn.floor, barn.position[1], ROOM)) continue;
        const floor = barn.floor + (barn instanceof SheepBarn ? 0.1 : 0.03);
        const time = view.time + barn.id * 37;
        const spots = SPOTS[barn.animal].length;
        const count = Math.min(barn.herd + barn.penned, spots);
        // The same share of a small herd is out as of a big one; the rest are in.
        const outside = outsideNow(world, barn).slice(0, Math.ceil((count * placesOutside(barn).length) / spots));
        for (const { x, z, heading } of standsAt(barn.animal, count - outside.length, time)) {
            const [wx, wz] = barn.toWorld(x, z);
            all[barn.animal].push({ translation: [wx, floor, wz], rotation: axisAngle([0, 1, 0], barn.heading + heading), scale: 1 });
        }
        for (const [i, spot] of outside.entries()) {
            const { x, z, heading } = standAt(spot, i + 50, time);
            all[barn.animal].push(onGround(world, barn.toWorld(x, z), barn.heading + heading));
        }
    }
    for (const animal of KINDS) draw(world, animal, all[animal]);
}

export const AnimalViewPlugin: Plugin = {
    name: "AnimalView",
    dependencies: [AnimalsPlugin, RtsCameraPlugin, VegetationPlugin],
    async initialize(world) {
        await loadModels(world, Object.values(MODELS), "animal");
        syncAnimals(world);
    },
    systems: [{ name: "AnimalView/Draw", update: syncAnimals }],
};
