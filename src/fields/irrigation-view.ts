import { MeshInstance, MeshMaterial, NotShadowCaster, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { boxMaterial, type Color } from "../boxes";
import { shownTime } from "../economy/clock";
import { Sprinkler, Structures } from "../structures";
import { mayBeSeen, RtsCamera } from "../rts-camera";
import { FIELD_ID, Ground, heightAt, shownMap } from "../terrain";
import type { WaterTanker } from "../vehicles";
import { axisAngle, compose, IDENTITY, multiply, type Quat, type Vec3 } from "../vehicles/rig";
import { partMesh } from "../view/shapes";
import { structureView, StructureViewPlugin } from "../view/structures";
import { shownVehicle } from "../view/between";
import { vehicleNode, VehicleViewPlugin } from "../view/vehicles";
import { Irrigating } from "./irrigation";
import type { Point2 } from "./geometry";
import { drapedLine } from "../view/ground";
import { picked } from "../selection";
import { Placing } from "../structures/placing";
import { ConnectPlugin } from "../protocol/local";

/** Draws water: under a tanker's boom, out of a sprinkler's gun, and the circle a sprinkler reaches. */

/** One puff of spray or drop to draw this frame, in world space. */
interface Bit {
    at: Vec3;
    size: Vec3;
    rotation: Quat;
}
type Look = "spray" | "drop";

const LOOKS: Record<Look, { color: Color; opacity: number; shape: "box" | "cone" }> = {
    spray: { color: [0.86, 0.94, 1], opacity: 0.2, shape: "cone" },
    drop: { color: [0.92, 0.97, 1], opacity: 0.6, shape: "box" },
};

/** Entities to draw them with, reused from frame to frame. */
const WateringView = { create: () => ({ pools: new Map<Look, number[]>(), /** whether any were shown last frame */ shown: false }) };

const HIDDEN: Bit = { at: [0, -1000, 0], size: [0.01, 0.01, 0.01], rotation: IDENTITY };
const RING = 0x6fc3ff;
/** Radians a second a sprinkler's gun turns. */
const TURNS = 0.16;
/** Drops in the air from one sprinkler, and seconds each of them flies. */
const DROPS = 90;
const FLIGHT = 2.6;
/** Meters of the gun's mouth from the ground and from the middle, and how high the jet goes. */
const MOUTH: Point2 = [2.6, 1.1];
const ARC = 9;

/** A number from 0 to 1 that is always the same for the same one. */
const chance = (i: number, salt: number) => {
    const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
    return v - Math.floor(v);
};

/** Cones of water from the boom down to the crop, each wavering a little. */
function underBoom(world: World, tool: WaterTanker, time: number): Bit[] {
    const root = tool.groundPose(world);
    const frame = vehicleNode(world, tool, "Boom_Frame") ?? compose(root, { translation: [0, 0.9, tool.toolAt], rotation: IDENTITY, scale: 1 });
    const nozzles = compose(frame, { translation: [0, -0.22, 0], rotation: IDENTITY, scale: 1 }).translation[1] - root.translation[1];
    const height = Math.max(0.35, nozzles - tool.cropHeight * 0.75);
    return Array.from({ length: Math.round(tool.toolWidth) }, (_, i) => {
        const waver = Math.sin(time * 9 + i * 2.3) * 0.5 + Math.sin(time * 14.3 + i * 5.1) * 0.5;
        const place = compose(root, { translation: [i + 0.5 - tool.toolWidth / 2, nozzles - height, tool.toolAt - 0.3], rotation: IDENTITY, scale: 1 });
        return { at: place.translation, size: [1.5 + 0.1 * waver, height, 1 + 0.2 * waver], rotation: multiply(root.rotation, axisAngle([1, 0, 0], 0.3 + 0.05 * waver)) };
    });
}

/** The jet from a sprinkler's gun: drops that leave it as it turns, and spread out as they fall. */
function jet(world: World, sprinkler: Sprinkler, time: number): Record<Look, Bit[]> {
    const map = shownMap(world);
    const [high, ahead] = MOUTH;
    const [x, z] = sprinkler.position;
    const drops: Bit[] = [];
    for (let i = 0; i < DROPS; i++) {
        const flown = (time / FLIGHT + chance(i, 1)) % 1;
        // It left when the gun was turned less far, but at high speeds of the game the jet would curl up.
        const turn = sprinkler.heading + sprinkler.turned - Math.min(0.35, TURNS * FLIGHT) * flown + (chance(i, 2) - 0.5) * 0.12 * flown;
        // Most of it goes all the way, and some rains down before.
        const far = ahead + (sprinkler.reach - ahead) * (i % 4 ? 0.88 + 0.12 * chance(i, 3) : 0.35 + 0.5 * chance(i, 3)) * flown;
        const at: Point2 = [x + Math.sin(turn) * far, z + Math.cos(turn) * far];
        const ground = map ? Math.max(0, heightAt(map, ...at)) : sprinkler.floor;
        const y = (sprinkler.floor + high) * (1 - flown) + ground * flown + 4 * ARC * flown * (1 - flown);
        // Turned along the way it flies.
        const slope = Math.atan2(4 * ARC * (1 - 2 * flown), sprinkler.reach);
        const thick = 0.07 + 0.09 * flown;
        drops.push({ at: [at[0], y, at[1]], size: [thick, thick, 0.7 + 0.9 * flown], rotation: multiply(axisAngle([0, 1, 0], turn), axisAngle([1, 0, 0], -slope)) });
    }
    const spray = Array.from({ length: 7 }, (_, i): Bit => {
        const turn = sprinkler.heading + sprinkler.turned - 0.35 + (chance(i, 5) - 0.5) * 0.14;
        const far = sprinkler.reach * (0.72 + 0.26 * chance(i, 6));
        const at: Point2 = [x + Math.sin(turn) * far, z + Math.cos(turn) * far];
        const puff = 2.2 + 0.4 * Math.sin(time * 7 + i * 2.1);
        return { at: [at[0], map ? Math.max(0, heightAt(map, ...at)) : sprinkler.floor, at[1]], size: [puff, puff * 1.3, puff], rotation: IDENTITY };
    });
    return { spray, drop: drops };
}

function draw(world: World, bits: Record<Look, Bit[]>): void {
    const { pools } = world.resource(WateringView);
    const transform = world.storage(Transform);
    for (const look of Object.keys(LOOKS) as Look[]) {
        const { color, opacity, shape } = LOOKS[look];
        const wanted = bits[look];
        let pool = pools.get(look);
        if (!pool) pools.set(look, (pool = []));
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

/** The circle a sprinkler reaches, on the ground. */
function reachRing(world: World, { position: [x, z], reach }: Sprinkler): void {
    const map = shownMap(world);
    if (!map) return;
    const sides = 48;
    const at = (i: number): Point2 => [x + Math.sin((i / sides) * Math.PI * 2) * reach, z + Math.cos((i / sides) * Math.PI * 2) * reach];
    for (let i = 0; i < sides; i++) drapedLine(world, map, at(i), at(i + 1), RING, 3);
}

/** Meters from what the camera looks at within which the water of sprinklers is drawn, as a share of how far away the camera is, and at least. */
const WATER_RANGE = 5;
const WATER_NEAREST = 400;

/** Draw the water of tankers at work and sprinklers that run. With nothing it makes one of each, so their pipelines compile at the start. */
export function drawWatering(world: World, jobs: readonly { field: number; tool: WaterTanker }[]): void {
    const view = world.resource(WateringView);
    const time = shownTime(world);
    const structures = world.resource(Structures);
    const camera = world.resource(RtsCamera);
    const bits: Record<Look, Bit[]> = { spray: [], drop: [] };
    const { cover } = world.resource(Ground);
    for (const { field, tool } of jobs)
        if (tool.applying) bits.spray.push(...underBoom(world, shownVehicle(world, tool), time).filter(({ at }) => (cover.get(cover.cell(at[0]), cover.cell(at[2])) & FIELD_ID) === field));
    for (const structure of structures.list) {
        if (!(structure instanceof Sprinkler)) continue;
        if (structure.id === picked(world, "structure")) reachRing(world, structure);
        if (structure.running) {
            structure.turned = (time * TURNS + structure.id) % (Math.PI * 2);
            structureView(world, structure);
            const [x, z] = structure.position;
            const far = Math.hypot(x - camera.shownX, z - camera.shownZ) > Math.max(WATER_NEAREST, camera.shownDistance * WATER_RANGE);
            if (far || !mayBeSeen(world, x, structure.floor, z, structure.reach + 20)) continue;
            const { spray, drop } = jet(world, structure, time);
            bits.spray.push(...spray);
            bits.drop.push(...drop);
        }
    }
    const { ghost } = world.resource(Placing);
    if (ghost instanceof Sprinkler && ghost.position[1] > -1e3) reachRing(world, ghost);
    const any = bits.spray.length > 0 || bits.drop.length > 0;
    if (any || view.shown || !view.pools.size) draw(world, bits);
    view.shown = any;
}

export const IrrigationViewPlugin: Plugin = {
    name: "IrrigationView",
    dependencies: [ConnectPlugin, VehicleViewPlugin, StructureViewPlugin],
    // Its entities are made now, so that their pipelines compile at warm-up.
    initialize: (world) => drawWatering(world, []),
    systems: [{ name: "Irrigation/Draw", update: (world) => drawWatering(world, world.resource(Irrigating).jobs) }],
};
