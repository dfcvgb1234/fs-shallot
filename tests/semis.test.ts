import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { setSellOrder } from "../src/economy/market";
import { today } from "../src/economy/clock";
import { plant, sowing } from "../src/fields";
import { startTreatment, Treating } from "../src/fields/treatment";
import { Haul } from "../src/haul";
import { addStructure, type Market, type Silo } from "../src/structures";
import { CombineHarvester, GrainTrailer, type Harvester, LargeSemiTruck, LongGrainSemiTrailer, MediumSprayer, RowCropTractor, type SemiTruck, ShortGrainSemiTrailer, SmallSemiTruck, type Trailer } from "../src/vehicles";
import { type Farm, openFarm } from "./farm";

// Semi-trucks bring grain in from the field and take it to market. Their driving is checked in src/vehicles/semis.test.ts.
// Run by path: `bun test ./tests/semis.test.ts`. With SHALLOT_CAPTURE_DIR set it draws the game too, and writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
let sim: Farm;
afterEach(() => sim?.dispose());

for (const [Truck, Tipper, name] of [
    [SmallSemiTruck, ShortGrainSemiTrailer, "short"],
    [LargeSemiTruck, LongGrainSemiTrailer, "long"],
] as const)
    test(`a semi-truck with the ${name} tipper empties a combine, tips at the silo, sells at a market and parks, and no grain is lost`, async () => {
        sim = await openFarm({ month: 6, money: 1_000_000 });
        const { world } = sim;
        const field = sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]], { crop: "wheat" });
        const { machines, buildings } = sim.farm({ machines: [CombineHarvester, Truck, Tipper], buildings: ["silo"], workers: 3 });
        const [combine, truck, tipper] = machines as [Harvester, SemiTruck, Trailer];
        const silo = buildings[0] as Silo;
        const stage = () => world.resource(Haul).jobs[0]?.stage;
        expect(sim.send({ type: "harvest", field: field.id })).toBeNull();

        sim.until(() => stage() === "loading" && tipper.bed.load > 1000);
        await sim.picture(`semi-${name}-loading`, combine.position, 24, combine.heading + 2.4, 0.45);
        // The auger is over the bed.
        const auger = combine.toWorld(combine.spout[0], combine.spout[2]);
        const [dx, dz] = [auger[0] - tipper.position[0], auger[1] - tipper.position[1]];
        const [sin, cos] = [Math.sin(tipper.heading), Math.cos(tipper.heading)];
        expect(Math.abs(dx * cos - dz * sin)).toBeLessThan(tipper.width / 2);
        expect(Math.abs(dx * sin + dz * cos)).toBeLessThan(tipper.length / 2);

        sim.until(() => stage() === "tipping" && tipper.bed.tip > 0.6);
        await sim.picture(`semi-${name}-tipping`, silo.toWorld(0, silo.grateZ + 5), 26, silo.heading + 1.2, 0.4);
        const total = () => combine.grain + tipper.bed.load + silo.heap + silo.grain;
        let most = 0;
        sim.until(() => sim.idle, {
            stride: 2,
            each() {
                expect(total()).toBeGreaterThan(most - 1);
                most = Math.max(most, total());
            },
        });
        const cut = silo.grain;
        expect(cut).toBeGreaterThan(5000);
        expect([combine.grain, tipper.bed.load, tipper.tractor]).toEqual([0, 0, null]);
        expect(truck.implement).toBeNull();

        const market = addStructure(world, "market", [250, 0], 0) as Market;
        // With "keep selling" it waits for half a load; what an order asks for is worth the trip.
        setSellOrder(world, market, "wheat", 10_000);
        const before = sim.money;
        sim.until(() => market.trade.wheat.order === null && sim.idle, { stride: 2 });
        expect(sim.money).toBeGreaterThan(before);
        expect(silo.grain).toBeCloseTo(cut - 10_000, 0);
        expect([tipper.bed.load, tipper.tractor]).toEqual([0, null]);
    });

test("a farm whose only grain trailer is for semi-trucks doesn't keep its one tractor back from spraying during a harvest", async () => {
    const sprayed: boolean[] = [];
    for (const Tipper of [ShortGrainSemiTrailer, GrainTrailer]) {
        sim = await openFarm({ month: 6, sandbox: true });
        const { world } = sim;
        const ripe = sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]], { crop: "wheat" });
        const young = sim.field([[-60, 70], [60, 70], [60, 150], [-60, 150]]);
        plant(world, young.id, "maize", { ...sowing("maize", today(world) - 2, 1, 0.8), drilled: false });
        sim.farm({ around: 170, machines: [CombineHarvester, SmallSemiTruck, Tipper, RowCropTractor, MediumSprayer], buildings: ["silo"], workers: 4 });
        expect(sim.send({ type: "harvest", field: ripe.id })).toBeNull();
        sim.run(2);
        expect(startTreatment(world, young.id, "herbicide", true)).toBe(true);
        sim.run(5);
        sprayed.push(world.resource(Treating).waiting.length === 0);
        if (Tipper === ShortGrainSemiTrailer) sim.dispose();
    }
    expect(sprayed).toEqual([true, false]);
});
