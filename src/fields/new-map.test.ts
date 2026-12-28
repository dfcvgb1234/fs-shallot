import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { Clock } from "../economy/clock";
import { Intake } from "../planning/intake";
import { SimPlugin } from "../sim";
import { addStructure, buyVehicle, type Parking } from "../structures";
import { DEFAULT_SETTINGS, regenerate } from "../terrain";
import { FourFurrowPlough, RowCropTractor } from "../vehicles";
import { withoutWeather } from "../weather";
import { startTilling, tillProblem, tillStatus } from "./tillage";
import { createField } from ".";

test("work ordered on a new map before the first tick is done, also after a pause", async () => {
    for (const paused of [false, true]) {
        const app = await createApp({ defaults: false, plugins: [SimPlugin] });
        try {
            const { world } = app;
            withoutWeather(world);
            world.resource(Intake).sandbox = true;
            world.resource(Clock).paused = paused;
            regenerate(world, { ...DEFAULT_SETTINGS, seed: 1234, mountainCoverage: 0, lakeCoverage: 0, riverWidth: 0 });
            world.step(1 / 60);
            const field = createField(world, [[0, 40], [80, 40], [80, 100], [0, 100]]);
            field.soil = "stubble";
            for (const [i, Model] of [RowCropTractor, FourFurrowPlough].entries()) buyVehicle(world, addStructure(world, "parking-large", [i * 10, 0], 0) as Parking, Model);
            expect(tillProblem(world, field.id, "plough")).toBeNull();
            expect(startTilling(world, field.id, "plough")).toBe(true);
            world.resource(Clock).paused = false;
            for (let i = 0; i < 30; i++) world.step(1 / 60);
            expect(tillStatus(world, field.id).state).not.toBe("none");
        } finally {
            app.dispose();
        }
    }
}, 20_000);
