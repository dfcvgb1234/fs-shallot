import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { CattleBarn } from "../src/animals";
import { balesOn } from "../src/bales";
import { HayShelter } from "../src/structures/farm";
import { today } from "../src/economy/clock";
import { plant, sowing } from "../src/fields";
import { mowingStatus } from "../src/fields/mowing";
import { irrigationStatus } from "../src/fields/irrigation";
import { createSim, type Sim, type SimOptions } from "../src/sim/testing";
import { CombineHarvester, LargeDiscMower, LargeFeedMixer, LargeGrainTrailer, MediumBaler, MediumFeedMixer, RowCropTractor, SelfLoadingBaleTrailer, SmallWaterTanker, TrackedTractor, UtilityTractor } from "../src/vehicles";
import { Moisture, moistureOf } from "../src/weather";

// What the small and the large machines do otherwise than those in the middle, on a farm of their own.
setDefaultTimeout(60_000);
let sim: Sim;
const start = async (options: SimOptions) => (sim = await createSim({ sandbox: true, ...options }));
afterEach(() => sim.dispose());

test("the large mower folds out over the field alone, cuts all of it, and its hay is baled", async () => {
    await start({ month: 5 });
    const field = sim.field([[-60, -45], [60, -45], [60, 45], [-60, 45]], { crop: "grass" });
    const { machines } = sim.farm({ machines: [RowCropTractor, LargeDiscMower, MediumBaler, SelfLoadingBaleTrailer], buildings: ["hay-shelter"], workers: 4 });
    const mower = machines[1] as LargeDiscMower;
    expect(sim.send({ type: "mow", field: field.id })).toBeNull();
    let widest = 0;
    sim.until(() => mowingStatus(sim.world, field.id).state === "none", {
        each: () => {
            widest = Math.max(widest, mower.open);
            if (mower.tractor?.working) expect(mower.open).toBe(1);
        },
    });
    expect(widest).toBe(1);
    expect(field.straw!.kg).toBeGreaterThan(1000);
    sim.until(() => sim.idle);
    expect(mower.open).toBe(0);
    const { kg } = field.straw!;
    expect(sim.send({ type: "bale", field: field.id })).toBeNull();
    sim.until(() => field.straw === null && balesOn(sim.world, field.id).length === 0 && sim.idle);
    expect(sim.stock("hay") + (machines[2] as MediumBaler).chamber).toBeCloseTo(kg, 0);
});

test("the small water tanker waters a field behind the smallest tractor", async () => {
    await start({ month: 5, weather: true });
    const field = sim.field([[-40, -30], [40, -30], [40, 30], [-40, 30]]);
    plant(sim.world, field.id, "maize", sowing("maize", today(sim.world) - 0.7, 1));
    const { machines } = sim.farm({ machines: [UtilityTractor, SmallWaterTanker], buildings: ["water-tank"], workers: 2 });
    expect(moistureOf(sim.world, field)).not.toBeNull();
    sim.world.resource(Moisture).get(field.id)!.level = 0.2;
    expect(sim.send({ type: "irrigate", field: field.id })).toBeNull();
    let worked = false;
    sim.until(() => worked && sim.idle, { each: () => (worked ||= (machines[1] as SmallWaterTanker).applying) });
    expect(irrigationStatus(sim.world, field.id).state).toBe("none");
});

test("the large grain trailer takes a whole harvest from the combine to the silo", async () => {
    await start({ month: 6 });
    const field = sim.field([[-60, -40], [60, -40], [60, 40], [-60, 40]], { crop: "wheat" });
    const { machines } = sim.farm({ machines: [CombineHarvester, TrackedTractor, LargeGrainTrailer], buildings: ["silo"], workers: 4 });
    const [combine, , trailer] = machines as [CombineHarvester, TrackedTractor, LargeGrainTrailer];
    expect(sim.send({ type: "harvest", field: field.id })).toBeNull();
    let [most, tipped, cut] = [0, 0, 0];
    sim.until(() => field.soil === "stubble" && sim.idle, {
        each: () => {
            most = Math.max(most, trailer.bed.load);
            tipped = Math.max(tipped, trailer.bed.tip);
            // Less while some of it runs from the trailer into the silo.
            cut = Math.max(cut, combine.grain + trailer.bed.load + sim.stock("wheat"));
        },
    });
    expect([combine.grain, trailer.bed.load]).toEqual([0, 0]);
    expect(most).toBeGreaterThan(1000);
    expect(tipped).toBeGreaterThan(0.8);
    expect(sim.stock("wheat")).toBeCloseTo(cut, 3);
});

test("the mixer with two augers brings a barn more hay at once than the next smaller one holds", async () => {
    await start({ month: 6, sandbox: false });
    const { machines, buildings } = sim.farm({ machines: [TrackedTractor, LargeFeedMixer], buildings: ["hay-shelter", "livestock-barn"], workers: 2 });
    const [shelter, barn, mixer] = [buildings.find((b) => b instanceof HayShelter)!, buildings.find((b) => b instanceof CattleBarn)!, machines[1] as LargeFeedMixer];
    while (shelter.put("large", "hay"));
    barn.herd = 40;
    let most = 0;
    sim.until(() => most > 0 && sim.idle, { each: () => (most = Math.max(most, mixer.hold.amount)) });
    expect(most).toBeGreaterThan(new MediumFeedMixer().cargoCapacity);
    expect(barn.stock.hay).toBeGreaterThan(5000);
});
