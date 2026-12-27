import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { addCorner, Fields, finishField, setCrop } from "../src/fields";
import { advanceHarvest, Harvest, harvestStatus, startHarvest } from "../src/fields/harvest";
import { setTool } from "../src/build";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { Haul, haulProblem, waitingText } from "../src/haul";
import { drivers, PathDebug, pathSteps } from "../src/path-debug";
import { RtsCamera } from "../src/rts-camera";
import {
    buyVehicle,
    deleteStructure,
    moveGhost,
    placeStructure,
    rotatePlacing,
    Silo,
    startPlacing,
    Structures,
    type VehicleBarn,
} from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { CombineHarvester, GrainTrailer, GrainTruck, type Tractor, UtilityTractor } from "../src/vehicles";
import { placeBarnNear } from "./structures-helpers";
import { startInSummer } from "./dates";

// Grain from the field to the silo, in the full game: the combine fills its tank and waits, the tractor and
// trailer pull up beside it, take the load, reverse to a silo, tip, and park again.
// Run by path: `bun test ./tests/hauling.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 3);
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let barn: VehicleBarn;
let silo: Silo;
let tractor: Tractor;
let trailer: GrainTrailer;
let combine: CombineHarvester;
let field = 0;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureHauling",
                dependencies: [GamePlugin],
                initialize(world) {
                    attachTexture(world, world.resource(RtsCamera).camera, { width: WIDTH, height: HEIGHT });
                },
            },
        ],
    });
    // These check the tools themselves; planning, paying and waiting are in economy.node.ts.
    app.world.resource(Intake).sandbox = true;
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    startInSummer(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Draw the game from close by, and count the pixels the color of wheat grain. */
async function frame(name: string, [x, z]: readonly [number, number], distance: number, yaw: number) {
    const camera = app.world.resource(RtsCamera);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    // A moment for the camera to settle.
    for (let i = 0; i < 8; i++) app.world.step(0.05);
    const image = await captureTexture(app.world, camera.camera);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) {
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
    }
    return image;
}

/** Neither end of the tractor and trailer is inside a building it does not park in. */
function clearOfWalls() {
    for (const v of [tractor, trailer])
        for (const s of app.world.resource(Structures).list)
            if (s instanceof Silo) expect(s.contains(...v.position)).toBe(false);
            else {
                // In the barn only by the open front: inside its own bay or its trailer's, not through a wall.
                const [x] = s.toLocal(...v.position);
                const aside = [tractor, trailer].map((home) => Math.abs(x - s.toLocal(...barn.bayPose(barn.bays.indexOf(home)).at)[0]));
                if (s.contains(...v.position)) expect(Math.min(...aside)).toBeLessThan(2);
            }
}

/** What every waypoint seen so far was for. */
const reasons = new Set<string>();

/** Run the farm until something is so. */
function until(done: () => boolean, limit = 1500): number {
    let seconds = 0;
    for (; !done(); seconds += 0.5) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${JSON.stringify([harvestStatus(app.world, field), job()?.stage])}`);
        advanceHarvest(app.world, 0.5);
        if (trailer) clearOfWalls();
        for (const vehicle of drivers(app.world)) for (const step of pathSteps(vehicle)) reasons.add(step.why);
    }
    return seconds;
}

function placeSilo(near: readonly [number, number]): Silo {
    startPlacing(app.world, "silo");
    const state = app.world.resource(Structures);
    for (let radius = 45; radius < 160; radius += 8)
        for (let a = 0; a < 16; a++) {
            const angle = (a / 16) * Math.PI * 2;
            state.heading = 0;
            rotatePlacing(app.world, a * 1.5);
            moveGhost(app.world, [near[0] + Math.sin(angle) * radius, near[1] + Math.cos(angle) * radius]);
            if (state.problem) continue;
            // Room in front to line up and reverse in.
            const ghost = state.ghost!;
            const strip = Array.from({ length: 12 }, (_, i) => ghost.toWorld(0, i * 4));
            if (strip.some((p) => barn.contains(...p, 6) || Math.max(Math.abs(p[0]), Math.abs(p[1])) < 40)) continue;
            const placed = placeStructure(app.world);
            if (placed instanceof Silo) return placed;
        }
    throw new Error("no place for a silo");
}

const job = () => app.world.resource(Haul).jobs[0];

test("a trailer is a machine of its own, with its own bay", () => {
    const { world } = app;
    setTool(world, "field");
    for (const [x, z] of [[-35, -30], [35, -30], [35, 30], [-35, 30]] as const) addCorner(world, x, z);
    field = finishField(world)!.id;
    setCrop(world, field, "wheat");
    world.step(1 / 60);
    barn = placeBarnNear(world, [0, 0], 70);
    combine = buyVehicle(world, barn, CombineHarvester) as CombineHarvester;
    expect(haulProblem(world, "wheat")).toContain("Buy a truck, or a grain trailer");
    tractor = buyVehicle(world, barn, UtilityTractor) as Tractor;
    trailer = buyVehicle(world, barn, GrainTrailer) as GrainTrailer;
    expect(barn.bays.indexOf(trailer)).toBe(2);
    expect(barn.contains(...trailer.position)).toBe(true);
    expect(tractor.implement).toBeNull();
    expect(haulProblem(world, "wheat")).toContain("silo");
});

test("the combine stops with a full tank and the tractor brings the trailer under its auger", async () => {
    const { world } = app;
    silo = placeSilo(barn.position);
    expect(haulProblem(world, "wheat")).toBeNull();
    // Nearly full from before, so it fills up part way through this field.
    combine.grain = combine.grainTankCapacity - 1500;
    expect(startHarvest(world, field)).toBe(true);
    // The tractor backs up to the trailer first.
    until(() => job()?.stage === "hitching");
    expect(trailer.task).toBe("Hauling grain");
    until(() => job()?.stage === "collecting");
    expect(tractor.implement).toBe(trailer);
    expect(harvestStatus(world, field).state).toBe("waiting");
    expect(combine.working).toBe(true);
    expect(waitingText(world, combine)).toContain("on its way");
    const at = [...combine.position];
    until(() => job()?.stage === "loading" && trailer.bed.load > 6500);
    expect(combine.position).toEqual(at as never);
    // Side by side, with the bed under the spout.
    const [sx, sz] = combine.toWorld(combine.spout[0], combine.spout[2]);
    const [bx, bz] = trailer.toWorld(0, 0);
    expect(Math.hypot(sx - bx, sz - bz)).toBeLessThan(0.6);
    await frame("loading", [bx, bz], 24, combine.heading + 0.9);
});

test("the tractor reverses to the silo and tips the load into it, and the combine carries on", async () => {
    const { world } = app;
    const { bed } = trailer;
    until(() => job()?.stage === "delivering");
    const load = bed.load;
    expect(load).toBeGreaterThan(7000);
    until(() => tractor.travelled > 45);
    // The path overlay draws the way ahead over the ground.
    const plain = (await frame("towing", tractor.toWorld(0, -4), 60, tractor.heading + 1.9)).rgba.slice();
    world.resource(PathDebug).enabled = true;
    const paths = (await frame("paths", tractor.toWorld(0, -4), 60, tractor.heading + 1.9)).rgba;
    world.resource(PathDebug).enabled = false;
    let changed = 0;
    for (let i = 0; i < plain.length; i += 4) if (Math.abs(plain[i]! - paths[i]!) + Math.abs(plain[i + 2]! - paths[i + 2]!) > 90) changed++;
    expect(changed).toBeGreaterThan(300);
    await frame("towing", tractor.toWorld(0, -4), 26, tractor.heading + 1.9);
    until(() => job()?.stage === "tipping" && bed.load < load * 0.6);
    expect(harvestStatus(world, field).state).not.toBe("waiting");
    expect(bed.tip).toBeGreaterThan(0.6);
    // The grain lands on the grate.
    const [, back] = silo.toLocal(...trailer.toWorld(0, -trailer.length / 2));
    expect(back).toBeCloseTo(silo.grateZ + 0.7, 1);
    const image = await frame("tipping", silo.toWorld(0, silo.grateZ), 15, silo.heading + 1.7);
    expect(new Set(image.rgba).size).toBeGreaterThan(50);
    until(() => job()?.stage !== "tipping" && job()?.stage !== "lowering");
    expect(bed.load).toBe(0);
    expect(silo.grain + silo.heap).toBeCloseTo(load, 0);
});

test("all the wheat ends in the silo, and everything is parked again", () => {
    const { world } = app;
    const started = combine.grainTankCapacity - 1500;
    until(() => harvestStatus(world, field).state === "done" && !job(), 3000);
    until(() => silo.heap === 0);
    console.info("waypoints seen:", [...reasons].join(" | "));
    expect(reasons).not.toContain("Waypoint");
    expect(reasons).not.toContain("Arrive");
    for (const why of ["Drive out of bay 1", "Stop under the unloading auger", "Reverse into place at the silo's grate", "Reverse into place at bay 2", "Reverse into place at bay 3"])
        expect(reasons).toContain(why);
    expect(combine.grain).toBeLessThanOrEqual(1);
    // 70 × 60 m of wheat at a liter a square meter, on top of what was in the tank.
    const harvested = silo.grain + trailer.bed.load - started;
    console.info("harvested", Math.round(harvested), "L");
    expect(harvested).toBeGreaterThan(3000);
    expect(harvested).toBeLessThan(4500);
    expect(tractor.implement).toBeNull();
    for (const vehicle of [combine, tractor, trailer]) {
        expect(vehicle.task).toBeNull();
        expect(barn.contains(...vehicle.position)).toBe(true);
    }
    expect(barn.contains(...trailer.toWorld(0, -trailer.length / 2))).toBe(true);
});

test("without a silo the grain waits in the trailer, and goes as soon as there is one; a truck does the job too", async () => {
    const { world } = app;
    deleteStructure(world, silo.id);
    expect(world.resource(Harvest).jobs.find((j) => j.field === field)!.done).toBe(true);
    setCrop(world, field, null);
    setCrop(world, field, "wheat");
    world.step(1 / 60);
    expect(startHarvest(world, field)).toBe(true);
    until(() => harvestStatus(world, field).state === "done" && !job(), 3000);
    const { bed } = trailer;
    expect(bed.load).toBeGreaterThan(3000);
    expect(combine.grain).toBeLessThanOrEqual(1);
    // The truck collects next time, since the trailer's bed is full.
    const truck = buyVehicle(world, barn, GrainTruck) as GrainTruck;
    bed.load = bed.capacity;
    setCrop(world, field, null);
    setCrop(world, field, "wheat");
    world.step(1 / 60);
    expect(startHarvest(world, field)).toBe(true);
    until(() => truck.bed.load > 3000, 3000);
    // Both go to the new silo, and take turns at its grate.
    const other = placeSilo(barn.position);
    let docked = 0;
    let shot = false;
    let seconds = 0;
    for (; seconds < 3000 && !(other.grain > bed.capacity + 3000 && !job()); seconds += 0.5) {
        advanceHarvest(world, 0.5);
        docked = Math.max(docked, world.resource(Haul).jobs.filter((j) => j.docked).length);
        if (!shot && truck.bed.tip > 0.7) {
            shot = true;
            await frame("truck", other.toWorld(0, other.grateZ + 2), 26, other.heading - 0.8);
        }
    }
    expect(shot).toBe(true);
    expect(docked).toBe(1);
    expect(bed.load + truck.bed.load).toBeLessThanOrEqual(1);
    expect(world.resource(Fields).list).toHaveLength(1);
});

