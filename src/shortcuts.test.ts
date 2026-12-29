import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { pointerWheel, pressKey, releaseKey } from "@dylanebert/shallot/input";
import { applyControls, CONTROLS, currentControls } from "./controls";
import { readChoices } from "./preferences";
import { applyInput, RtsCamera } from "./rts-camera";
import { ACTION_LIST, ACTIONS, changedKeys, giveKey, isFixed, keyName, keyOf, pressed, resetKeys, Shortcuts, takeKey, withKeys } from "./shortcuts";

async function withWorld(check: (world: World) => unknown) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        await check(app.world);
    } finally {
        app.dispose();
    }
}

const keysOf = (world: World) => world.resource(Shortcuts).keys;
const noTwice = (world: World) => {
    const all = Object.values(keysOf(world)).flat();
    expect(new Set(all).size).toBe(all.length);
};

test("a key does one thing: given to another, the first goes without and says so", () =>
    withWorld((world) => {
        noTwice(world);
        expect(ACTION_LIST.flatMap((action) => ACTIONS[action].keys as readonly string[]).filter(isFixed)).toEqual([]);

        pressKey(world, "KeyV");
        expect([pressed(world, "shop"), pressed(world, "field")]).toEqual([true, false]);
        expect(giveKey(world, "field", 0, "KeyV")).toBe(true);
        expect([pressed(world, "shop"), pressed(world, "field")]).toEqual([false, true]);
        releaseKey(world, "KeyV");
        expect([keysOf(world).shop, keysOf(world).field]).toEqual([[], ["KeyV"]]);
        expect(world.resource(Shortcuts).lost.get("shop")).toEqual({ code: "KeyV", to: "field" });
        expect([withKeys(world, "Close ({shop} or Esc)"), withKeys(world, "Shop ({shop})"), withKeys(world, "Draw ({field})")]).toEqual(["Close (Esc)", "Shop", "Draw (V)"]);

        // A key of its own settles that.
        giveKey(world, "shop", 1, "KeyM");
        expect([keysOf(world).shop, world.resource(Shortcuts).lost.size]).toEqual([["KeyM"], 0]);
        // Its own other key moves over, and doesn't stand there twice.
        giveKey(world, "forward", 0, "ArrowUp");
        expect(keysOf(world).forward).toEqual(["ArrowUp"]);
        takeKey(world, "forward", 0);
        expect(keyOf(world, "forward")).toBe("");
        noTwice(world);

        for (const code of ["Escape", "Enter", "Backspace", "ShiftLeft", "F2", ""]) expect(giveKey(world, "shop", 0, code)).toBe(false);
        resetKeys(world);
        expect(changedKeys(world)).toEqual({});
    }));

test("the controls come back as they were stored, and never with a key for two things", () =>
    withWorld((world) => {
        const usual = structuredClone(keysOf(world));
        giveKey(world, "field", 0, "KeyV");
        giveKey(world, "forward", 1, "KeyI");
        applyControls(world, { moveSpeed: 2, edges: false, zoomInverted: true });
        const chosen = structuredClone(currentControls(world));
        expect(chosen.keys).toEqual({ field: ["KeyV"], forward: ["KeyW", "KeyI"], shop: [] });
        resetKeys(world);
        applyControls(world, { moveSpeed: 1, edges: true, zoomInverted: false });
        expect(keysOf(world)).toEqual(usual);
        applyControls(world, readChoices(CONTROLS, JSON.stringify(chosen)));
        expect(currentControls(world)).toEqual(chosen);

        // One stored key that something else has by now, and nonsense.
        applyControls(world, readChoices(CONTROLS, '{"keys":{"field":["KeyG","KeyG",3,"Escape"],"roof":["KeyZ"],"turn":"KeyZ"},"moveSpeed":90,"edges":1}'));
        expect(keysOf(world)).toEqual({ ...usual, field: ["KeyG"], roads: [] });
        expect(currentControls(world)).toMatchObject({ moveSpeed: 2, edges: false });
        noTwice(world);
    }));

test("keys go by the player's own keyboard where the browser tells", () =>
    withWorld((world) => {
        expect(["KeyA", "Digit4", "Numpad7", "BracketLeft", "Space"].map((code) => keyName(world, code))).toEqual(["A", "4", "Num 7", "[", "Space"]);
        world.resource(Shortcuts).layout = new Map([["BracketLeft", "å"], ["KeyA", "q"], ["Space", " "]]);
        expect(["KeyA", "BracketLeft", "Space"].map((code) => keyName(world, code))).toEqual(["Q", "Å", "Space"]);
    }));

test("the view moves by the player's own keys, as fast and in the direction they want", () =>
    withWorld((world) => {
        const view = world.resource(RtsCamera);
        const moved = (key: string) => {
            view.focusX = view.focusZ = 0;
            pressKey(world, key);
            applyInput(world, view, 0.1);
            releaseKey(world, key);
            return Math.hypot(view.focusX, view.focusZ);
        };
        const usual = moved("KeyW");
        giveKey(world, "forward", 0, "KeyI");
        expect(usual).toBeGreaterThan(1);
        expect([moved("KeyW"), moved("KeyI")]).toEqual([0, usual]);
        applyControls(world, { moveSpeed: 2 });
        expect(moved("KeyI")).toBeCloseTo(usual * 2);

        const zoomed = () => {
            view.distance = 200;
            pointerWheel(world, 100);
            applyInput(world, view, 0);
            return Math.log(view.distance / 200);
        };
        const out = zoomed();
        expect(out).toBeGreaterThan(0);
        // The wheel adds up until the frame ends, which none does here.
        applyControls(world, { zoomInverted: true });
        expect(zoomed()).toBeLessThan(0);
    }));
