import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { animalBarns, fillBarn } from "../src/animals";
import { BARNS } from "../src/animals/buildings";
import { SPOTS } from "../src/animals/spots";
import { AnimalView } from "../src/animals/view";
import { Clock } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { GamePlugin } from "../src/game";
import { distance } from "../src/hitching";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, deleteStructure, type Structure, type VehicleBarn } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { FeedMixer, LivestockHauler, MilkTanker, StrawBlower, TandemWaterTanker, TrailedManureSpreader, type Vehicle } from "../src/vehicles";
import { startInSummer } from "./dates";
import { placeBarnNear, placeNear, placeSpaceNear, staff } from "./structures-helpers";
import { vehicleView } from "../src/view/vehicles";
import { structureView } from "../src/view/structures";
import { restDrawing, takePicture } from "./picture";

// How the barns, the animals in them and the machines for them look.
// The rules are checked in src/animals. Run by path: `bun test ./tests/animals.node.ts`.
// SHALLOT_CAPTURE_DIR also writes PPM frames, of each barn with its animals and each machine as well.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 8 : 4));
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let barn: VehicleBarn;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    restDrawing(app.world);
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    // Without weather as well.
    startInSummer(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    world.resource(Money).balance = 2_000_000;
    barn = placeBarnNear(world, [0, 0], 60);
    staff(world, 4);
});
afterAll(() => app?.dispose());

/** Have the camera look at a place. */
function look([x, z]: readonly [number, number], away: number, yaw: number): void {
    Object.assign(app.world.resource(RtsCamera), { focusX: x, shownX: x, focusZ: z, shownZ: z, distance: away, shownDistance: away, yaw, shownYaw: yaw });
}

/** Draw a place, for the pictures alone: drawing is slow without a GPU. */
async function frame(name: string, at: readonly [number, number], away: number, yaw: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const { world } = app;
    look(at, away, yaw);
    const clock = world.resource(Clock);
    clock.paused = true;
    for (let i = 0; i < 3; i++) world.step(0.05);
    clock.paused = false;
    await takePicture(world, { width: WIDTH * 2, height: HEIGHT * 2 }, `animals-${name}`);
}
const front = (name: string, { position, heading }: Structure, away: number) => frame(name, position, away, heading + 0.5);
const close = (name: string, { position, heading }: Vehicle, away = 20, turn = 2.4) => frame(name, position, away, heading + turn);

test("each barn stands on the map with its animals in it, and each machine is drawn from its model", async () => {
    const { world } = app;
    for (const Barn of BARNS) {
        const { kind, type, animal } = new Barn();
        const placed = placeNear(world, kind, [0, 0], barn) as InstanceType<typeof Barn>;
        expect(structureView(world, placed).entities.length).toBeGreaterThan(0);
        fillBarn(placed);
        placed.herd = type.places;
        look(placed.position, 45, placed.heading + 0.5);
        world.step(1 / 60);
        // Those of the barn of the first check are near as well, or not.
        const shown = animalBarns(world).filter((b) => b.animal === animal && distance(b.position, placed.position) <= 120).reduce((sum, b) => sum + Math.min(b.herd + b.penned, SPOTS[animal].length), 0);
        expect(shown).toBeGreaterThanOrEqual(SPOTS[animal].length);
        expect(world.resource(AnimalView).shown.get(animal)).toBe(shown);
        await front(`${kind}-full`, placed, 34);
        await frame(`${kind}-behind`, placed.position, 34, placed.heading + 2.6);
        // Those beside the barn, or in a pen, from close by.
        await frame(`${kind}-close`, placed.toWorld(animal === "pigs" ? 4 : placed.width / 2 + 1, animal === "pigs" ? 3 : -2), 14, placed.heading + 0.6);
        deleteStructure(world, placed.id);
    }
    look([0, 0], 5000, 0);
    world.step(1 / 60);
    expect([...world.resource(AnimalView).shown.values()]).toEqual([0, 0, 0]);
    for (const Model of [FeedMixer, StrawBlower, MilkTanker, LivestockHauler, TrailedManureSpreader, TandemWaterTanker]) {
        const tool = buyVehicle(world, placeSpaceNear(world, [0, 0]), Model)!;
        world.step(1 / 60);
        expect(vehicleView(world, tool).rig).not.toBeNull();
        await close(`machine-${tool.model.toLowerCase().replaceAll(" ", "-")}`, tool);
    }
});
