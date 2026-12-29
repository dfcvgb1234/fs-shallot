import { AmbientLight, Camera, DirectionalLight, lookAtRotation, MeshInstance, MeshMaterial, StandardRenderer, Transform, type World } from "@dylanebert/shallot";
import { attachCanvas, RenderLayers } from "@dylanebert/shallot/rendering";
import { boxMaterial } from "./boxes";
import type { Model } from "./structures";
import type { Vehicle } from "./vehicles";
import { destroyVehicleView, makeVehicleView, type VehicleView, writeVehiclePose } from "./view/vehicles";
import type { Quat } from "./vehicles/rig";

/** The machine looked at in the shop, turning in a picture of its own: it stands far below the map, seen only by a second camera. */

/** Where the machine stands, out of sight of everything else. */
const STAGE = -5000;
/** The layer of the preview's camera, lights and machine; the map is on layer 1. */
const LAYER = 2;
/** Radians a second it turns. */
const TURN = 0.5;
/** Vertical field of view, in degrees. */
const FOV = 30;

export const Preview = {
    create: () => ({
        /** where to draw it: put here by the shop's window */
        canvas: null as HTMLCanvasElement | null,
        Model: null as Model | null,
        vehicle: null as Vehicle | null,
        view: null as VehicleView | null,
        camera: 0,
        /** a dark patch under the machine: only the map's sun can cast shadows */
        shade: 0,
        /** the camera, the lights, the floor and the patch */
        entities: [] as number[],
        angle: 0.6,
    }),
};

/** Light machines from the front, with entities that `make` puts where they are seen. */
export function lightStage(world: World, make: () => number): void {
    const { rotation } = world.storage(Transform);
    const sun = make();
    rotation.set(sun, ...lookAtRotation(0, 0, 0, 0.6, -1, -0.7));
    world.add(sun, DirectionalLight, { color: 0xfff0d8, illuminance: 7000 });
    const fill = make();
    rotation.set(fill, ...lookAtRotation(0, 0, 0, -0.7, -0.5, 0.3));
    world.add(fill, DirectionalLight, { color: 0xb8d0ff, illuminance: 2200 });
}

/** Put up the camera, the lights and the floor. */
function openPreview(world: World, canvas: HTMLCanvasElement): void {
    const preview = world.resource(Preview);
    const make = () => {
        const entity = world.create();
        world.add(entity, Transform, { translation: [0, STAGE, 0] });
        world.add(entity, RenderLayers, { mask: LAYER });
        preview.entities.push(entity);
        return entity;
    };
    lightStage(world, make);

    // Far enough that it fills the picture to the top.
    const floor = make();
    world.storage(Transform).translation.set(floor, 0, STAGE - 0.1, 0);
    world.storage(Transform).scale.set(floor, 600, 0.2, 600);
    world.add(floor, MeshInstance);
    world.add(floor, MeshMaterial, boxMaterial(world, [0.33, 0.26, 0.165], 1, 0.95));
    preview.shade = make();
    world.add(preview.shade, MeshInstance);
    world.add(preview.shade, MeshMaterial, boxMaterial(world, [0.09, 0.065, 0.04], 0.6, 1));

    preview.camera = make();
    world.add(preview.camera, Camera, { fov: FOV, clearColor: 0xa8966e, near: 0.5, far: 400 });
    world.add(preview.camera, StandardRenderer);
    world.add(preview.camera, AmbientLight, { color: 0xcfe0ff, brightness: 500 });
    attachCanvas(world, preview.camera, canvas);
}

/** Show a machine on the stage, in place of the one there. */
function present(world: World, Model: Model): void {
    const preview = world.resource(Preview);
    if (preview.view) destroyVehicleView(world, preview.view);
    preview.Model = Model;
    const vehicle = (preview.vehicle = new Model());
    preview.view = makeVehicleView(world, vehicle);
    for (const entity of preview.view.entities) world.add(entity, RenderLayers, { mask: LAYER });

    world.storage(Transform).translation.set(preview.shade, 0, STAGE + 0.01, 0);
    world.storage(Transform).scale.set(preview.shade, vehicle.width * 0.95, 0.02, vehicle.length * 0.95);

    // Far enough back that it fits whichever way it is turned.
    const radius = Math.hypot(vehicle.length, vehicle.width, vehicle.height) / 2;
    const away = (radius * 1.05) / Math.sin((FOV / 2) * (Math.PI / 180));
    const eye = [0, STAGE + vehicle.height / 2 + away * 0.32, away * 0.95] as const;
    const transform = world.storage(Transform);
    transform.translation.set(preview.camera, ...eye);
    transform.rotation.set(preview.camera, ...lookAtRotation(...eye, 0, STAGE + vehicle.height / 2, 0));
}

/** Show a machine, turned a little further each frame. Nothing is drawn until there is a canvas for it. */
export function turnPreview(world: World, Model: Model): void {
    const preview = world.resource(Preview);
    if (!preview.canvas) return;
    if (!preview.entities.length) openPreview(world, preview.canvas);
    if (preview.Model !== Model) present(world, Model);
    preview.angle += world.time.realDeltaTime * TURN;
    const rotation: Quat = [0, Math.sin(preview.angle / 2), 0, Math.cos(preview.angle / 2)];
    writeVehiclePose(world, preview.vehicle!, preview.view!, { translation: [0, STAGE, 0], rotation, scale: 1 });
    world.storage(Transform).rotation.set(preview.shade, ...rotation);
}

/** Take it all down, so that a closed shop costs nothing to draw. */
export function closePreview(world: World): void {
    const preview = world.resource(Preview);
    if (!preview.entities.length) return;
    if (preview.view) destroyVehicleView(world, preview.view);
    // Its view goes with the camera.
    for (const entity of preview.entities) world.destroy(entity);
    Object.assign(preview, { Model: null, vehicle: null, view: null, camera: 0, shade: 0, entities: [] });
}
