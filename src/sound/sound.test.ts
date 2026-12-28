import { expect, test } from "bun:test";
import { AudioPlugin, createApp, registerClip, Sound, Transform, type World } from "@dylanebert/shallot";
import { Clock } from "../economy/clock";
import { RtsCamera } from "../rts-camera";
import { CombineHarvester, GrainTruck, UtilityTractor, Vehicles } from "../vehicles";
import { Engines, engineVolume, updateEngines } from "./engines";
import { nextSong, SONGS } from "./soundtrack";

test("any other song follows the one that ended", () => {
    for (const last of [null, ...SONGS]) {
        const picked = new Set(Array.from({ length: 12 }, (_, i) => nextSong(last, i / 12)));
        expect([...picked].sort()).toEqual(SONGS.filter((song) => song !== last).sort());
    }
});

/** The sounds there are: which clip, whether it loops, and how loud. */
const heard = (world: World) => {
    const { clip, loop, volume } = world.storage(Sound);
    return [...world.query([Sound])].map((sound) => ({ clip: clip.get(sound), loop: loop.get(sound), volume: volume.get(sound) }));
};

test("tractors and combines are heard, each with its own loop, exactly while they drive", async () => {
    const app = await createApp({ defaults: false, plugins: [AudioPlugin] });
    try {
        const { world } = app;
        const camera = world.create();
        world.add(camera, Transform, { translation: [0, 30, 0] });
        world.resource(RtsCamera).camera = camera;
        const { clips } = world.resource(Engines);
        const [tractorClip, combineClip] = [0, 1].map(() => registerClip(world, new Float32Array(8)));
        clips.set("sounds/tractor.mp3", tractorClip!);
        clips.set("sounds/combine.mp3", combineClip!);
        const list = world.resource(Vehicles).list;
        const [tractor, combine, truck] = [new UtilityTractor(), new CombineHarvester(), new GrainTruck()].map((v) => v.place([0, 40]));
        list.push(tractor!, combine!, truck!);
        const frame = (delta = 0.1) => {
            Object.assign(world.resource(Clock), { delta, running: delta > 0 });
            for (const vehicle of list) if (delta > 0) vehicle.advance(delta);
            updateEngines(world);
            return heard(world);
        };

        expect(frame()).toEqual([]);
        for (const vehicle of list) vehicle.drive([{ x: 0, z: 200 }]);
        expect(frame().map(({ clip, loop }) => [clip, loop])).toEqual([[tractorClip, 1], [combineClip, 1]]);
        // Farther off it is quieter, on the same sound.
        const near = frame()[0]!.volume;
        for (let i = 0; i < 10; i++) frame();
        const sounds = heard(world);
        expect(sounds).toHaveLength(2);
        expect(sounds[0]!.volume).toBeLessThan(near);

        // Paused, held up, and at the end of the way.
        expect(frame(0)).toEqual([]);
        expect(frame()).toHaveLength(2);
        tractor!.holding = true;
        for (let i = 0; i < 50; i++) frame();
        expect(frame().map(({ clip }) => clip)).toEqual([combineClip!]);
        for (let i = 0; i < 400; i++) frame();
        expect(combine!.moving).toBe(false);
        expect(frame()).toEqual([]);

        // Sold on the way.
        tractor!.holding = false;
        expect(frame()).toHaveLength(1);
        world.resource(Vehicles).list = [];
        updateEngines(world);
        expect(heard(world)).toEqual([]);
    } finally {
        app.dispose();
    }
});

test("an engine is heard from the height a game starts at, and hardly from over the whole map", () => {
    expect(engineVolume(20)).toBeGreaterThan(0.8);
    expect(engineVolume(260)).toBeGreaterThan(0.4);
    expect(engineVolume(3700)).toBeLessThan(0.06);
});
