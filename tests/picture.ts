import type { World } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView, Views } from "@dylanebert/shallot/rendering";
import { Picture } from "../src/picture";
import { RtsCamera } from "../src/rts-camera";
import { type Structure, Structures } from "../src/structures";
import { type Vehicle, Vehicles } from "../src/vehicles";

export interface Size {
    width: number;
    height: number;
}

/** What the page draws in place of a machine or building of the rules: its copy of it, from the step after it changed. */
export function drawn<T extends Vehicle | Structure>(world: World, { id, constructor }: T): T {
    const copy = [...world.resource(Vehicles).list, ...world.resource(Structures).list].find((o) => o.id === id && o.constructor === constructor);
    if (!copy) throw new Error("there is no copy of it to draw");
    return copy as T;
}

/** Frames the renderer needs to draw a camera and its shadows in full after a rest. */
const WARM_UP = 2;

/**
 * Draw nothing until `takePicture`. Without a GPU a drawn frame takes about half a second, and the shadows alone a third of
 * that, also when no camera draws; one that is not drawn takes a twentieth. The game, clicks included, goes on as ever.
 */
export function restDrawing(world: World): void {
    const { camera } = world.resource(RtsCamera);
    world.resource(Picture).shadows = "off";
    if (world.resource(Views).get(camera)) detachView(world, camera);
}

/**
 * What the player's camera sees now, drawn in full with shadows. Let the camera settle before; no game time passes here.
 * With a `name` it is also written to SHALLOT_CAPTURE_DIR, if that is set, as `name`.ppm.
 */
export async function takePicture(world: World, size: Size, name?: string) {
    const { camera } = world.resource(RtsCamera);
    restDrawing(world);
    world.resource(Picture).shadows = "sharp";
    attachTexture(world, camera, size);
    for (let i = 0; i < WARM_UP; i++) world.step(0);
    const image = await captureTexture(world, camera);
    restDrawing(world);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir && name) {
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
    }
    return image;
}
