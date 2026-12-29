import { afterEach, expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock } from "../economy/clock";
import { Loans } from "../economy/loans";
import { PANELS, type PanelName } from "../sim/panels";
import { inProcess, prepare } from "../sim/serve";
import { createSim, type Sim } from "../sim/testing";
import { addRoad } from "../roads";
import { LEVELS } from "../economy/difficulty";
import { makeOffers } from "../contracts";
import { announce, Auctions, holdAuction, makeAuction } from "../countryside/auction";
import { Land, type Plot } from "../countryside/land";
import { today } from "../economy/clock";
import { createField, Fields, plant, setCrop, sowing } from "../fields";
import { Areas, createArea } from "../areas";
import { addBarrier, Barriers } from "../barriers";
import type { LiquidTank } from "../structures";
import { heightAt, Terrain } from "../terrain";
import { GrainTruck, UtilityTractor } from "../vehicles";
import { Weather } from "../weather";
import { Intake } from "../planning";
import type { Drawn } from "../planning/drawn";
import { Planted } from "../vegetation";
import { connect, latest, look, send } from ".";

let sim: Sim | null = null;
afterEach(() => sim?.dispose());

async function farm() {
    sim = await createSim({ month: 4, money: 500_000 });
    const { world } = sim;
    connect(world, inProcess(world));
    const { buildings } = sim.farm({ buildings: ["market", "farmhouse", "workers-cabin"], supplies: { "seed-silo": { "wheat-seed": 100 }, "liquid-tank": {} } });
    const [market, house, cabin, seed, tank] = buildings.map((b) => b.id) as [number, number, number, number, number];
    return { sim, world, market, house, cabin, seed, tank, tankItself: buildings[4] as LiquidTank };
}

test("time is stopped and set going", async () => {
    const { world } = await farm();
    expect(await send(world, { type: "speed", speed: 10 })).toBeNull();
    expect(look(world, "topBar")).toMatchObject({ speed: 10, paused: false, balance: 500_000 });
    await send(world, { type: "pause" });
    expect(look(world, "topBar")!.paused).toBe(true);
    expect(world.resource(Clock).paused).toBe(true);
});

test("a market takes an order, and what it is asked about comes with it", async () => {
    const { world, market } = await farm();
    expect(await send(world, { type: "sell", market, good: "rye", amount: Infinity })).toBeNull();
    const seen = look(world, "market", { id: market, good: "rye" })!;
    expect(seen.good).toBe("rye");
    expect(seen.goods.find((g) => g.good === "rye")!.order).toBe(Infinity);
    expect(seen.problem).toContain("Buy a grain truck");
    await send(world, { type: "sell", market, good: "rye", amount: 0 });
    expect(look(world, "market", { id: market, good: "rye" })!.goods.every((g) => g.order === null)).toBe(true);
});

test("supplies are bought, and what can't be says why", async () => {
    const { world, seed, tank, tankItself } = await farm();
    const stock = () => look(world, "supplies", { id: seed, good: "wheat-seed", amount: 500 })!;
    const { cost } = stock();
    expect(await send(world, { type: "buySupply", store: seed, good: "wheat-seed", amount: 500 })).toBeNull();
    expect(stock().goods.find((g) => g.good === "wheat-seed")!.stock).toBeCloseTo(600);
    expect(look(world, "topBar")!.balance).toBeCloseTo(500_000 - cost);
    expect(await send(world, { type: "buySupply", store: seed, good: "wheat-seed", amount: 1e9 })).toContain("more fits");
    await send(world, { type: "autoBuy", store: seed, good: "wheat-seed", on: true });
    expect(stock().goods.filter((g) => g.auto).map((g) => g.good)).toEqual(["wheat-seed"]);

    expect(await send(world, { type: "setLiquid", store: tank, liquid: "herbicide" })).toBeNull();
    // What was looked at before is no longer kept in it: the first good that is.
    expect(look(world, "supplies", { id: tank, good: "liquid-fertilizer", amount: 1 })).toMatchObject({ good: "herbicide", tank: { liquid: "herbicide", problem: null } });
    tankItself.putIn("herbicide", 400);
    expect(await send(world, { type: "setLiquid", store: tank, liquid: "liquid-fertilizer" })).toContain("has to be empty");
    // It is that already, whatever is in it.
    expect(await send(world, { type: "setLiquid", store: tank, liquid: "herbicide" })).toBeNull();
});

test("workers come and go", async () => {
    const { world, house, cabin } = await farm();
    expect(await send(world, { type: "hire", house, kind: "permanent" })).toBeNull();
    const [person] = look(world, "housing", { id: house })!.residents;
    expect(person).toMatchObject({ kind: "permanent", task: null, unpaid: null, leaving: false });
    expect(look(world, "drivers")).toMatchObject({ free: 2, count: 2, you: null, wages: person!.wage });
    expect(await send(world, { type: "dismiss", worker: person!.id })).toBeNull();
    expect(look(world, "housing", { id: house })!.residents[0]!.leaving).toBe(true);
    expect(await send(world, { type: "dismiss", worker: 999 })).toBe("They no longer work here");
    expect(await send(world, { type: "hire", house: cabin, kind: "permanent" })).toContain("farmhouse");
    await send(world, { type: "setWanted", house: cabin, step: "sowing", count: 2 });
    expect(look(world, "housing", { id: cabin })!.wanted!.sowing).toBe(2);
});

test("the bank's news is read once", async () => {
    const { world } = await farm();
    world.resource(Loans).news = "The bank has news";
    expect(look(world, "bankNews")).toBe("The bank has news");
    await send(world, { type: "bankNewsRead" });
    expect(look(world, "bankNews")).toBe("");
    expect(look(world, "bank")).toMatchObject({ balance: 500_000, debt: 0, loans: [], contracts: null, blocked: false });
    expect(await send(world, { type: "payOff", loan: 7 })).toBe("That loan is paid off");
});

test("machines are listed with what they do, and each says where it is kept and where it goes", async () => {
    const { sim, world } = await farm();
    const [truck] = sim.farm({ machines: [GrainTruck] }).machines;
    expect(look(world, "machines")).toEqual([{ id: truck!.id, model: truck!.model, color: truck!.color, status: "Parked" }]);
    const card = () => look(world, "machine", { id: truck!.id })!;
    expect(card().home!.id).toBe(truck!.home!.parking);
    expect(card().sections[0]!.rows).toContainEqual(["Driver", "–"]);
    expect(look(world, "paths")![0]).toMatchObject({ id: truck!.id, task: null, steps: [] });

    const [x, z] = truck!.position;
    truck!.task = "Hauling grain";
    truck!.drive([{ x, z: z + 20, why: "Leave" }, { x, z: z + 40, why: "Follow" }]);
    expect(look(world, "machines")![0]!.status).toBe("Hauling grain");
    const [path] = look(world, "paths")!;
    expect(path).toMatchObject({ waypoints: 2, task: "Hauling grain" });
    expect(look(world, "routes")).toEqual([{ id: truck!.id, ahead: [x, z + 20, 0, x, z + 40, 0] }]);
    expect(path!.steps.map((step) => step.why)).toEqual(["Leave", "Follow"]);
    expect(look(world, "machine", { id: 999 })).toBeNull();
});

test("a machine is bought for a bay, or on a loan, and what can't be says why", async () => {
    const { sim, world } = await farm();
    const { barn } = sim.farm({ machines: [GrainTruck] });
    const model = new UtilityTractor().model;
    const bay = { parking: barn.id, bay: 1 };
    const before = look(world, "topBar")!.balance;
    const seen = look(world, "shop", { model, bay })!;
    expect(seen).toMatchObject({ problem: null, gone: false });
    expect(seen.bays).toContainEqual({ ...bay, name: `${barn.name}, bay 2` });
    expect(await send(world, { type: "order", model, bay })).toBeNull();
    expect(look(world, "topBar")!.balance).toBeCloseTo(before - seen.cost);
    expect(look(world, "parking", { id: barn.id })!.bays[1]).toMatchObject({ vehicle: null, ordered: model });
    expect(look(world, "shop", { model, bay })).toMatchObject({ problem: "That space is taken", orderedFor: `bay 2 of ${barn.name}` });
    expect(await send(world, { type: "order", model, bay })).toBe("That space is taken");

    await send(world, { type: "setFilter", parking: barn.id, bay: 2, models: [new GrainTruck().model] });
    expect(await send(world, { type: "order", model, bay: { parking: barn.id, bay: 2 } })).toBe("That space is set to other machines");
    await send(world, { type: "setFilter", parking: barn.id, bay: 2, models: null });

    const purchase = { what: "machine", model, bay: { parking: barn.id, bay: 2 } } as const;
    const [offer] = look(world, "loanOffers", { purchase, every: 1 })!.offers;
    const terms = { purchase, every: 1, years: offer!.years } as const;
    expect(await send(world, { type: "borrow", ...terms, payment: offer!.payment - 1 })).toBe("The bank's terms have changed");
    expect(await send(world, { type: "borrow", ...terms, payment: offer!.payment })).toBeNull();
    expect(look(world, "bank")!.loans).toMatchObject([{ label: `a ${model.toLowerCase()}`, payment: offer!.payment }]);
    expect(look(world, "loanOffers", { purchase, every: 1 })!.problem).toBe("That space is taken");
    expect(look(world, "shop", { model, bay: { parking: 999, bay: 0 } })!.gone).toBe(true);
});

test("buildings are renamed, switched and taken down", async () => {
    const { sim, world, house } = await farm();
    const [mill, pigs, sprinkler] = sim.farm({ buildings: ["grain-mill", "pigsty", "sprinkler"] }).buildings.map((b) => b.id) as [number, number, number];
    await send(world, { type: "renameBuilding", building: mill, name: "Old mill" });
    expect(look(world, "building", { id: mill })).toMatchObject({ name: "Old mill", use: "production", unfinished: false, problem: null });
    await send(world, { type: "switchProduction", building: mill, on: false });
    await send(world, { type: "keepSupplied", building: mill, good: "wheat", on: false });
    expect(look(world, "production", { id: mill })).toMatchObject({ on: false, stuck: false });
    expect(look(world, "production", { id: mill })!.supply.find((s) => s.good === "wheat")!.kept).toBe(false);
    expect(await send(world, { type: "bring", building: mill, good: "wheat", on: true })).not.toBeNull();

    const { herd } = look(world, "barn", { id: pigs, count: 5 })!;
    expect(await send(world, { type: "buyAnimals", barn: pigs, count: 5 })).toBeNull();
    const barn = look(world, "barn", { id: pigs, count: Infinity })!;
    expect([barn.herd, barn.sell.count]).toEqual([herd + 5, herd + 5]);
    await send(world, { type: "keepSupplied", building: pigs, good: "straw", on: false });
    expect(look(world, "barn", { id: pigs, count: 1 })!.supply.find((s) => s.good === "straw")!.kept).toBe(false);

    await send(world, { type: "switchSprinkler", building: sprinkler, on: false });
    expect(look(world, "water", { id: sprinkler })).toMatchObject({ kind: "sprinkler", on: false });

    await send(world, { type: "hire", house, kind: "permanent" });
    expect(await send(world, { type: "demolish", building: house })).toBe("Workers live here");
    expect(await send(world, { type: "demolish", building: mill })).toBeNull();
    expect(look(world, "building", { id: mill })).toBeNull();
});

/** Something of each kind that lies on the land. */
function lay(world: World) {
    const road = addRoad(world, "dirt-path", [[200, 200], [300, 200]], new Set());
    const { id: area } = createArea(world, "gravel", [[200, 220], [220, 220], [220, 240], [200, 240]]);
    addBarrier(world, { id: 7, type: "hedge", points: [[200, 260], [240, 260]], gates: [{ id: 8, segment: 0, along: 20 }] });
    return { road, area, barrier: 7 };
}

test("roads, areas and hedges are looked at and taken away", async () => {
    const { world } = await farm();
    const { road, area, barrier } = lay(world);
    expect(look(world, "road", { id: road })).toMatchObject({ type: "dirt-path", bridge: false, public: false, length: 100 });
    expect(look(world, "area", { id: area })).toMatchObject({ surface: "gravel", planned: "gravel", size: 400, perimeter: 80 });
    expect(look(world, "barrier", { id: barrier })).toEqual({ id: 7, type: "hedge", length: 40, gates: 1 });
    await send(world, { type: "renameArea", area, name: "Yard" });
    await send(world, { type: "resurface", area, surface: "asphalt" });
    expect(look(world, "area", { id: area })).toMatchObject({ name: "Yard", surface: "gravel", planned: "asphalt" });
    await send(world, { type: "removeGate", gate: 8 });
    expect(look(world, "barrier", { id: barrier })!.gates).toBe(0);
    await send(world, { type: "removeRoad", road });
    await send(world, { type: "removeArea", area });
    await send(world, { type: "removeBarrier", barrier });
    expect([look(world, "road", { id: road }), look(world, "area", { id: area }), look(world, "barrier", { id: barrier })]).toEqual([null, null, null]);
});

test("a field is worked, given a rotation and cleared, and its card tells", async () => {
    const { sim, world } = await farm();
    const { id } = sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]]);
    const card = () => look(world, "field", { id, crop: null })!;
    expect(card()).toMatchObject({ bare: true, stands: false, growth: null, neighbour: null, rotation: null });
    expect(card().sow!.crops.map((c) => c.crop)).toContain("barley");
    expect(look(world, "field", { id, crop: "rye" })!.sow!.crop).toBe("rye");
    await send(world, { type: "renameField", field: id, name: "Hill" });
    expect(look(world, "fields")).toMatchObject([{ id, name: "Hill", rotation: null, size: 12_000 }]);

    await send(world, { type: "newRotation" });
    const rotation = look(world, "rotations")!.at(-1)!.id;
    for (const step of ["fallow", "wheat", "wheat"] as const) await send(world, { type: "addStep", rotation, step });
    await send(world, { type: "setCare", rotation, care: "bale", on: true });
    await send(world, { type: "assignRotation", fields: [id], rotation });
    expect(look(world, "rotations")!.at(-1)).toMatchObject({ bale: true, fields: 1, harvests: 2, steps: [{ step: "fallow" }, { step: "wheat", effect: "rested" }, { step: "wheat", effect: "repeat" }] });
    await send(world, { type: "chooseStep", field: id, step: 2 });
    expect(card()).toMatchObject({ rotation: { id: rotation, next: 2 }, sow: null, till: null });
    await send(world, { type: "assignRotation", fields: [id], rotation: 0 });
    await send(world, { type: "removeRotation", rotation });
    expect(look(world, "rotations")!.some((r) => r.id === rotation)).toBe(false);

    setCrop(world, id, "wheat");
    expect(card()).toMatchObject({ bare: false, stands: true, sow: null, growth: { crop: "wheat", ripe: true } });
    expect(await send(world, { type: "harvest", field: id })).toBe(card().harvestProblem);
    await send(world, { type: "clearCrop", field: id });
    expect(card().growth).toBeNull();
    expect(await send(world, { type: "sendHelp", field: id, machine: "combine" })).toBe("That work is done");
    await send(world, { type: "removeField", field: id });
    expect(look(world, "field", { id, crop: null })).toBeNull();
    expect(await send(world, { type: "clearCrop", field: id })).toBe("It is no longer there");
});

test("from one moment to the next only the live lines of a field's card change, so its buttons can be clicked", async () => {
    const { sim, world } = await farm();
    const ids = ([null, "wheat", "grass"] as const).map((crop, i) => {
        const z = -300 + 80 * i;
        const { id } = sim.field([[-60, z], [60, z], [60, z + 60], [-60, z + 60]]);
        if (crop) plant(world, id, crop, sowing(crop, today(world) - 6, 0.7));
        return id;
    });
    const cards = () => ids.map((id) => {
        const { work: _, growth, ...rest } = look(world, "field", { id, crop: null })!;
        return JSON.stringify([rest, growth && { ...growth, live: null }]);
    });
    let changes = 0;
    for (let i = 0, before = cards(); i < 100; i++) {
        sim.run(0.5);
        const now = cards();
        changes += now.filter((card, k) => card !== before[k]).length;
        before = now;
    }
    // Over a day and a half some step by a percent or a day.
    expect(changes).toBeLessThanOrEqual(12);
});

test("work on a neighbour's field is offered, and only what may be done is", async () => {
    const { world } = await farm();
    world.resource(Land).enforced = true;
    const theirs = createField(world, [[0, 0], [200, 0], [200, 200], [0, 200]], { id: 4000, owner: 1 });
    setCrop(world, theirs.id, "wheat");
    makeOffers(world);
    const offers = () => look(world, "contracts", { state: "offered" })!;
    const [offer] = offers().list;
    expect(offer).toMatchObject({ state: "offered", owner: 1, subject: { kind: "field", id: 4000, at: [100, 100] }, progress: "" });
    expect(look(world, "field", { id: 4000, crop: null })!.neighbour).toMatchObject({ crop: "wheat", contract: { id: offer!.id } });
    expect(offers().fresh).toBe(true);
    await send(world, { type: "offersSeen" });
    expect(offers().fresh).toBe(false);
    // Whatever keeps it from being taken is what the panel says.
    expect(await send(world, { type: "acceptContract", contract: offer!.id })).toBe(offer!.problem);
    expect(await send(world, { type: "acceptContract", contract: 999 })).toBe("That contract is no longer there");
    expect(await send(world, { type: "clearCrop", field: 4000 })).toBe("That field isn't yours");
});

/** Two pieces of land next to each other, a neighbour's and one for sale, and a third far off so that the neighbour has another. */
function parcels(world: World) {
    const plot = (id: number, x: number, owner: number | null) => ({ id, points: [[x, 400], [x + 100, 400], [x + 100, 500], [x, 500]], usable: 10_000, price: 20_000, owner }) as Plot;
    Object.assign(world.resource(Land), { enforced: true, plots: [plot(1, 0, null), plot(2, 100, 1), plot(3, 400, 1)], neighbours: [{ id: 1, name: "Holt" }, { id: 2, name: "Dunn" }] });
}

test("land is bought, and the map of it is only sent when it has changed", async () => {
    const { world } = await farm();
    parcels(world);
    const seen = latest(world, "land")!;
    expect(seen.plots.map(({ owner, area }) => [owner, area])).toEqual([[null, 10_000], [1, 10_000], [1, 10_000]]);
    expect(latest(world, "land")).toBe(seen);
    expect(look(world, "land", { since: seen.version })).toBeNull();
    expect(look(world, "plot", { id: 1 })).toMatchObject({ owner: null, neighbour: null, price: 20_000, problem: null, unknown: null, attending: null });
    expect(look(world, "plot", { id: 2 })).toMatchObject({ neighbour: "Holt", problem: "It is Holt's" });
    expect(look(world, "plot", { id: 9 })).toBeNull();
    expect(await send(world, { type: "buyPlot", plot: 2 })).toBe("It is Holt's");
    expect(await send(world, { type: "buyPlot", plot: 1 })).toBeNull();
    expect(latest(world, "land")!.plots[0]!.owner).toBe(0);
    // The soil of the player's own is not told until it is sampled.
    expect(look(world, "plot", { id: 1 })).toMatchObject({ soil: null, unknown: { plot: 1 } });
    expect(look(world, "topBar")!.balance).toBe(480_000);
});

test("an auction is attended, bid at, paid for and left", async () => {
    const { world } = await farm();
    parcels(world);
    announce(world);
    const sold = look(world, "auctionNews")!.coming!;
    expect(sold).toMatchObject({ seller: "Holt", attending: false });
    await send(world, { type: "attend", going: true });
    expect(look(world, "plot", { id: sold.plot })!.attending).toBe(true);
    expect(await send(world, { type: "bid", amount: 1 })).toBe("The auction is over");
    holdAuction(world);
    const now = () => look(world, "auction")!;
    expect(now()).toMatchObject({ seller: "Holt", bid: 0, leader: null, leads: false, owed: null, mayLeave: false, plot: { id: sold.plot, with: "Grazing land" } });
    expect(await send(world, { type: "bid", amount: now().asked + 1 })).toBe("Someone else was first");
    expect(await send(world, { type: "bid", amount: now().asked })).toBeNull();
    expect(now()).toMatchObject({ leads: true, won: false, bids: [{ who: 0, amount: now().bid }] });
    expect(await send(world, { type: "leaveAuction" })).toBe("You can't leave yet");
    // Won: as when the auctioneer has called three times.
    const { live } = world.resource(Auctions);
    Object.assign(live!, { over: true, reserve: 0 });
    Object.assign(world.resource(Auctions), { owed: { plot: sold.plot, seller: 1, amount: live!.bid } });
    expect(now()).toMatchObject({ won: true, owed: { amount: live!.bid, affordable: true }, mayLeave: false });
    expect(await send(world, { type: "payAuction" })).toBeNull();
    expect(look(world, "plot", { id: sold.plot })!.owner).toBe(0);
    expect(await send(world, { type: "payAuction" })).toBe("It is paid for");
    expect(await send(world, { type: "leaveAuction" })).toBeNull();
    expect(look(world, "auction")).toBeNull();
});

test("a plan is priced, taken back in parts, confirmed and stopped", async () => {
    const { world } = await farm();
    // Its machines and buildings were put up at once.
    world.resource(Intake).sandbox = false;
    expect(look(world, "plan")).toBeNull();
    expect(await send(world, { type: "confirmPlan" })).toBe("The plan is closed");
    await send(world, { type: "openPlan", open: true });
    expect(look(world, "dock")).toMatchObject({ planning: true, planned: 0 });
    expect(look(world, "plan")).toMatchObject({ empty: true, unfit: true, problem: "Nothing is planned yet" });
    const shed = (x: number) => world.resource(Intake).take!({ kind: "structure", structure: "shed", position: [x, 300], heading: 0 });
    shed(-200);
    shed(-100);
    const seen = look(world, "plan")!;
    expect(seen).toMatchObject({ empty: false, problem: null, left: 500_000 - seen.cost });
    expect(seen.jobs.map(({ wrong }) => wrong)).toEqual(["", ""]);
    const map = latest(world, "planMap")!;
    expect(map.outlines.map(({ state }) => state)).toEqual(["planned", "planned"]);
    expect(latest(world, "planMap")).toBe(map);
    // On top of the other.
    shed(-100);
    expect(look(world, "plan")!.unfit).toBe(true);
    expect(latest(world, "planMap")!.outlines.some(({ state }) => state === "problem")).toBe(true);
    await send(world, { type: "undoPlan" });
    await send(world, { type: "unplan", items: seen.jobs[0]!.items });
    expect(look(world, "plan")!.jobs).toHaveLength(1);
    expect(await send(world, { type: "confirmPlan" })).toBeNull();
    const [site] = look(world, "projects")!;
    expect(site).toMatchObject({ progress: 0, waitsFor: null, refund: seen.cost / 2 });
    expect(latest(world, "planMap")!.outlines.map(({ state }) => state)).toEqual(["building"]);
    expect(await send(world, { type: "cancelProject", project: site!.id })).toBeNull();
    expect(look(world, "topBar")!.balance).toBe(500_000);
    expect(await send(world, { type: "cancelProject", project: site!.id })).toBe("It is finished");
});

test("what the build tools made is looked at once more, then stands, or is planned while the plan is open", async () => {
    const { world } = await farm();
    const square = (x: number, z: number, size: number): [number, number][] => [[x, z], [x + size, z], [x + size, z + size], [x, z + size]];
    const build = (drawn: Drawn) => send(world, { type: "build", drawn });
    const made: Drawn[] = [
        { kind: "field", points: square(-300, 400, 60) },
        { kind: "area", surface: "gravel", points: square(-200, 400, 20) },
        { kind: "barrier", type: "wood-fence", points: [[-300, 360], [-260, 360]] },
        { kind: "structure", structure: "shed", position: [-150, 410], heading: 0 },
        { kind: "plant", species: "oak", x: -120, z: 410, angle: 0, scale: 1 },
    ];
    const count = () => [Fields, Areas, Barriers, Planted].map((kind) => world.resource(kind as typeof Areas).list.length);
    const before = count();
    for (const drawn of made) expect(await build(drawn)).toBeNull();
    expect(count()).toEqual(before.map((n) => n + 1));
    expect(look(world, "newest", { kind: "area" })).toBe(world.resource(Areas).list.at(-1)!.id);
    // A gate goes in what is there by then.
    expect(await build({ kind: "gate", at: [-280, 360], slack: 0.5 })).toBeNull();
    expect(world.resource(Barriers).list.at(-1)!.gates).toHaveLength(1);
    // Whatever the page thought of it, the rules have the last word.
    expect(await build({ kind: "field", points: square(-300, 400, 1) })).toContain("small");
    expect(await build({ kind: "gate", at: [0, 900], slack: 0.5 })).toBe("Point at a hedge or fence");
    expect(await build({ kind: "structure", structure: "shed", position: [-150, 410], heading: 0 })).toBe("Overlaps another building");
    await send(world, { type: "undoPlant" });
    expect(world.resource(Planted).list).toHaveLength(before[3]!);

    world.resource(Intake).sandbox = false;
    await send(world, { type: "openPlan", open: true });
    expect(await build({ kind: "area", surface: "dirt", points: square(-200, 480, 20) })).toBeNull();
    expect(await build({ kind: "plant", species: "oak", x: -120, z: 490, angle: 0, scale: 1 })).toBeNull();
    expect(look(world, "dock")!.planned).toBe(2);
    expect(count()[1]).toBe(before[1]! + 1);
    // Only a plant is taken back this way.
    for (let i = 0; i < 2; i++) await send(world, { type: "undoPlant" });
    expect(look(world, "dock")!.planned).toBe(1);
});

test("another map is only made when its land is another, and is said to be there and finished", async () => {
    const { world } = await farm();
    const terrain = world.resource(Terrain);
    const { choice, there, finished } = look(world, "map")!;
    expect([there, finished]).toEqual([true, true]);
    await send(world, { type: "newMap", choice: { ...choice, trees: 0.9, difficulty: LEVELS.easy } });
    expect(look(world, "map")).toMatchObject({ choice: { trees: 0.9, difficulty: LEVELS.easy }, there: true, finished: true });
    expect(terrain.pendingAt).toBe(-1);
    await send(world, { type: "newMap", choice: { seed: choice.seed + 1 } });
    expect(look(world, "map")).toMatchObject({ choice: { seed: choice.seed + 1, size: choice.size, trees: 0.9 }, there: false, finished: false });
});

test("what a game starts with is taken up before the rules make the map", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        connect(world, inProcess(world));
        const choice = { ...look(world, "map")!.choice, seed: 77, bushes: 0.1 };
        prepare(world, { choice, sandbox: true, budget: 8, countryside: true });
        expect(look(world, "map")!.choice).toEqual(choice);
        expect(look(world, "topBar")!.sandbox).toBe(true);
        expect(world.resource(Clock).budget).toBe(8);
        expect(world.resource(Terrain).pendingAt).toBe(-1);
    } finally {
        app.dispose();
    }
});

test("what is gone, or is something else, is said to be gone and shows nothing", async () => {
    const { world, market, house } = await farm();
    expect(await send(world, { type: "sell", market: house, good: "rye", amount: 5 })).toBe("It is no longer there");
    expect(look(world, "market", { id: house, good: null })).toBeNull();
    expect(look(world, "housing", { id: market })).toBeNull();
});

/** Where something holds more than numbers, text, lists and plain objects. */
function notPlain(value: unknown, at: string): string[] {
    if (value === null || typeof value !== "object") return typeof value === "function" || typeof value === "symbol" ? [at] : [];
    // Numbers in a row are copied as they are.
    if (ArrayBuffer.isView(value)) return [];
    if (Array.isArray(value)) return value.flatMap((v, i) => notPlain(v, `${at}[${i}]`));
    return Object.getPrototypeOf(value) === Object.prototype ? Object.entries(value).flatMap(([key, v]) => notPlain(v, `${at}.${key}`)) : [at];
}

test("every panel gets plain data, with nothing of the rules in it", async () => {
    const { sim, world, market, house, seed } = await farm();
    await send(world, { type: "hire", house, kind: "permanent" });
    const { barn, machines, buildings } = sim.farm({ machines: [UtilityTractor], buildings: ["grain-mill", "pigsty", "manure-store", "sprinkler", "flat-storage"] });
    const [mill, pigs, heap, sprinkler, flatStorage] = buildings.map(({ id }) => ({ id }));
    const [tractor] = machines;
    const laid = lay(world);
    world.resource(Land).plots.push({ id: 1, points: [[400, 400], [500, 400], [500, 500], [400, 500]], usable: 10_000, price: 1, owner: 0 } as Plot);
    world.resource(Weather).on = true;
    const land = sim.field([[-60, -300], [60, -300], [60, -200], [-60, -200]]);
    tractor!.drive([{ x: 0, z: 20, why: "Leave" }]);
    await send(world, { type: "openPlan", open: true });
    Object.assign(world.resource(Auctions), { coming: { plot: 1, seller: 1, at: today(world) + 1, attending: true }, live: makeAuction({ id: 1, price: 1 }, 1, [], () => 0) });
    await send(world, { type: "debug", ask: 1, name: "stats", args: [], subject: { field: 0, building: 0, at: [0, 0], pointed: false } });
    const subjects: Partial<Record<PanelName, object>> = {
        market: { id: market, good: null }, supplies: { id: seed, good: null, amount: 1 }, housing: { id: house }, machine: { id: tractor!.id },
        building: mill, production: mill, barn: { ...pigs, count: Infinity }, manure: heap, water: sprinkler, parking: { id: barn.id }, flatStorage, shop: { model: tractor!.model, bay: { parking: barn.id, bay: 0 } },
        field: { id: land.id, crop: null }, sample: { plot: 1 }, land: { since: "" }, plot: { id: 1 }, planMap: { since: "" }, earthworks: { since: "" }, newest: { kind: "field" }, mapWorth: { since: "" }, soil: { since: "" }, network: { since: "" }, bounds: { since: "" }, debugReply: { ask: 1 }, contracts: { state: "offered" },
        loanOffers: { purchase: { what: "plan" }, every: 3 }, road: { id: laid.road }, area: { id: laid.area }, barrier: { id: laid.barrier },
    };
    for (const [name, panel] of Object.entries(PANELS)) {
        // As the rules give it, before it is copied.
        const data = (panel as (world: World, subject?: object) => unknown)(world, subjects[name as PanelName]);
        expect(data, `${name} shows nothing here: give it something to look at`).not.toBeNull();
        expect(notPlain(data, name)).toEqual([]);
    }
});

test("the ground is shaped a stroke at a time, by a brush no larger than there is", async () => {
    const { world } = await farm();
    const map = world.resource(Terrain).map!;
    const { settled } = world.resource(Terrain);
    const [near, far] = [heightAt(map, 0, 0), heightAt(map, 900, 0)];
    const stroke = { type: "shapeGround", tool: "raise", at: [0, 0], brush: { radius: 1e6, strength: 1 }, seconds: 0.1 } as const;
    expect(await send(world, { ...stroke, lower: false })).toBeNull();
    const raised = heightAt(map, 0, 0);
    expect(raised).toBeGreaterThan(near);
    expect(heightAt(map, 900, 0)).toBe(far);
    await send(world, { ...stroke, lower: true });
    expect(heightAt(map, 0, 0)).toBeLessThan(raised);
    // The rest of the game sees the new ground once the stroke is over.
    expect(world.resource(Terrain).settled).toBe(settled);
    await send(world, { type: "endShaping" });
    expect(world.resource(Terrain).settled).toBeGreaterThan(settled);
});
