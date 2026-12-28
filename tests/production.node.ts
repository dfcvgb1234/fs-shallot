import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock } from "../src/economy/clock";
import { GamePlugin } from "../src/game";
import { PRODUCTION_KINDS } from "../src/production";
import { RtsCamera } from "../src/rts-camera";
import { deleteStructure, type Structure, type StructureKind, type VehicleBarn } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { startInSummer } from "../src/sim/dates";
import { placeBarnNear, placeNear } from "../src/sim/places";
import { structureView } from "../src/view/structures";
import { restDrawing, takePicture } from "./picture";

// How the buildings of the productions and the stores look. Their rules are checked in src/production, src/fields/supplies.test.ts
// and src/fields/irrigation.test.ts. Run by path: `bun test ./tests/production.node.ts`.
// SHALLOT_CAPTURE_DIR also writes PPM frames, of each production as well.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 6 : 3));
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
const STORES: StructureKind[] = ["seed-silo", "fertilizer-silo", "liquid-tank", "water-tank", "sprinkler"];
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
    barn = placeBarnNear(world, [0, 0], 60);
});
afterAll(() => app?.dispose());

/** Draw a building from in front and to its side, for the pictures alone. */
async function frame(name: string, { position: [x, z], heading }: Structure, distance: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const { world } = app;
    const camera = world.resource(RtsCamera);
    const yaw = heading + 0.6;
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    const clock = world.resource(Clock);
    clock.paused = true;
    for (let i = 0; i < 3; i++) world.step(0.05);
    clock.paused = false;
    await takePicture(world, { width: WIDTH * 2, height: HEIGHT * 2 }, `production-${name}`);
}

test("each production, store and sprinkler is drawn from its model", async () => {
    const { world } = app;
    for (const kind of [...PRODUCTION_KINDS, ...STORES]) {
        const building = placeNear(world, kind, [0, 0], barn);
        world.step(1 / 60);
        expect(structureView(world, building).entities.length).toBeGreaterThan(0);
        await frame(kind, building, 42);
        deleteStructure(world, building.id);
    }
});
