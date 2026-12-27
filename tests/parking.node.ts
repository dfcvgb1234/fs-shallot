import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type Plugin, resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock, MONTH } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { createField, type Field } from "../src/fields";
import type { Point2 } from "../src/fields/geometry";
import { cancelSowing, sowProblem, sowStatus, startSowing } from "../src/fields/sowing";
import { GamePlugin } from "../src/game";
import { findRig } from "../src/hitching";
import { misplaced } from "../src/relocate";
import { RtsCamera } from "../src/rts-camera";
import {
    buyVehicle,
    cancelPlacing,
    FILTER_TREE,
    moveGhost,
    orderProblem,
    orderVehicle,
    type Parking,
    pickBay,
    placeStructure,
    setFilter,
    startPlacing,
    type StructureKind,
    Structures,
    withNode,
} from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { CombineHarvester, GrainTrailer, Implement, SmallSeedDrill, type Vehicle, Vehicles, UtilityTractor } from "../src/vehicles";
import { setMonth, startInSummer } from "./dates";
import { placeSupplies } from "./structures-helpers";

// Parking spaces, their filters, and tractors that pick up implements, in the full game.
// Run by path: `bun test ./tests/parking.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 3);
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let spaces: Parking[];
let fields: Field[];

beforeAll(async () => {
    // Drawing is slow without a GPU, and only the pictures need it.
    const capture: Plugin = {
        name: "CaptureParking",
        dependencies: [GamePlugin],
        initialize(world) {
            attachTexture(world, world.resource(RtsCamera).camera, { width: WIDTH, height: HEIGHT });
        },
    };
    app = await openGpuApp({ plugins: [process.env.SHALLOT_CAPTURE_DIR ? capture : GamePlugin] });
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    startInSummer(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
    app.world.resource(Money).balance = 5_000_000;
});
afterAll(() => app?.dispose());

/** Let game time pass, five seconds of it a frame, until something is so. */
function until(done: () => boolean, limit = 3000): void {
    const clock = app.world.resource(Clock);
    for (let seconds = 0; !done(); seconds += 5) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        clock.skip = 5;
        app.world.step(1 / 60);
    }
}

async function frame(name: string, [x, z]: Point2, distance: number, yaw: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const camera = app.world.resource(RtsCamera);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    for (let i = 0; i < 8; i++) app.world.step(0.05);
    const image = await captureTexture(app.world, camera.camera);
    const rgb = new Uint8Array(image.width * image.height * 3);
    for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
}

const node = (label: string) => FILTER_TREE.flatMap((group) => [group, ...group.children]).find((n) => n.label === label)!;
const only = (label: string) => withNode(new Set(), node(label), true);
/** What is in each space, by model. */
const parked = () => spaces.map((s) => s.bays[0]?.model ?? null);
const spaceOf = (vehicle: Vehicle) => spaces.findIndex((s) => s.bays[0] === vehicle);
const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);
/** Whether a machine stands where it is kept, facing out. */
const inPlace = (vehicle: Vehicle) => {
    const { at } = spaces[spaceOf(vehicle)]!.bayPose(0);
    return Math.hypot(vehicle.position[0] - at[0], vehicle.position[1] - at[1]) < 0.2;
};

/** Build a space at a point, as a player would with the cursor there. */
function build(kind: StructureKind, at: Point2): Parking {
    const { world } = app;
    startPlacing(world, kind);
    moveGhost(world, at);
    expect(world.resource(Structures).problem).toBe("");
    return placeStructure(world) as Parking;
}

test("spaces join up in a row, open and covered, small and large, with their fronts in line", async () => {
    const { world } = app;
    // From the first one on, each is put down roughly beside the last.
    const kinds: StructureKind[] = ["parking-large", "carport-large", "parking-small", "parking-small", "carport-small", "carport-small"];
    let first: Parking | null = null;
    for (let r = 60; r < 200 && !first; r += 10)
        for (let a = 0; a < 16 && !first; a++) {
            const at: Point2 = [Math.sin(a * 0.39) * r, Math.cos(a * 0.39) * r];
            // Room for the whole row and for the machines in front of it.
            startPlacing(world, "vehicle-barn");
            const state = world.resource(Structures);
            const free = [-20, 0, 20, 40, 60].every((dx) => [0, 25].every((dz) => (moveGhost(world, [at[0] + dx, at[1] + dz]), !state.problem)));
            if (free) first = build(kinds[0]!, at);
        }
    spaces = [first!];
    for (const kind of kinds.slice(1)) {
        const last = spaces.at(-1)!;
        spaces.push(build(kind, last.toWorld(last.width / 2 + 3.5 + 0.8, 0.9)));
    }
    for (const [i, space] of spaces.entries()) {
        expect(space.heading).toBe(spaces[0]!.heading);
        if (i === 0) continue;
        const before = spaces[i - 1]!;
        const [x, z] = before.toLocal(...space.toWorld(-space.width / 2, space.depth / 2));
        expect(x).toBeCloseTo(before.width / 2, 3);
        expect(z).toBeCloseTo(before.depth / 2, 3);
    }
    // On top of another there is no room.
    startPlacing(world, "parking-large");
    moveGhost(world, spaces[1]!.position);
    expect(world.resource(Structures).problem).not.toBe("");
    cancelPlacing(world);
    await frame("parking-row", spaces[2]!.toWorld(0, 4), 60, spaces[2]!.heading + 0.5);
});

test("a machine is bought into a chosen bay, or into the one meant most for it", () => {
    const { world } = app;
    const at = (i: number) => ({ parking: spaces[i]!, bay: 0 });
    expect(orderProblem(world, CombineHarvester, at(2))).toBe("It is too big for that space");
    setFilter(world, at(2), only("Tractors"));
    setFilter(world, at(3), only("Implements"));
    expect(orderProblem(world, SmallSeedDrill, at(2))).toBe("That space is set to other machines");
    // The narrowest that lets it in, whatever the draw.
    for (const draw of [0, 0.5, 0.99]) expect(pickBay(world, new UtilityTractor(), () => draw)!.parking).toBe(spaces[2]!);
    expect(pickBay(world, new SmallSeedDrill(), () => 0.5)!.parking).toBe(spaces[3]!);
    // Among equals it is drawn: the two large ones for a combine.
    expect(new Set([0, 0.99].map((draw) => pickBay(world, new CombineHarvester(), () => draw)!.parking)).size).toBe(2);

    expect(orderVehicle(world, UtilityTractor)!.parking).toBe(spaces[2]!);
    expect(orderVehicle(world, SmallSeedDrill)!.parking).toBe(spaces[3]!);
    expect(orderVehicle(world, GrainTrailer, at(4))).toEqual(at(4));
    expect(orderVehicle(world, CombineHarvester, at(0))).toEqual(at(0));
    expect(orderProblem(world, GrainTrailer, at(4))).toBe("That space is taken");
    until(idle, 10);
    until(() => parked().filter(Boolean).length === 4, MONTH * 4);
    expect(parked()).toEqual([new CombineHarvester().model, null, new UtilityTractor().model, new SmallSeedDrill().model, new GrainTrailer().model, null]);
});

test("an order goes elsewhere when its space is given to something else", () => {
    const { world } = app;
    const ref = { parking: spaces[5]!, bay: 0 };
    orderVehicle(world, UtilityTractor, ref);
    setFilter(world, ref, only("Trailers"));
    // Only the large carport is still free.
    expect(spaces[5]!.orders[0]).toBeNull();
    expect(spaces[1]!.orders[0]!.Model).toBe(UtilityTractor);
    spaces[1]!.orders[0] = null;
    setFilter(world, ref, null);
});

test("one tractor sows two fields with one trip to the drill, and puts it back", async () => {
    const { world } = app;
    // Barley is sown in spring.
    setMonth(world, 2);
    fields = [0, 45].map((x) => createField(world, [[x - 20, -20], [x + 20, -20], [x + 20, 20], [x - 20, 20]]));
    world.step(1 / 60);
    // The seed silo keeps clear of the row of spaces and the ground in front of it.
    const seed = placeSupplies(world, "seed-silo", { "barley-seed": 1000 }, [22, 0], { contains: (x, z) => spaces.some((space) => space.contains(x, z, 22)) });
    expect(sowProblem(world, fields[0]!.id, "barley")).toBeNull();
    const [tractor, drill] = [spaces[2]!.bays[0] as UtilityTractor, spaces[3]!.bays[0] as SmallSeedDrill];
    expect(findRig(world, [0, 0], (v): v is Implement => v instanceof SmallSeedDrill)).toEqual({ tractor, implement: drill });
    const { balance } = world.resource(Money);
    expect(startSowing(world, fields[0]!.id, "barley")).toBe(true);
    expect(sowStatus(world, fields[0]!.id).state).toBe("fetching");
    expect(startSowing(world, fields[1]!.id, "barley")).toBe(true);
    // The second waits. Seed is only taken out of the silo by the drill, and costs nothing more.
    expect(sowStatus(world, fields[1]!.id).state).toBe("waiting");
    expect(fields[1]!.crop).toBeNull();
    cancelSowing(world, fields[1]!.id);
    expect(sowStatus(world, fields[1]!.id).state).toBe("none");
    expect([world.resource(Money).balance, seed.stockOf("barley-seed")]).toEqual([balance, 1000]);
    expect(startSowing(world, fields[1]!.id, "barley")).toBe(true);

    until(() => tractor.implement === drill, 400);
    await frame("hitching", tractor.position, 22, tractor.heading + 1.2);
    let hitched = 1;
    let on = true;
    until(() => {
        if (tractor.implement === drill && !on) hitched++;
        on = tractor.implement === drill;
        return sowStatus(world, fields[1]!.id).state === "sowing";
    });
    expect(hitched).toBe(1);
    expect(fields.map((f) => f.crop)).toEqual(["barley", "barley"]);
    until(idle);
    // 32 L for each field of 0.16 ha.
    expect((1000 - seed.stockOf("barley-seed") - drill.hold.amount) / 64).toBeCloseTo(1, 1);
    expect(tractor.implement).toBeNull();
    for (const vehicle of [tractor, drill]) expect(inPlace(vehicle)).toBe(true);
});

test("a changed filter sends a combine off by itself, and a trailer behind a tractor", async () => {
    const { world } = app;
    const combine = spaces[0]!.bays[0]!;
    const trailer = spaces[4]!.bays[0]!;
    setFilter(world, { parking: spaces[0]!, bay: 0 }, only("Trucks"));
    until(() => combine.task !== null, 20);
    expect(spaceOf(combine)).toBe(1);
    until(idle);
    expect(inPlace(combine)).toBe(true);

    setFilter(world, { parking: spaces[4]!, bay: 0 }, only("Seeders"));
    until(() => (trailer as GrainTrailer).tractor !== null, 400);
    await frame("moving-trailer", trailer.position, 30, spaces[4]!.heading + 0.6);
    until(idle);
    expect(spaceOf(trailer)).toBe(5);
    expect(inPlace(trailer)).toBe(true);
    expect(inPlace(spaces[2]!.bays[0]!)).toBe(true);
    await frame("parking-full", spaces[2]!.toWorld(0, 4), 60, spaces[2]!.heading + 0.5);
});

test("with nowhere to go it stays, until a space is free", () => {
    const { world } = app;
    const drill = spaces[3]!.bays[0]!;
    // The only free ones are for trucks and for seeders.
    const tractor = spaces[2]!.bays[0]!;
    setFilter(world, { parking: spaces[2]!, bay: 0 }, only("Trailers"));
    for (let i = 0; i < 10; i++) {
        world.resource(Clock).skip = 5;
        world.step(1 / 60);
    }
    expect(tractor.task).toBeNull();
    expect(misplaced({ parking: spaces[2]!, bay: 0 })).toBe(true);
    setFilter(world, { parking: spaces[0]!, bay: 0 }, null);
    until(() => tractor.task !== null, 20);
    until(idle);
    expect(spaceOf(tractor)).toBe(0);
    expect(spaceOf(drill)).toBe(3);
    expect(buyVehicle(world, spaces[0]!, UtilityTractor)).toBeNull();
});
