import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { Haul } from "../src/haul";
import { type FlatStorage, isStore } from "../src/structures";
import { CombineHarvester, GrainTruck, type Harvester } from "../src/vehicles";
import { type Farm, openFarm } from "./farm";

// A flat grain storage: two grains kept apart in one building. What it is by itself is checked in src/structures/flat-storage.test.ts.
// Run by path: `bun test ./tests/flat-storage.test.ts`. With SHALLOT_CAPTURE_DIR set it draws the game too, and writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
let sim: Farm;
afterEach(() => sim?.dispose());

test("two grains cut at the same time go in a compartment each, and none is lost or mixed", async () => {
    sim = await openFarm({ month: 6, money: 1_000_000 });
    const { world } = sim;
    const wheat = sim.field([[-120, -50], [-5, -50], [-5, 50], [-120, 50]], { crop: "wheat" });
    const barley = sim.field([[5, -50], [120, -50], [120, 50], [5, 50]], { crop: "barley" });
    const { machines, buildings } = sim.farm({ around: 140, machines: [CombineHarvester, CombineHarvester, GrainTruck, GrainTruck], buildings: ["flat-storage"], workers: 5 });
    const storage = buildings[0] as FlatStorage;
    expect(sim.send({ type: "divideStorage", storage: storage.id, count: 2 })).toBeNull();
    expect(sim.send({ type: "harvest", field: wheat.id })).toBeNull();
    expect(sim.send({ type: "harvest", field: barley.id })).toBeNull();
    let both = false;
    let refused: string | null = null;
    const combines = machines.slice(0, 2) as Harvester[];
    const total = () => storage.compartments.reduce((sum, c) => sum + c.grain, 0) + combines.reduce((sum, c) => sum + c.grain, 0) + machines.reduce((sum, v) => sum + (v instanceof GrainTruck ? v.bed.load : 0), 0);
    let most = 0;
    sim.until(() => sim.idle, {
        each() {
            const docked = world.resource(Haul).jobs.filter((job) => job.docked);
            if (docked.length) refused ??= sim.send({ type: "divideStorage", storage: storage.id, count: 4 });
            both ||= new Set(docked.map((job) => job.dock)).size === 2;
            expect(total()).toBeGreaterThan(most - 1);
            most = Math.max(most, total());
        },
    });
    expect(storage.compartments.map((c) => c.holds).sort()).toEqual(["barley", "wheat"]);
    for (const compartment of storage.compartments) expect(compartment.grain).toBeGreaterThan(5000);
    expect(refused!).toBe("A vehicle is at work in it");
    expect(both).toBe(true);
    // They count as the farm's, once.
    expect(sim.stock("wheat") + sim.stock("barley")).toBeCloseTo(most, 0);
    expect(isStore(storage)).toBe(false);
    // Nobody is there now.
    expect(sim.send({ type: "divideStorage", storage: storage.id, count: 1 })).toContain("takes up 2 compartments");
    expect(sim.send({ type: "divideStorage", storage: storage.id, count: 4 })).toBeNull();
    expect(sim.send({ type: "reserveCompartment", storage: storage.id, compartment: 0, grain: "rye" })).toContain("There is");
    expect(sim.send({ type: "reserveCompartment", storage: storage.id, compartment: 2, grain: "rye" })).toBeNull();
    expect(storage.compartments[2]!.reserved).toBe("rye");
});
