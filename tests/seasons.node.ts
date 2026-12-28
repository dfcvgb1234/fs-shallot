import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock, MONTH, nextMonth, today } from "../src/economy/clock";
import { setSellOrder } from "../src/economy/market";
import { Money } from "../src/economy/money";
import { buySupply } from "../src/economy/supplies";
import { CROP_TYPES, createField, type Field, shareLeft } from "../src/fields";
import { countCells } from "../src/fields/cover";
import { weedLoss } from "../src/fields/weeds";
import { harvestProblem, harvestStatus, startHarvest } from "../src/fields/harvest";
import { beingSown, expectedYield, sowProblem, sowStatus, startSowing } from "../src/fields/sowing";
import { haulProblem, saleProblem } from "../src/haul";
import { startTilling, tillStatus } from "../src/fields/tillage";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { buyVehicle, type Market, type SeedSilo, type Silo, type VehicleBarn } from "../src/structures";
import { CROP, CUT, DEFAULT_SETTINGS, Ground, PRESETS, regenerate } from "../src/terrain";
import { CombineHarvester, GrainTrailer, SmallSeedDrill, removeVehicle, SmallCultivator, UtilityTractor, Vehicles } from "../src/vehicles";
import { withoutWeather } from "../src/weather";
import { placeBarnNear, placeNear, placeSpaceNear, placeSupplies } from "./structures-helpers";
import { restDrawing } from "./picture";

// A year on the farm, in the full game: sowing with a drill, growing, harvesting in time, and storing by grain.
// Run by path: `bun test ./tests/seasons.node.ts`.
setDefaultTimeout(TIMEOUT.node * 3);
let app: Awaited<ReturnType<typeof openGpuApp>>;
let barn: VehicleBarn;
let tractor: UtilityTractor;
let drill: SmallSeedDrill;
let field: Field;
let silos: Silo[];
let seed: SeedSilo;
let market: Market;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    restDrawing(app.world);
    withoutWeather(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Let game time pass, ten seconds of it a frame. Returns the seconds it took. */
function pass(seconds: number, until: () => boolean = () => false): number {
    const clock = app.world.resource(Clock);
    const start = clock.elapsed;
    while (clock.elapsed < start + seconds - 1e-6 && !until()) {
        clock.skip = Math.min(10, start + seconds - clock.elapsed);
        app.world.step(1 / 60);
    }
    return clock.elapsed - start;
}

/** Jump to the start of a month, at once: nothing is driving. */
function goTo(month: number): void {
    const clock = app.world.resource(Clock);
    clock.elapsed += (nextMonth(today(app.world), month) - today(app.world)) * MONTH + 1;
    app.world.step(1 / 60);
}

/** Whether every machine is parked. */
const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);

const cells = (bit: number) => countCells(app.world.resource(Ground).cover, field, bit);

test("a tractor fetches the drill, leaves the trailer where it is, and sows the ground it drives over", () => {
    const { world } = app;
    field = createField(world, [[-50, -50], [50, -50], [50, 50], [-50, 50]]);
    world.step(1 / 60);
    barn = placeBarnNear(world, [0, 0], 90);
    expect(sowProblem(world, field.id, "barley")).toBe("Sow in March or April");
    expect(startSowing(world, field.id, "barley")).toBe(false);
    goTo(3);
    expect(sowProblem(world, field.id, "wheat")).toBe("Sow in September or October");
    expect(sowProblem(world, field.id, "barley")).toContain("seed drill");
    drill = buyVehicle(world, barn, SmallSeedDrill) as SmallSeedDrill;
    expect(sowProblem(world, field.id, "barley")).toContain("tractor");
    tractor = buyVehicle(world, barn, UtilityTractor) as UtilityTractor;
    const trailer = buyVehicle(world, barn, GrainTrailer)!;
    const [trailerAt, drillAt] = [[...trailer.position], [...drill.position]];
    expect(sowProblem(world, field.id, "barley")).toBe("Build a seed silo first, to keep barley seed in");
    seed = placeSupplies<SeedSilo>(world, "seed-silo", {}, [0, 0], barn);
    expect(sowProblem(world, field.id, "barley")).toBe("There is no barley seed on the farm: buy some at a seed silo");
    const had = world.resource(Money).balance;
    expect(buySupply(world, seed, "barley-seed", 1000)).toBe(true);
    // Enough for 5 ha, at €700 for each.
    const left = had - 5 * 700;
    expect(world.resource(Money).balance).toBeCloseTo(left, 6);
    expect(sowProblem(world, field.id, "barley")).toBeNull();

    expect(startSowing(world, field.id, "barley")).toBe(true);
    expect(world.resource(Money).balance).toBeCloseTo(left, 6);
    expect(tractor.implement).toBeNull();
    pass(200, () => tractor.implement === drill);
    expect(tractor.implement).toBe(drill);
    expect(trailer.position).toEqual(trailerAt as [number, number]);
    expect(cells(CROP).set).toBe(0);

    // Only what the drill has passed over is sown.
    pass(1000, () => sowStatus(world, field.id).state === "sowing");
    pass(1000, () => cells(CROP).set > 4000);
    const { set, total } = cells(CROP);
    expect(set).toBeLessThan(total * 0.6);
    expect(beingSown(world, field.id)).toBe(true);
    expect(harvestProblem(world, field.id)).toBe("Still being sown");
    const half = cells(CROP).set;
    const seconds = pass(2000, () => !beingSown(world, field.id));
    // The smallest drill is good for about 3 ha in the two months there are.
    const hectares = ((cells(CROP).set - half) / 10_000 / seconds) * MONTH * 2;
    console.info(`sowing ${hectares.toFixed(1)} ha in two months`);
    expect(hectares).toBeGreaterThan(2.5);
    expect(hectares).toBeLessThan(4);
    expect(cells(CROP).set).toBeGreaterThan(total * 0.995);
    // 200 L of seed for the hectare.
    expect((1000 - seed.total - drill.hold.amount) / 200).toBeCloseTo(1, 1);
    pass(400, () => !tractor.task);
    expect(tractor.task).toBeNull();
    expect(tractor.implement).toBeNull();
    expect(barn.bays.indexOf(tractor)).toBe(1);
    expect(barn.contains(...tractor.position)).toBe(true);
    expect(trailer.position[0]).toBeCloseTo(trailerAt[0]!, 1);
    expect(trailer.position[1]).toBeCloseTo(trailerAt[1]!, 1);
    expect(drill.position[0]).toBeCloseTo(drillAt[0]!, 1);
    expect(drill.position[1]).toBeCloseTo(drillAt[1]!, 1);
});

test("barley is refused while green, harvested in July, and goes to a silo and a market as barley", () => {
    const { world } = app;
    expect(field.crop).toBe("barley");
    expect(harvestProblem(world, field.id)).toBe("Ripe in July");
    buyVehicle(world, barn, CombineHarvester);
    silos = [1, 2].map(() => placeNear(world, "silo", [0, 0], barn) as Silo);
    market = placeNear(world, "market", [0, 0], barn) as Market;
    goTo(6);
    expect(harvestProblem(world, field.id)).toBeNull();
    expect(field.growth!.yield).toBeGreaterThan(0.36);
    expect(field.growth!.yield).toBeLessThanOrEqual(0.9);
    // Nobody sprayed it, and new ground is full of weeds.
    const weeds = weedLoss(field.growth!, today(world));
    expect(weeds).toBeGreaterThan(0.05);
    const liters = field.growth!.yield * (1 - weeds);
    const { total } = cells(CROP);
    expect(startHarvest(world, field.id)).toBe(true);
    const start = world.resource(Clock).elapsed;
    pass(2500, () => harvestStatus(world, field.id).state === "done" && silos.some((s) => s.grain > 0) && idle());
    console.info(`harvested 1 ha and stored it in ${Math.round(world.resource(Clock).elapsed - start)} s`);
    const store = silos.find((s) => s.grain > 0)!;
    expect(store.crop).toBe("barley");
    expect(store.grain).toBeGreaterThan(total * liters * 0.985);
    expect(store.grain).toBeLessThan(total * liters * 1.001);
    expect(silos.filter((s) => s.grain > 0)).toHaveLength(1);

    const had = world.resource(Money).balance;
    setSellOrder(world, market, "wheat", 3000);
    expect(saleProblem(world, market, "wheat")).toContain("no wheat");
    setSellOrder(world, market, "barley", 3000);
    const usual = CROP_TYPES.barley.price;
    pass(1500, () => market.trade.barley.order === null && market.heap === 0 && market.trade.barley.unpaid === 0 && idle());
    const { barley, wheat } = market.trade;
    expect(barley.bought).toBeCloseTo(3000, 0);
    expect(wheat.bought).toBe(0);
    expect(wheat.glut).toBe(0);
    expect(barley.glut).toBeGreaterThan(0);
    expect(world.resource(Money).balance - had).toBeCloseTo(barley.paid, 3);
    expect(barley.paid / 3).toBeGreaterThan(usual * 0.55);
    expect(barley.paid / 3).toBeLessThan(usual * 1.5);
    setSellOrder(world, market, "wheat", 0);
});

test("a second grain goes to the other silo, and a late harvest gives less", () => {
    const { world } = app;
    const [barley, empty] = [silos.find((s) => s.grain > 0)!, silos.find((s) => s.grain === 0)!];
    const before = barley.grain;
    // The stubble comes first.
    expect(sowProblem(world, field.id, "rye")).toBe("Work the stubble into the soil first");
    expect(startSowing(world, field.id, "rye")).toBe(false);
    buyVehicle(world, placeSpaceNear(world, [0, 0]), SmallCultivator);
    expect(startTilling(world, field.id, "cultivator")).toBe(true);
    pass(2500, () => tillStatus(world, field.id).state === "none" && idle());
    goTo(8);
    expect(sowProblem(world, field.id, "rye")).toBe("There is no rye seed on the farm: buy some at a seed silo");
    seed.putIn("rye-seed", 1000);
    expect(sowProblem(world, field.id, "rye")).toBeNull();
    expect(startSowing(world, field.id, "rye")).toBe(true);
    pass(2500, () => !beingSown(world, field.id) && idle());
    expect(cells(CUT).set).toBe(0);
    // Its harvest months are July and August: half of it is lost by October.
    goTo(9);
    if (today(world) < field.growth!.ripe) goTo(9);
    const left = shareLeft(field.growth!, today(world));
    expect(left).toBeCloseTo(0.5, 1);
    const { total } = cells(CROP);
    const liters = field.growth!.yield * (1 - weedLoss(field.growth!, today(world)));
    expect(startHarvest(world, field.id)).toBe(true);
    pass(2500, () => harvestStatus(world, field.id).state === "done" && empty.grain > 0 && idle());
    expect(empty.crop).toBe("rye");
    expect(empty.grain / (total * liters * left)).toBeCloseTo(1, 1);
    expect(barley.grain).toBe(before);
    expect(barley.crop).toBe("barley");
    // With both taken there is nowhere for a third.
    expect(haulProblem(world, "oats")).toContain("No silo for oats");
    expect(haulProblem(world, "rye")).toBeNull();
});

test("a crop left standing too long is lost, and the field can be sown again", () => {
    const { world } = app;
    goTo(10);
    expect(startTilling(world, field.id, "cultivator")).toBe(true);
    pass(2500, () => tillStatus(world, field.id).state === "none" && idle());
    goTo(2);
    seed.putIn("oats-seed", 1000);
    expect(startSowing(world, field.id, "oats")).toBe(true);
    pass(2500, () => !beingSown(world, field.id) && idle());
    // Nothing of the rye that was left in the drill is lost.
    expect(drill.hold.good).toBe("oats-seed");
    expect(seed.stockOf("rye-seed") / 800).toBeCloseTo(1, 1);
    expect(sowProblem(world, field.id, "barley")).toBe("Already growing oats");
    goTo(11);
    app.world.step(1 / 60);
    expect(field.crop).toBeNull();
    expect(field.note).toContain("oats was left standing too long");
    expect(cells(CROP).set).toBe(0);
    goTo(2);
    expect(sowProblem(world, field.id, "barley")).toBeNull();
});

test("the sandbox sows without machines, money or season, and gives what the soil does", () => {
    const { world } = app;
    world.resource(Intake).sandbox = true;
    const other = createField(world, [[-50, 60], [-20, 60], [-20, 90], [-50, 90]]);
    world.step(1 / 60);
    const had = world.resource(Money).balance;
    // Without a drill of its own there is nothing to wait for.
    const bay = drill.home!.bay;
    barn.bays[bay] = null;
    removeVehicle(world, drill);
    const best = expectedYield(world, other.id, "maize");
    expect(startSowing(world, other.id, "maize")).toBe(true);
    world.step(1 / 60);
    expect(world.resource(Money).balance).toBe(had);
    expect(other.growth!.ripe).toBeLessThanOrEqual(today(world));
    expect(other.growth!.yield).toBe(best);
    expect(countCells(world.resource(Ground).cover, other, CROP).set).toBeGreaterThan(0);
});
