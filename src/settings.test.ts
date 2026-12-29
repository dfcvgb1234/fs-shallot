import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Devices, InputPlugin, pressKey, releaseKey } from "@dylanebert/shallot/input";
import { setTool } from "./build";
import { DepthOfField } from "./depth-of-field";
import { Dock, DockPlugin, togglePanel, togglePlan } from "./dock";
import { Clock } from "./economy/clock";
import { FrameStats } from "./frame-stats";
import { Planning } from "./planning";
import { connect } from "./protocol";
import { applyGraphics, closeSettings, createMap, createProblem, currentGraphics, draftMap, openSettings, QUALITIES, qualityOf, readGraphics, Settings, SettingsPlugin } from "./settings";
import { Shop } from "./shop";
import { inProcess } from "./sim/serve";
import { Terrain } from "./terrain";
import { Vegetation } from "./vegetation";
import { Selection } from "./selection";

/** The menu's and the dock's own systems, without the rest of the game around them. */
async function withWorld(check: (world: World, frame: (key?: string) => void) => unknown) {
    const app = await createApp({ defaults: false, plugins: [InputPlugin] });
    try {
        const { world } = app;
        connect(world, inProcess(world));
        const systems = [...DockPlugin.systems!, ...SettingsPlugin.systems!];
        await check(world, (key) => {
            const { keys } = world.resource(Devices);
            if (key) pressKey(world, key);
            for (const system of systems) system.update!(world);
            if (key) releaseKey(world, key);
            (keys.pressed as Set<string>).clear();
        });
    } finally {
        app.dispose();
    }
}

test("Esc is for what is in hand first, then the open panel, and opens the menu when nothing is left", () =>
    withWorld((world, frame) => {
        const settings = world.resource(Settings);
        const selection = world.resource(Selection);
        const shop = world.resource(Shop);
        frame();
        for (const [take, drop] of [
            [() => (selection.target = { kind: "vehicle", id: 3 }), () => (selection.target = null)],
            [() => (shop.open = true), () => (shop.open = false)],
        ] as const) {
            take();
            frame();
            // Its own system puts it away on the same key, here before the menu looks.
            drop();
            frame("Escape");
            expect(settings.open).toBe(false);
        }
        togglePanel(world, "fields");
        frame();
        frame("Escape");
        expect([world.resource(Dock).panel, settings.open]).toEqual([null, false]);
        frame("Escape");
        expect(settings.open).toBe(true);
    }));

test("the plan opens with the tools or without, and closes on Esc", () =>
    withWorld((world, frame) => {
        const dock = world.resource(Dock);
        const planning = world.resource(Planning);
        togglePanel(world, "build");
        frame();
        expect([dock.panel, planning.active]).toEqual(["build", true]);
        frame("Escape");
        frame();
        expect([dock.panel, planning.active, world.resource(Settings).open]).toEqual([null, false, false]);
        togglePlan(world);
        frame();
        expect([dock.panel, planning.active]).toEqual([null, true]);
        // Any tool brings the tools out; another panel puts them and the tool away, and keeps the plan.
        setTool(world, "gate");
        frame();
        expect(dock.panel).toBe("build");
        togglePanel(world, "machines");
        frame();
        expect([dock.panel, planning.active]).toEqual(["machines", true]);
        togglePlan(world);
        frame();
        expect([dock.panel, planning.active]).toEqual(["machines", false]);
    }));

test("the menu stops time and the game's keys, and closing it leaves the game as it was", () =>
    withWorld((world) => {
        const clock = world.resource(Clock);
        for (const paused of [false, true]) {
            clock.paused = paused;
            openSettings(world);
            expect([clock.paused, world.resource(Devices).enabled]).toEqual([true, false]);
            openSettings(world);
            closeSettings(world);
            expect([clock.paused, world.resource(Devices).enabled]).toEqual([paused, true]);
        }
    }));

test("a drafted map is nothing until it is asked for twice, and never while planning", () =>
    withWorld(async (world) => {
        const terrain = world.resource(Terrain);
        const plants = world.resource(Vegetation).settings;
        const before = { ...terrain.settings };
        const { trees } = plants;
        openSettings(world);
        draftMap(world, { seed: 0xabc, size: 2048, flatness: 0.1, trees: 0.9 });
        closeSettings(world);
        expect([terrain.settings, plants.trees, terrain.pendingAt]).toEqual([before, trees, -1]);
        // Opened again, it starts from the map there is.
        openSettings(world);
        expect(world.resource(Settings).draft.seed).toBe(before.seed);
        draftMap(world, { seed: 0xabc, size: 2048, flatness: 0.1, trees: 0.9 });

        world.resource(Planning).active = true;
        expect(createProblem(world)).toContain("plan");
        expect([createMap(world), createMap(world)]).toEqual([false, false]);
        world.resource(Planning).active = false;

        expect(createMap(world)).toBe(false);
        expect(terrain.settings).toEqual(before);
        expect(createMap(world)).toBe(true);
        expect(terrain.settings).toEqual({ ...before, seed: 0xabc, size: 2048, flatness: 0.1 });
        expect(plants.trees).toBe(0.9);
        expect(terrain.pendingAt).toBeGreaterThanOrEqual(0);
        expect(world.resource(Settings).open).toBe(false);
        // What comes once the order for it is answered.
        await Bun.sleep(0);
    }));

test("graphics choices come back as they were stored, and nonsense is left out", () =>
    withWorld((world) => {
        const chosen = { depthOfField: false, blur: 0.25, grass: 0, resolution: 0.75, shadows: "soft" as const, cropDistance: 200, interfaceSize: 1.25, fps: true };
        applyGraphics(world, readGraphics(JSON.stringify(chosen)));
        expect(currentGraphics(world)).toEqual(chosen);
        expect([world.resource(DepthOfField).enabled, world.resource(FrameStats).shown]).toEqual([false, true]);
        for (const text of [null, "", "{", "null", "3", "[]"]) expect(readGraphics(text)).toEqual({});
        expect(readGraphics('{"depthOfField":"no","blur":7,"grass":0.5,"fps":null,"resolution":0.1,"shadows":"huge","cropDistance":9000,"interfaceSize":1.03,"other":1}')).toEqual({ grass: 0.5 });
    }));

test("a quality sets its choices together, and changing one of them makes it the player's own", () =>
    withWorld((world) => {
        // As the game has always looked.
        expect(qualityOf(currentGraphics(world))).toBe("high");
        applyGraphics(world, { blur: 0.1, interfaceSize: 1.5 });
        expect(qualityOf(currentGraphics(world))).toBe("high");
        for (const quality of ["low", "medium", "high"] as const) {
            applyGraphics(world, QUALITIES[quality]);
            expect(currentGraphics(world)).toMatchObject(QUALITIES[quality]);
            expect(qualityOf(currentGraphics(world))).toBe(quality);
        }
        applyGraphics(world, { grass: 0.4 });
        expect(qualityOf(currentGraphics(world))).toBe(null);
    }));
