import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, type World } from "@dylanebert/shallot";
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
import { RtsCamera, snapPose } from "../src/rts-camera";
import { deleteStructure, type Structure, type VehicleBarn } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { startInSummer } from "../src/sim/dates";
import { placeBarnNear, placeNear, staff } from "../src/sim/places";
import { structureView } from "../src/view/structures";
import { drawn, restDrawing, takePicture } from "./picture";
import { rulesOf } from "../src/protocol/local";

// How the barns and the animals in them look.
// The rules are checked in src/animals. Run by path: `bun test ./tests/animals.node.ts`.
// SHALLOT_CAPTURE_DIR also writes PPM frames, of each barn with its animals as well.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 8 : 4));
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;
let barn: VehicleBarn;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    rules = rulesOf(app.world);
    restDrawing(app.world);
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    // Without weather as well.
    startInSummer(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    rules.resource(Money).balance = 2_000_000;
    barn = placeBarnNear(rules, [0, 0], 60);
    staff(rules, 4);
});
afterAll(() => app?.dispose());

/** Have the camera look at a place. */
function look([x, z]: readonly [number, number], away: number, yaw: number): void {
    Object.assign(app.world.resource(RtsCamera), { focusX: x, focusZ: z, distance: away, yaw });
    snapPose(app.world);
}

/** Draw a place, for the pictures alone: drawing is slow without a GPU. */
async function frame(name: string, at: readonly [number, number], away: number, yaw: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const { world } = app;
    look(at, away, yaw);
    const clock = rules.resource(Clock);
    clock.paused = true;
    for (let i = 0; i < 3; i++) world.step(0.05);
    clock.paused = false;
    await takePicture(world, { width: WIDTH * 2, height: HEIGHT * 2 }, `animals-${name}`);
}
const front = (name: string, { position, heading }: Structure, away: number) => frame(name, position, away, heading + 0.5);

test("each barn stands on the map with its animals in it", async () => {
    const { world } = app;
    for (const Barn of BARNS) {
        const { kind, type, animal } = new Barn();
        const placed = placeNear(rules, kind, [0, 0], barn) as InstanceType<typeof Barn>;
        world.step(1 / 60);
        expect(structureView(world, drawn(world, placed)).entities.length).toBeGreaterThan(0);
        fillBarn(placed);
        placed.herd = type.places;
        look(placed.position, 45, placed.heading + 0.5);
        world.step(1 / 60);
        // Those of the barn of the first check are near as well, or not.
        const shown = animalBarns(rules).filter((b) => b.animal === animal && distance(b.position, placed.position) <= 120).reduce((sum, b) => sum + Math.min(b.herd + b.penned, SPOTS[animal].length), 0);
        expect(shown).toBeGreaterThanOrEqual(SPOTS[animal].length);
        expect(world.resource(AnimalView).shown.get(animal)).toBe(shown);
        await front(`${kind}-full`, placed, 34);
        await frame(`${kind}-behind`, placed.position, 34, placed.heading + 2.6);
        // Those beside the barn, or in a pen, from close by.
        await frame(`${kind}-close`, placed.toWorld(animal === "pigs" ? 4 : placed.width / 2 + 1, animal === "pigs" ? 3 : -2), 14, placed.heading + 0.6);
        deleteStructure(rules, placed.id);
    }
    look([0, 0], 5000, 0);
    world.step(1 / 60);
    expect([...world.resource(AnimalView).shown.values()]).toEqual([0, 0, 0]);
});
