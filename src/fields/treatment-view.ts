import { MeshInstance, MeshMaterial, NotShadowCaster, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { boxMaterial, type Color } from "../boxes";
import { shownTime } from "../economy/clock";
import { FIELD_ID, Ground } from "../terrain";
import { type CareTool, ManureSpreader, Spreader, type Treatment } from "../vehicles";
import { axisAngle, compose, IDENTITY, multiply, type Pose, type Quat, type Vec3 } from "../vehicles/rig";
import { partMesh } from "../view/shapes";
import { shownVehicle } from "../view/between";
import { vehicleNode, VehicleViewPlugin } from "../view/vehicles";
import { Treating } from "./treatment";
import { ConnectPlugin } from "../protocol/local";

/** Draws what comes out of spreaders and sprayers at work: granules thrown wide, and mist under the boom. */

/** One granule or puff of mist to draw this frame, in world space. */
interface Bit {
    at: Vec3;
    size: Vec3;
    rotation: Quat;
}

const LOOKS: Record<Treatment, { color: Color; opacity: number; shape: "box" | "cone" }> = {
    solid: { color: [0.95, 0.94, 0.88], opacity: 1, shape: "box" },
    liquid: { color: [0.93, 0.9, 0.72], opacity: 0.17, shape: "cone" },
    herbicide: { color: [0.88, 0.94, 1], opacity: 0.17, shape: "cone" },
    manure: { color: [0.2, 0.13, 0.07], opacity: 1, shape: "box" },
};

/** Entities to draw them with, reused from frame to frame. */
export const TreatmentView = { create: () => ({ pools: new Map<Treatment, number[]>(), /** whether any were shown last frame */ shown: false }) };

const HIDDEN: Bit = { at: [0, -1000, 0], size: [0.01, 0.01, 0.01], rotation: IDENTITY };
/** Granules in the air behind a spreader at a time for a meter it spreads, and seconds each of them flies. */
const GRANULES = 15;
const FLIGHT = 0.9;
/** Meters of boom to a puff of mist. */
const PUFF = 1;

/** A number from 0 to 1 that is always the same for the same one. */
const chance = (i: number, salt: number) => {
    const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
    return v - Math.floor(v);
};

/** How much larger the clods of manure are than granules. */
const CLODS = 3;

/** Granules or clods on their way from the discs to the ground, in a fan across the width that is spread. */
function granules(tool: Spreader | ManureSpreader, root: Pose, time: number): Bit[] {
    const [, high, back] = tool.discs;
    const half = tool.toolWidth / 2;
    return Array.from({ length: GRANULES * tool.toolWidth }, (_, i) => {
        const flown = (time / FLIGHT + chance(i, 1)) % 1;
        // To the sides and backward, not onto the tractor.
        const aim = (chance(i, 2) - 0.5) * 2.7;
        const far = half * (0.35 + 0.65 * chance(i, 3)) * flown;
        const y = high + 0.06 + 1.5 * flown - (high + 1.5) * flown * flown;
        const at = compose(root, { translation: [Math.sin(aim) * far, Math.max(0.02, y), back - Math.cos(aim) * far * 0.6 - 0.2], rotation: IDENTITY, scale: 1 });
        const size = (0.035 + 0.025 * chance(i, 4)) * (tool instanceof ManureSpreader ? CLODS : 1);
        return { at: at.translation, size: [size, size, size], rotation: root.rotation };
    });
}

/** Cones of mist from under the boom down to the crop, each wavering a little. */
function mist(world: World, tool: CareTool, root: Pose, time: number): Bit[] {
    const frame = vehicleNode(world, tool, "Boom_Frame") ?? compose(root, { translation: [0, 0.68, tool.toolAt], rotation: IDENTITY, scale: 1 });
    const count = Math.round(tool.toolWidth / PUFF);
    const crop = tool.cropHeight * 0.75;
    // The nozzles are along the bottom of the boom, over the crop's height above the ground.
    const nozzles = compose(frame, { translation: [0, -0.22, 0], rotation: IDENTITY, scale: 1 }).translation[1] - root.translation[1];
    const height = Math.max(0.35, nozzles - crop);
    return Array.from({ length: count }, (_, i) => {
        const waver = Math.sin(time * 9 + i * 2.3) * 0.5 + Math.sin(time * 14.3 + i * 5.1) * 0.5;
        const place = compose(root, { translation: [(i + 0.5 - count / 2) * PUFF, nozzles - height, tool.toolAt - 0.3], rotation: IDENTITY, scale: 1 });
        return {
            at: place.translation,
            size: [PUFF * (1.35 + 0.1 * waver), height, 0.75 + 0.15 * waver],
            // Drifting back as it falls.
            rotation: multiply(root.rotation, axisAngle([1, 0, 0], 0.35 + 0.05 * waver)),
        };
    });
}

function draw(world: World, bits: Record<Treatment, Bit[]>): void {
    const { pools } = world.resource(TreatmentView);
    const transform = world.storage(Transform);
    for (const treatment of Object.keys(LOOKS) as Treatment[]) {
        const { color, opacity, shape } = LOOKS[treatment];
        const wanted = bits[treatment];
        let pool = pools.get(treatment);
        if (!pool) pools.set(treatment, (pool = []));
        while (pool.length < Math.max(1, wanted.length)) {
            const entity = world.create();
            world.add(entity, Transform);
            world.add(entity, MeshInstance, partMesh(world, shape));
            world.add(entity, MeshMaterial, boxMaterial(world, color, opacity, 0.9));
            world.add(entity, NotShadowCaster);
            pool.push(entity);
        }
        pool.forEach((entity, i) => {
            const { at, size, rotation } = wanted[i] ?? HIDDEN;
            transform.translation.set(entity, ...at);
            transform.rotation.set(entity, ...rotation);
            transform.scale.set(entity, ...size);
        });
    }
}

/** Draw what the machines at work on these fields put out, and none of it beside the field. With nothing it makes one of each, so their pipelines compile at the start. */
export function syncTreatments(world: World, jobs: readonly { field: number; tool: CareTool }[]): void {
    const view = world.resource(TreatmentView);
    const time = shownTime(world);
    const bits: Record<Treatment, Bit[]> = { solid: [], liquid: [], herbicide: [], manure: [] };
    const { cover } = world.resource(Ground);
    for (const { field, tool } of jobs) {
        if (!tool.applying || !tool.load) continue;
        const root = shownVehicle(world, tool).groundPose(world);
        const inside = ({ at }: Bit) => (cover.get(cover.cell(at[0]), cover.cell(at[2])) & FIELD_ID) === field;
        bits[tool.load].push(...(tool instanceof Spreader || tool instanceof ManureSpreader ? granules(tool, root, time) : mist(world, tool, root, time)).filter(inside));
    }
    const any = Object.values(bits).some((list) => list.length > 0);
    if (any || view.shown || !view.pools.size) draw(world, bits);
    view.shown = any;
}

export const TreatmentViewPlugin: Plugin = {
    name: "TreatmentView",
    dependencies: [ConnectPlugin, VehicleViewPlugin],
    // Its entities are made now, so that their pipelines compile at warm-up.
    initialize: (world) => syncTreatments(world, []),
    systems: [{ name: "Treatment/Draw", update: (world) => syncTreatments(world, world.resource(Treating).jobs) }],
};
