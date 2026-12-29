import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Devices, InputPlugin } from "@dylanebert/shallot/input";
import { Clock } from "./economy/clock";
import { LandView } from "./countryside/land-view";
import { chooseLand, MainMenu, MainMenuPlugin, openMainMenu, startGame } from "./main-menu";
import { RtsCamera, START_DISTANCE } from "./rts-camera";
import { Scenery } from "./seasons";
import { closeSettings, draftMap, openSettings, Settings } from "./settings";
import { Terrain } from "./terrain";
import { connect } from "./protocol";
import { inProcess } from "./sim/serve";

/** The main menu open, without the rest of the game around it. */
async function atMenu(check: (world: World, frame: () => void) => unknown) {
    const app = await createApp({ defaults: false, plugins: [InputPlugin] });
    try {
        connect(app.world, inProcess(app.world));
        openMainMenu(app.world);
        await check(app.world, () => MainMenuPlugin.systems!.forEach((system) => system.update!(app.world)));
    } finally {
        app.dispose();
    }
}

/** Whether time stands still, and whether the game hears keys. */
const rest = (world: World) => [world.resource(Clock).paused, world.resource(Devices).enabled];

test("behind the main menu no time passes and no key is heard, also after its settings close", () =>
    atMenu(async (world, frame) => {
        frame();
        expect(rest(world)).toEqual([true, false]);
        openSettings(world);
        closeSettings(world);
        frame();
        expect(rest(world)).toEqual([true, false]);
        expect(world.resource(MainMenu).open).toBe(true);
    }));

test("a game on the land behind the menu starts at once, on its own date and from the usual view", () =>
    atMenu(async (world, frame) => {
        const camera = world.resource(RtsCamera);
        expect(world.resource(LandView).hidden).toBe(true);
        expect(camera.pitch).not.toBeNull();
        chooseLand(world);
        expect([world.resource(Settings).open, world.resource(Settings).page]).toEqual([true, "map"]);
        await startGame(world);
        frame();
        expect(world.resource(Terrain).pendingAt).toBe(-1);
        expect([world.resource(MainMenu).open, world.resource(Settings).open]).toEqual([false, false]);
        expect(rest(world)).toEqual([false, true]);
        expect(world.resource(LandView).hidden).toBe(false);
        expect(world.resource(Settings).page).toBe("graphics");
        expect([world.resource(Scenery).month, world.resource(Clock).elapsed]).toEqual([null, 0]);
        expect([camera.pitch, camera.distance]).toEqual([null, START_DISTANCE]);
    }));

test("a game on other land waits until that is made", () =>
    atMenu(async (world, frame) => {
        const terrain = world.resource(Terrain);
        chooseLand(world);
        draftMap(world, { size: 2048 });
        await startGame(world);
        frame();
        expect(terrain.settings.size).toBe(2048);
        expect([world.resource(MainMenu).open, world.resource(MainMenu).starting]).toEqual([true, true]);
        // Being made, by a worker.
        terrain.pendingAt = -1;
        terrain.inFlight = 1;
        frame();
        expect(world.resource(MainMenu).open).toBe(true);
        terrain.inFlight = 0;
        frame();
        expect([world.resource(MainMenu).open, world.resource(MainMenu).starting]).toEqual([false, false]);
    }));
