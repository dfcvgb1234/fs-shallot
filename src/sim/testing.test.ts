import { afterAll, beforeAll, expect, test } from "bun:test";
import { CombineHarvester, GrainTruck } from "../vehicles";
import { createSim, type Sim } from "./testing";

let sim: Sim;
beforeAll(async () => {
    sim = await createSim({ month: 6, money: 5000 });
});
afterAll(() => sim.dispose());

test("a farm is set up, ordered to harvest and waited for in a few lines", () => {
    const field = sim.field([[-40, -30], [40, -30], [40, 30], [-40, 30]], { crop: "wheat" });
    expect(sim.send({ type: "harvest", field: field.id })).toBe("Buy a combine in the shop");
    const { machines } = sim.farm({ machines: [CombineHarvester, GrainTruck], buildings: ["silo"], workers: 4 });
    expect(machines.map((v) => v.model)).toEqual([new CombineHarvester().model, new GrainTruck().model]);
    expect(sim.report()).toMatchObject({ fields: 1, growing: 1, machines: 2, busy: 0 });
    expect(sim.send({ type: "harvest", field: field.id })).toBeNull();
    expect(sim.idle).toBe(false);
    expect(sim.until(() => sim.idle)).toBeGreaterThan(60);
    expect(field.soil).toBe("stubble");
    expect(sim.stock("wheat")).toBeGreaterThan(1000);
    expect(sim.send({ type: "sell", good: "wheat", amount: 1000 })).toBe("There is no market");
});

test("it says what it was waiting for when it waits in vain, and time passes by the second", () => {
    expect(() => sim.until(() => false, { limit: 20 })).toThrow("still waiting after 20 s");
    const { month } = sim.report();
    sim.run(90);
    expect(sim.report().month - month).toBeCloseTo(0.1, 3);
    sim.goTo(0);
    expect(sim.report().month % 12).toBeCloseTo(0, 2);
});

test("a second sim on the same map starts afresh and goes the same way", async () => {
    const [a, b] = [await createSim({ month: 6 }), await createSim({ month: 6 })];
    try {
        expect(a.hash()).toEqual(b.hash());
        const { heights } = a.start({ month: 6 }).map;
        heights[0]! += 1;
        expect(b.start({ month: 6 }).map.heights[0]).not.toBe(heights[0]);
    } finally {
        a.dispose();
        b.dispose();
    }
});
