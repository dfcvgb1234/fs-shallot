import { AmbientLight, Camera, CameraMode, lookAtRotation, MeshInstance, MeshMaterial, StandardRenderer, Transform, type World } from "@dylanebert/shallot";
import { attachTexture, captureTexture, RenderLayers } from "@dylanebert/shallot/rendering";
import { boxMaterial } from "./boxes";
import { lightStage } from "./shop-preview";
import type { Vehicle } from "./vehicles";
import type { Quat, Vec3 } from "./vehicles/rig";
import { destroyVehicleView, makeVehicleView, type VehicleView, writeVehiclePose } from "./view/vehicles";

/**
 * A still picture of one machine of each category, for the shop's tiles. They are taken once, when the shop first opens:
 * all machines stand side by side far below the map, each made to fill its cell, and one camera draws them into one texture.
 */

/** Pixels of one picture: twice as many as it takes up on the page. */
export const PICTURE = { width: 240, height: 144 };
/** Pictures side by side in the texture. */
const ACROSS = 6;
/** Where the machines stand, and the layer of all that is there: apart from the map and from the turning machine. */
const STAGE = -10_000;
const LAYER = 4;
/** A cell is 1 high, and this wide. */
const WIDE = PICTURE.width / PICTURE.height;
/** Share of its cell a machine fills. */
const FILL = 0.88;
/** Radians a machine is turned away from the camera, and the camera looks down. */
const TURNED = 0.9;
const DOWN = 0.36;
/** Frames the renderer needs to draw a new camera in full. */
const WARM_UP = 3;

export const Pictures = {
    create: () => ({
        /** what to show and where to draw it: put here by the shop's window, and taken away once they are drawn */
        wanted: [] as { vehicle: Vehicle; canvas: HTMLCanvasElement }[],
        camera: 0,
        views: [] as VehicleView[],
        entities: [] as number[],
        /** frames since the machines were put up */
        frames: 0,
    }),
};

/** Put up the machines, the lights and the camera. */
function pose(world: World): void {
    const pictures = world.resource(Pictures);
    const { wanted, views, entities } = pictures;
    const make = () => {
        const entity = world.create();
        world.add(entity, Transform, { translation: [0, STAGE, 0] });
        world.add(entity, RenderLayers, { mask: LAYER });
        entities.push(entity);
        return entity;
    };
    lightStage(world, make);

    const down = Math.ceil(wanted.length / ACROSS);
    const [sin, cos] = [Math.sin(DOWN), Math.cos(DOWN)];
    const rotation: Quat = [0, Math.sin(TURNED / 2), 0, Math.cos(TURNED / 2)];
    for (const [i, { vehicle }] of wanted.entries()) {
        const { width, height, length } = vehicle;
        // Half of what the turned machine takes up, across and up the picture.
        const x = (width * Math.cos(TURNED) + length * Math.sin(TURNED)) / 2;
        const y = (height * cos + (width * Math.sin(TURNED) + length * Math.cos(TURNED)) * sin) / 2;
        const scale = FILL * Math.min(WIDE / 2 / x, 0.5 / y);
        // The middle of its cell, on the plane that faces the camera.
        const right = ((i % ACROSS) - (ACROSS - 1) / 2) * WIDE;
        const up = (down - 1) / 2 - Math.floor(i / ACROSS);
        const feet: Vec3 = [right, STAGE + up * cos - (height / 2) * scale, -up * sin];

        const view = makeVehicleView(world, vehicle);
        for (const entity of view.entities) world.add(entity, RenderLayers, { mask: LAYER });
        writeVehiclePose(world, vehicle, view, { translation: feet, rotation, scale });
        views.push(view);

        const shade = make();
        const transform = world.storage(Transform);
        transform.translation.set(shade, ...feet);
        transform.rotation.set(shade, ...rotation);
        transform.scale.set(shade, width * 0.95 * scale, 0.002, length * 0.95 * scale);
        world.add(shade, MeshInstance);
        world.add(shade, MeshMaterial, boxMaterial(world, [0.09, 0.065, 0.04], 0.6, 1));
    }

    const camera = (pictures.camera = make());
    const eye: Vec3 = [0, STAGE + 20 * sin, 20 * cos];
    world.storage(Transform).translation.set(camera, ...eye);
    world.storage(Transform).rotation.set(camera, ...lookAtRotation(...eye, 0, STAGE, 0));
    world.add(camera, Camera, { mode: CameraMode.Orthographic, size: down / 2, near: 0.1, far: 60, clearColor: 0xd9c9a5 });
    world.add(camera, StandardRenderer);
    world.add(camera, AmbientLight, { color: 0xcfe0ff, brightness: 500 });
    attachTexture(world, camera, { width: ACROSS * PICTURE.width, height: down * PICTURE.height });
}

/** Cut what the camera drew into the pictures, and take everything down. */
async function develop(world: World): Promise<void> {
    const pictures = world.resource(Pictures);
    const { wanted, camera } = pictures;
    pictures.wanted = [];
    try {
        const { rgba, width, height } = await captureTexture(world, camera);
        const sheet = new ImageData(new Uint8ClampedArray(rgba), width, height);
        for (const [i, { canvas }] of wanted.entries()) {
            const [x, y] = [(i % ACROSS) * PICTURE.width, Math.floor(i / ACROSS) * PICTURE.height];
            canvas.getContext("2d")!.putImageData(sheet, -x, -y, x, y, PICTURE.width, PICTURE.height);
        }
    } catch (error) {
        // The tiles still have their names.
        if (!world.disposed) console.warn("the shop's pictures could not be taken", error);
    }
    if (world.disposed) return;
    for (const view of pictures.views) destroyVehicleView(world, view);
    // Its texture goes with the camera.
    for (const entity of pictures.entities) world.destroy(entity);
    Object.assign(pictures, { views: [], entities: [], camera: 0 });
}

/** Take the pictures that are wanted, over a few frames. Call every frame while the shop is open. */
export function takePictures(world: World): void {
    const pictures = world.resource(Pictures);
    if (!pictures.wanted.length) return;
    if (!pictures.camera) pose(world);
    else if (++pictures.frames === WARM_UP) void develop(world);
}
