import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, type World } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { bareMap, STRESS_LAND } from "../src/bench/farms";
import { GamePlugin } from "../src/game";
import { RtsCamera, snapPose } from "../src/rts-camera";
import { startInSummer } from "../src/sim/dates";
import { DEFAULT_SETTINGS, regenerate } from "../src/terrain";
import { addVehicle, SHOP } from "../src/vehicles";
import { vehicleView } from "../src/view/vehicles";
import { drawn, restDrawing, takePicture } from "./picture";
import { rulesOf } from "../src/protocol/local";

// Every machine there is to buy, in rows on open ground. What they do is checked without graphics, in the tests beside
// this one. Run by path: `bun test ./tests/machines.node.ts`. SHALLOT_CAPTURE_DIR also writes a PPM frame.
setDefaultTimeout(TIMEOUT.node * 3);
const ROW = 10;
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    rules = rulesOf(app.world);
    const { world } = app;
    restDrawing(world);
    resizeViewport(world, 0, 960, 540, 1);
    bareMap(rules);
    startInSummer(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...STRESS_LAND });
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

test("each machine in the shop is drawn from its model", async () => {
    const { world } = app;
    const machines = SHOP.map((Model, i) => addVehicle(rules, new Model().place([((i % ROW) - ROW / 2) * 12, Math.floor(i / ROW) * 22])));
    Object.assign(world.resource(RtsCamera), { focusX: 0, focusZ: 40, distance: 110 });
    snapPose(world);
    world.step(1 / 60);
    // Its model, not boxes.
    expect(machines.filter((machine) => !vehicleView(world, drawn(world, machine)).rig).map((machine) => machine.model)).toEqual([]);
    if (process.env.SHALLOT_CAPTURE_DIR) await takePicture(world, { width: 960, height: 540 }, "machines");
});
