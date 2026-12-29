import { MeshInstance, MeshMaterial, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { loadModels, ModelAssets } from "../assets";
import { boxMaterial } from "../boxes";
import { mayBeSeen, RtsCamera, RtsCameraPlugin } from "../rts-camera";
import { Terrain } from "../terrain";
import { atRest, buildRig, Carrier, Header, HeaderWagon, Implement, type Rig, type Vehicle, VEHICLE_MODELS, Vehicles } from "../vehicles";
import { compose, IDENTITY, multiply, type Pose, type Vec3 } from "../vehicles/rig";
import { shownVehicle } from "./between";
import { ConnectPlugin } from "../protocol/local";

/** What a vehicle is drawn with. The vehicle itself knows nothing of it. */
export interface VehicleView {
    entities: number[];
    /** the loaded model's node tree, when it is drawn from its asset */
    rig: Rig | null;
    /** where each rig node was last drawn */
    nodePoses: Pose[];
    /** where the vehicle was when its entities were last posed */
    posed: { x: number; z: number; heading: number } | null;
}

/** What each vehicle in the world is drawn with. */
export const VehicleViews = { create: () => new Map<Vehicle, VehicleView>() };

/** Create what a vehicle is drawn with: the glTF model's parts if its asset is loaded, else one box per part. */
export function makeVehicleView(world: World, vehicle: Vehicle): VehicleView {
    const view: VehicleView = { entities: [], rig: null, nodePoses: [], posed: null };
    const gltf = vehicle.asset ? world.resource(ModelAssets).models.get(vehicle.asset) : undefined;
    if (gltf) {
        view.rig = buildRig(gltf);
        for (const primitive of gltf.primitives) {
            const entity = world.create();
            world.add(entity, Transform);
            world.add(entity, MeshInstance, { mesh: primitive.mesh });
            world.add(entity, MeshMaterial, primitive.material);
            view.entities.push(entity);
        }
        return view;
    }
    for (const part of vehicle.parts()) {
        const entity = world.create();
        world.add(entity, Transform, { scale: part.size });
        world.add(entity, MeshInstance);
        world.add(entity, MeshMaterial, boxMaterial(world, part.color, 1, 0.55));
        view.entities.push(entity);
    }
    return view;
}

export function destroyVehicleView(world: World, view: VehicleView): void {
    for (const entity of view.entities) world.destroy(entity);
    view.entities = [];
}

/** Write a vehicle's pose, and its parts' poses, to its entities: on the ground, or at a given place. */
export function writeVehiclePose(world: World, vehicle: Vehicle, view: VehicleView, root = vehicle.groundPose(world)): void {
    view.posed = { x: vehicle.position[0], z: vehicle.position[1], heading: vehicle.shownHeading };
    const transform = world.storage(Transform);
    const write = (entity: number, pose: Pose, scale: Vec3) => {
        transform.translation.set(entity, ...pose.translation);
        transform.rotation.set(entity, ...pose.rotation);
        transform.scale.set(entity, ...scale);
    };
    const { rig, entities } = view;
    if (rig) {
        const model: Pose = { ...root, scale: root.scale * vehicle.modelScale };
        const globals: Pose[] = [];
        for (const node of rig.nodes) {
            const motion = vehicle.nodeMotion(node);
            const shift = vehicle.nodeShift(node);
            const local: Pose = {
                translation: shift ? [node.translation[0] + shift[0], node.translation[1] + shift[1], node.translation[2] + shift[2]] : node.translation,
                rotation: motion ? multiply(node.rotation, motion) : node.rotation,
                scale: node.scale,
            };
            globals.push(compose(node.parent < 0 ? model : globals[node.parent]!, local));
        }
        view.nodePoses = globals;
        for (let i = 0; i < entities.length; i++) {
            const pose = globals[rig.primitiveNodes[i]!]!;
            write(entities[i]!, pose, [pose.scale, pose.scale, pose.scale]);
        }
        return;
    }
    const parts = vehicle.parts();
    for (let i = 0; i < entities.length; i++) {
        const part = parts[i]!;
        write(entities[i]!, compose(root, { translation: part.offset, rotation: IDENTITY, scale: 1 }), [part.size[0] * root.scale, part.size[1] * root.scale, part.size[2] * root.scale]);
    }
}

/** What a vehicle in the world is drawn with, made now if it has nothing yet. */
export function vehicleView(world: World, vehicle: Vehicle): VehicleView {
    const views = world.resource(VehicleViews);
    let view = views.get(vehicle);
    if (!view) {
        view = makeVehicleView(world, vehicle);
        views.set(vehicle, view);
        writeVehiclePose(world, shownVehicle(world, vehicle), view);
    }
    return view;
}

/** Draw a vehicle where it is now, or on its way there (see ./between), and what it tows or carries with it. */
export function poseVehicle(world: World, vehicle: Vehicle): void {
    writeVehiclePose(world, shownVehicle(world, vehicle), vehicleView(world, vehicle));
    if (vehicle instanceof Carrier && vehicle.implement) poseVehicle(world, vehicle.implement);
    if (vehicle instanceof HeaderWagon && vehicle.header && !vehicle.header.tractor) poseVehicle(world, vehicle.header);
}

/** Where a node of a vehicle's model was last drawn, or null (no such node, or drawn as boxes). */
export function vehicleNode(world: World, vehicle: Vehicle, name: string): Pose | null {
    const { rig, nodePoses } = vehicleView(world, vehicle);
    const i = rig?.nodes.findIndex((node) => node.name === name) ?? -1;
    return nodePoses[i] ?? null;
}

/** Load every vehicle model's glTF asset. */
export const loadVehicleAssets = (world: World): Promise<void> => loadModels(world, VEHICLE_MODELS.map((Model) => new Model().asset), "vehicle");

/** Meters from the camera within which every machine is posed in every frame. */
const POSED_WITHIN = 250;
/** How far a machine further away may move before it is posed again, as a share of its distance: less than a pixel. */
const UNSEEN_MOVE = 0.0005;
/** Frames in which every machine is posed at least once: those further away, and those at rest, whose ground may have changed. */
const POSED_EVERY = 16;
const RESTING_EVERY = 64;

const Posing = { create: () => ({ frame: 0, ground: "" }) };

/** Take away what is drawn of vehicles that are gone. */
function dropViews(world: World): void {
    const views = world.resource(VehicleViews);
    const { list } = world.resource(Vehicles);
    if (views.size <= list.length && list.every((vehicle) => views.has(vehicle))) return;
    const there = new Set(list);
    for (const [vehicle, view] of views) {
        if (there.has(vehicle)) continue;
        destroyVehicleView(world, view);
        views.delete(vehicle);
    }
}

/** Update the entities of the machines that moved, as far as that can be seen. */
function poseVehicles(world: World): void {
    dropViews(world);
    const state = world.resource(Posing);
    const terrain = world.resource(Terrain);
    const { camera } = world.resource(RtsCamera);
    const { translation } = world.storage(Transform);
    const [cx, cy, cz] = camera ? [translation.x.get(camera), translation.y.get(camera), translation.z.get(camera)] : [0, 0, 0];
    const ground = `${terrain.version} ${terrain.shape}`;
    const everything = ground !== state.ground || !camera;
    state.ground = ground;
    state.frame++;
    for (const [i, vehicle] of world.resource(Vehicles).list.entries()) {
        const { posed } = vehicleView(world, vehicle);
        // What is in tow is posed with what tows it, and a header with the wagon it is on.
        if (vehicle instanceof Implement && (vehicle.tractor || vehicle instanceof Header)) continue;
        const { position, shownHeading } = shownVehicle(world, vehicle);
        if (posed && !everything) {
            const turn = (state.frame + i) % (atRest(vehicle) ? RESTING_EVERY : POSED_EVERY) === 0;
            const moved = Math.hypot(position[0] - posed.x, position[1] - posed.z) + Math.abs(shownHeading - posed.heading) * vehicle.length;
            const distance = Math.hypot(position[0] - cx, cy, position[1] - cz);
            if (!turn && moved <= (atRest(vehicle) ? 1e-6 : distance < POSED_WITHIN ? -1 : distance * UNSEEN_MOVE)) continue;
            // Room around it for its shadow, and for coming into view before the next frame.
            if (!turn && !mayBeSeen(world, position[0], 0, position[1], 80)) continue;
        }
        poseVehicle(world, vehicle);
    }
}

export const VehicleViewPlugin: Plugin = {
    name: "VehicleView",
    dependencies: [ConnectPlugin, RtsCameraPlugin],
    initialize: loadVehicleAssets,
    systems: [{ name: "Vehicles/Pose", update: poseVehicles }],
};
