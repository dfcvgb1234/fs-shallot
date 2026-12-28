import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { Transform, type World } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Areas } from "../src/areas";
import { Barriers } from "../src/barriers";
import { brushStroke, Build, endStroke, leavePlanning, setTool } from "../src/build";
import { Clock, MONTH } from "../src/economy/clock";
import { priceNow, setSellOrder } from "../src/economy/market";
import { makeOffer } from "../src/economy/credit";
import { buyOnLoan, Loans } from "../src/economy/loans";
import { Money } from "../src/economy/money";
import { earthworksPrice, STARTING_MONEY, STRUCTURE_PRICES, VEHICLE_PRICES } from "../src/economy/prices";
import { Fields, setCrop } from "../src/fields";
import { harvestStatus, startHarvest } from "../src/fields/harvest";
import { tillStatus } from "../src/fields/tillage";
import { GamePlugin } from "../src/game";
import { onTheWay } from "../src/haul";
import {
    cancelProject,
    confirmPlan,
    confirmProblem,
    discardPlan,
    planCost,
    planJobs,
    Planning,
    planSurface,
    removeItems,
    setPlanning,
    undoPlan,
} from "../src/planning";
import { Intake } from "../src/planning/intake";
import { confirmRemoval } from "../src/removal";
import { Roads } from "../src/roads";
import { deleteStructure, Market, orderProblem, orderVehicle, placementProblem, Silo, type StructureKind, Structures, VehicleBarn } from "../src/structures";
import { DEFAULT_SETTINGS, heightAt, PRESETS, regenerate, shownMap, Terrain } from "../src/terrain";
import { CombineHarvester, FourFurrowPlough, GrainTrailer, GrainTruck, removeVehicle, SmallSeedDrill, UtilityTractor, Vehicles } from "../src/vehicles";
import { clearPlants, Planted, Vegetation } from "../src/vegetation";
import { withoutWeather } from "../src/weather";
import { buyVehicle, placeSpaceNear } from "../src/sim/places";
import { structureView } from "../src/view/structures";
import { drawn, restDrawing } from "./picture";
import { addAreaCorner, finishArea } from "../src/areas/draft";
import { addBarrierPoint, finishBarrier, placeGate } from "../src/barriers/draft";
import { addCorner, finishField } from "../src/fields/draft";
import { addRoadPoint, finishRoad } from "../src/roads/draft";
import { moveGhost, placeStructure, Placing } from "../src/structures/placing";
import { plantAt } from "../src/vegetation/planting";
import { rulesOf } from "../src/protocol/local";

// Planning, paying, waiting and selling, in the full game with its own clock.
// Run by path: `bun test ./tests/economy.node.ts`.
setDefaultTimeout(TIMEOUT.node * 3);
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    rules = rulesOf(app.world);
    restDrawing(app.world);
    withoutWeather(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
});
afterAll(() => app?.dispose());

const money = () => rules.resource(Money).balance;
const planning = () => rules.resource(Planning);
const real = (x: number, z: number) => heightAt(rules.resource(Terrain).map!, x, z);
const shown = (x: number, z: number) => heightAt(shownMap(rules)!, x, z);
const structures = <T>(Type: new () => T) => rules.resource(Structures).list.filter((s): s is T & typeof s => s instanceof Type);

/** Let game time pass, half a minute of it a frame. */
function pass(months: number, until: () => boolean = () => false): void {
    const clock = rules.resource(Clock);
    const end = clock.elapsed + months * MONTH;
    while (clock.elapsed < end - 1e-6 && !until()) {
        clock.skip = Math.min(30, end - clock.elapsed);
        app.world.step(1 / 60);
    }
}

/** Put a building at a point with its tool, as a click would. A frame later the page has it on its map, and what comes next is fit in with it. */
function place(kind: StructureKind, x: number, z: number, heading = 0): void {
    const { world } = app;
    setTool(world, kind);
    world.resource(Placing).heading = heading;
    moveGhost(world, [x, z]);
    expect(world.resource(Placing).problem).toBe("");
    placeStructure(world);
    setTool(world, null);
    world.step(0);
}

function road(...points: [number, number][]): void {
    setTool(app.world, "dirt-road");
    for (const [x, z] of points) addRoadPoint(app.world, x, z);
    finishRoad(app.world);
    setTool(app.world, null);
    app.world.step(0);
}

/** Level the ground around a point with the brush, as one stroke. */
function level(x: number, z: number, radius: number): void {
    const { world } = app;
    setTool(world, "flatten");
    world.resource(Build).brush.radius = radius;
    for (let i = 0; i < 40; i++) brushStroke(world, [x, z], 0.1);
    endStroke(world);
    setTool(world, null);
    world.step(0);
}

test("taking up a tool opens the plan; strokes show on the planned ground only, and cost by the earth moved", () => {
    const { world } = app;
    expect(money()).toBe(STARTING_MONEY);
    expect(planning().active).toBe(false);
    setTool(world, "raise");
    expect(planning().active).toBe(true);
    const before = real(0, 0);
    world.resource(Build).brush.radius = 20;
    for (let i = 0; i < 10; i++) brushStroke(world, [0, 0], 0.1);
    endStroke(world);
    world.step(1 / 60);
    expect(shown(0, 0)).toBeGreaterThan(before + 1);
    expect(real(0, 0)).toBe(before);
    const [job] = planJobs(rules);
    expect(job!.label).toBe("Earthworks");
    const volume = job!.price.cost / 4;
    expect(volume).toBeGreaterThan(200);
    expect(job!.price.months).toBeCloseTo(earthworksPrice(volume).months, 3);
    // Taking the hill down again leaves little to pay for.
    for (let i = 0; i < 10; i++) brushStroke(world, [0, 0], 0.1, true);
    endStroke(world);
    expect(planCost(rules)).toBeLessThan(job!.price.cost * 0.25);
    undoPlan(rules);
    expect(planCost(rules)).toBe(job!.price.cost);
    undoPlan(rules);
    expect(planJobs(rules)).toHaveLength(0);
    expect(shown(0, 0)).toBeCloseTo(before, 4);
    // Closed, the real ground shows; the plan is there again when it opens.
    level(0, 0, 25);
    leavePlanning(world);
    expect(world.resource(Build).tool).toBeNull();
    expect(rules.resource(Terrain).shown).toBeNull();
    setPlanning(rules, true);
    expect(planJobs(rules)).toHaveLength(1);
    expect(money()).toBe(STARTING_MONEY);
    discardPlan(rules);
});

test("a plan of things that build on each other is paid at once and built in order, over months", () => {
    const { world } = app;
    level(0, 0, 40);
    place("vehicle-barn", 0, 0);
    road([-60, 30], [60, 30]);
    road([0, 90], [0, 31]);
    const jobs = planJobs(rules);
    expect(jobs.map((j) => j.label)).toEqual(["Earthworks", "Vehicle barn", "Dirt road", "Dirt road"]);
    // Nothing is there yet but in the plan, and later things fit in with it.
    expect(structures(VehicleBarn)).toHaveLength(0);
    expect(rules.resource(Roads).graph.roads.size).toBe(0);
    setTool(world, "shed");
    for (const [z, problem] of [[0, "Overlaps another building"], [30, "Overlaps a road"]] as const) {
        moveGhost(world, [2, z]);
        expect(world.resource(Placing).problem).toBe(problem);
    }
    setTool(world, null);
    world.step(1 / 60);

    const cost = planCost(rules);
    const planned = shown(20, 5);
    expect(confirmProblem(rules)).toBeNull();
    expect(confirmPlan(rules)).toBe(true);
    leavePlanning(world);
    expect(money()).toBe(STARTING_MONEY - cost);
    const barn = structures(VehicleBarn)[0]!;
    expect(barn.construction).toBe(0);
    const [earth, site, main, side] = planning().projects;
    expect(site!.after).toEqual([earth!.id]);
    expect(main!.after).toEqual([earth!.id]);
    expect(side!.after).toContain(main!.id);

    // Paused, nothing moves.
    rules.resource(Clock).paused = true;
    for (let i = 0; i < 20; i++) world.step(0.1);
    expect(earth!.progress).toBe(0);
    rules.resource(Clock).paused = false;

    const start = rules.resource(Clock).elapsed;
    pass(earth!.price.months / 2);
    expect(earth!.progress).toBeCloseTo(0.5, 1);
    expect(site!.progress).toBe(0);
    pass(8, () => !planning().projects.includes(earth!));
    expect(real(20, 5)).toBeCloseTo(planned, 2);
    // Vehicles can be ordered already.
    expect(orderProblem(rules, CombineHarvester)).toBeNull();
    pass(STRUCTURE_PRICES["vehicle-barn"].months / 2);
    expect(barn.construction).toBeCloseTo(0.5, 1);
    // Half of it stands; the rest waits out of sight.
    const { y } = world.storage(Transform).translation;
    const hidden = structureView(world, drawn(world, barn)).entities.filter((e) => y.get(e) < -1000).length;
    expect(hidden).toBeGreaterThan(2);
    expect(hidden).toBeLessThan(structureView(world, drawn(world, barn)).entities.length - 2);
    pass(8, () => planning().projects.length === 0);
    const months = (rules.resource(Clock).elapsed - start) / MONTH;
    expect(months).toBeCloseTo(earth!.price.months + STRUCTURE_PRICES["vehicle-barn"].months, 1);
    expect(barn.construction).toBeNull();
    expect(structureView(world, drawn(world, barn)).entities.every((e) => y.get(e) > -1000)).toBe(true);
    // The side road joined the one it was drawn to: a node with three edges.
    const { graph } = rules.resource(Roads);
    expect(graph.roads.size).toBe(2);
    expect([...graph.nodes.keys()].some((id) => graph.edgesAt(id).length === 3)).toBe(true);
});

test("a plan that costs too much, or no longer fits, can't be confirmed", () => {
    const { world } = app;
    const had = money();
    const row = [-120, -90, -60].map((x) => [x, -90] as const);
    for (const [x, z] of row) place("farmhouse", x, z);
    rules.resource(Money).balance = STRUCTURE_PRICES.farmhouse.cost * 2;
    expect(confirmProblem(rules)).toContain("short");
    expect(confirmPlan(rules)).toBe(false);
    expect(money()).toBe(STRUCTURE_PRICES.farmhouse.cost * 2);
    rules.resource(Money).balance = had;
    expect(confirmProblem(rules)).toBeNull();
    // Dig the ground away under one of them.
    setTool(world, "raise");
    world.resource(Build).brush.radius = 12;
    for (let i = 0; i < 30; i++) brushStroke(world, [row[0]![0] + 7, row[0]![1]], 0.1);
    endStroke(world);
    world.step(0);
    expect(confirmProblem(rules)).toContain("doesn't fit");
    const [house] = planning().items;
    expect(house!.problem).toContain("steep");
    undoPlan(rules);
    expect(confirmProblem(rules)).toBeNull();
    removeItems(rules, [house!]);
    expect(planJobs(rules)).toHaveLength(2);
    discardPlan(rules);
    leavePlanning(world);
    expect(money()).toBe(had);
});

test("everything else that can be drawn is planned too, and stands when it is done", () => {
    const { world } = app;
    setTool(world, "field");
    for (const [x, z] of [[-35, -80], [35, -80], [35, -20], [-35, -20]] as const) addCorner(world, x, z);
    finishField(world);
    setTool(world, "gravel");
    for (const [x, z] of [[60, 40], [80, 40], [80, 60], [60, 60]] as const) addAreaCorner(world, x, z);
    finishArea(world);
    world.step(0);
    setTool(world, "wood-fence");
    for (const [x, z] of [[60, 70], [90, 70]] as const) addBarrierPoint(world, x, z);
    finishBarrier(world);
    world.step(0);
    setTool(world, "gate");
    placeGate(world, 75, 70);
    setTool(world, "birch");
    plantAt(world, 70, 80);
    plantAt(world, 76, 80);
    setTool(world, "clear-plants");
    clearPlants(rules, [-150, 150], 40);
    clearPlants(rules, [-150, 150], 40);
    setTool(world, null);
    // A field is made by a tractor and a plough, so they have to be there first.
    expect(confirmProblem(rules)).toBe("A field has to be ploughed. Buy a tractor and a plough in the shop");
    expect(confirmPlan(rules)).toBe(false);
    const spaces = [UtilityTractor, FourFurrowPlough].map((Model) => {
        const space = placeSpaceNear(rules, [0, -50], 110);
        rules.resource(Intake).sandbox = true;
        buyVehicle(rules, space, Model);
        rules.resource(Intake).sandbox = false;
        if (Model === UtilityTractor) expect(confirmProblem(rules)).toBe("A field has to be ploughed. Buy a plough in the shop");
        return space;
    });
    expect(confirmProblem(rules)).toBeNull();
    const labels = planJobs(rules).map((j) => j.label);
    expect(planJobs(rules)[0]!.price).toEqual({ cost: 0, months: 0 });
    expect(labels).toEqual(["Field", "Gravel", "Wooden fence", "Gate", "Planting", ...(planning().items.some((i) => i.spec.kind === "clear") ? ["Clearing"] : [])]);
    const cleared = planJobs(rules).find((j) => j.label === "Clearing");
    const had = money();
    const cost = planCost(rules);
    expect(confirmPlan(rules)).toBe(true);
    leavePlanning(world);
    expect(money()).toBe(had - cost);
    // The outline is there at once, but the ground is still to be ploughed.
    const [field] = rules.resource(Fields).list;
    expect(field!.soil).toBe("unbroken");
    expect(tillStatus(rules, field!.id)).toMatchObject({ state: "fetching", category: "plough" });
    pass(2, () => planning().projects.length === 0);
    pass(4, () => field!.soil === "worked");
    expect(field!).toMatchObject({ soil: "worked", workedBy: "plough" });
    pass(2, () => rules.resource(Vehicles).list.every((v) => !v.task));
    // The machines go again: the tests below buy their own.
    for (const space of spaces) {
        removeVehicle(rules, space.bays[0]!);
        deleteStructure(rules, space.id);
    }
    expect(rules.resource(Areas).list.map((a) => a.surface)).toEqual(["gravel"]);
    expect(rules.resource(Barriers).list[0]!.gates).toHaveLength(1);
    expect(rules.resource(Planted).list).toHaveLength(2);
    expect(rules.resource(Vegetation).cleared.size).toBe(cleared && cleared.work.kind === "clear" ? cleared.work.plants.size : 0);
    // Another surface for the area is work as well.
    const [area] = rules.resource(Areas).list;
    planSurface(rules, area!.id, "asphalt");
    expect(area!.surface).toBe("gravel");
    expect(planJobs(rules).map((j) => j.price.cost)).toEqual([20 * 400]);
    planSurface(rules, area!.id, "gravel");
    expect(planJobs(rules)).toHaveLength(0);
    leavePlanning(world);
});

test("stopping work pays back what isn't done", () => {
    const { world } = app;
    const had = money();
    place("shed", 60, -60);
    expect(confirmPlan(rules)).toBe(true);
    leavePlanning(world);
    pass(0.5);
    const [project] = planning().projects;
    cancelProject(rules, project!.id);
    expect(planning().projects).toHaveLength(0);
    expect(rules.resource(Structures).list.some((s) => s.kind === "shed")).toBe(false);
    expect(money()).toBeGreaterThan(had - STRUCTURE_PRICES.shed.cost * 0.52);
    expect(money()).toBeLessThan(had - STRUCTURE_PRICES.shed.cost * 0.48);
    // Pulling the site down does the same.
    world.step(0);
    const now = money();
    place("shed", 60, -60);
    confirmPlan(rules);
    leavePlanning(world);
    deleteStructure(rules, rules.resource(Structures).list.at(-1)!.id);
    world.step(0.1);
    expect(planning().projects).toHaveLength(0);
    expect(money()).toBe(now);
});

test("vehicles are paid when ordered, keep their bay, and come after months", () => {
    const { world } = app;
    rules.resource(Money).balance = 400_000;
    const [barn] = structures(VehicleBarn);
    for (const [bay, Model] of [CombineHarvester, UtilityTractor, GrainTrailer].entries())
        expect(orderVehicle(rules, Model, { parking: barn!, bay })).toEqual({ parking: barn!, bay });
    expect(orderProblem(rules, GrainTruck, { parking: barn!, bay: 1 })).toBe("That space is taken");
    const { harvester, tractor, trailer, truck } = VEHICLE_PRICES;
    expect(money()).toBe(400_000 - harvester.cost - tractor.cost - trailer.cost);
    expect(barn!.freeBay()).toBe(3);
    expect(barn!.bays.every((bay) => bay === null)).toBe(true);
    // The credit line alone is too short for it.
    rules.resource(Money).balance = 0;
    expect(rules.resource(Money).credit()).toBeLessThan(truck.cost);
    expect(orderVehicle(rules, GrainTruck)).toBeNull();
    pass(Math.max(tractor.months, trailer.months) + 0.1);
    expect(barn!.bays[1]).toBeInstanceOf(UtilityTractor);
    expect(barn!.bays[2]).toBeInstanceOf(GrainTrailer);
    expect(barn!.bays[0]).toBeNull();
    pass(1);
    expect(barn!.bays[0]).toBeInstanceOf(CombineHarvester);
});

test("wheat goes from the field to the silo and to the market, and every liter is paid for", () => {
    const { world } = app;
    rules.resource(Money).balance = 400_000;
    /** The first spot around a point where a building can stand with room to reverse up to it. */
    const spot = (kind: "silo" | "market", x: number, z: number) => {
        setTool(world, kind);
        for (let r = 0; r < 200; r += 10)
            for (let a = 0; a < 12; a++) {
                const at: [number, number] = [x + Math.sin(a / 6 * Math.PI) * r, z + Math.cos(a / 6 * Math.PI) * r];
                moveGhost(world, at);
                const ghost = world.resource(Placing).ghost!;
                const front = [20, 35].map((d) => ghost.toWorld(0, d));
                if (world.resource(Placing).problem || front.some((p) => rules.resource(Structures).list.some((s) => s.contains(...p, 8)))) continue;
                placeStructure(world);
                setTool(world, null);
                return;
            }
        throw new Error(`no place for a ${kind}`);
    };
    spot("silo", -90, 60);
    spot("market", 160, 120);
    expect(planCost(rules)).toBe(STRUCTURE_PRICES.silo.cost);
    expect(confirmPlan(rules)).toBe(true);
    leavePlanning(world);
    // A market is somebody else's: it is simply there.
    const [market] = structures(Market);
    expect(market!.construction).toBeNull();
    pass(2.1);
    const [silo] = structures(Silo);
    expect(silo!.construction).toBeNull();
    expect(placementProblem(rules, silo!)).toBeNull();

    const [field] = rules.resource(Fields).list;
    setCrop(rules, field!.id, "wheat");
    world.step(1 / 60);
    // Vehicles go on working while a plan is open.
    expect(startHarvest(rules, field!.id)).toBe(true);
    setPlanning(rules, true);
    const combine = structures(VehicleBarn)[0]!.bays[0]!;
    const from = [...combine.position];
    pass(0.2);
    expect(Math.hypot(combine.position[0] - from[0]!, combine.position[1] - from[1]!)).toBeGreaterThan(20);
    leavePlanning(world);
    pass(20, () => harvestStatus(rules, field!.id).state === "done" && silo!.grain > 3000 && silo!.heap === 0);
    const harvested = silo!.grain;
    expect(harvested).toBeGreaterThan(3000);

    // Two loads' worth in store, and an order for less than that.
    silo!.grain = 20_000;
    setSellOrder(rules, market!, "wheat", 15_000);
    const before = money();
    const price = priceNow(rules, market!.trade.wheat);
    pass(10, () => onTheWay(rules, market!, "wheat") > 0);
    expect(onTheWay(rules, market!, "wheat")).toBeLessThanOrEqual(15_000);
    const bed = () => (structures(VehicleBarn)[0]!.bays[2] as GrainTrailer).bed;
    pass(10, () => bed().load > 4000);
    pass(10, () => bed().tip > 0.6);
    pass(20, () => market!.trade.wheat.order === null && onTheWay(rules, market!, "wheat") === 0 && market!.heap === 0 && market!.trade.wheat.unpaid === 0);
    expect(market!.trade.wheat.bought).toBeCloseTo(15_000, 0);
    expect(silo!.grain).toBeCloseTo(5_000, 0);
    expect(money() - before).toBeCloseTo(market!.trade.wheat.paid, 3);
    expect(market!.trade.wheat.paid / 15).toBeLessThan(price * 1.1);
    expect(market!.trade.wheat.paid / 15).toBeGreaterThan(price * 0.7);
    expect(market!.trade.wheat.glut).toBeGreaterThan(0.02);

    // Kept selling, it takes what comes, and stops when told to.
    silo!.grain = 14_000;
    setSellOrder(rules, market!, "wheat", Infinity);
    pass(20, () => market!.trade.wheat.bought > 24_000);
    expect(market!.trade.wheat.order).not.toBeNull();
    setSellOrder(rules, market!, "wheat", 0);
    pass(10, () => onTheWay(rules, market!, "wheat") === 0 && market!.heap === 0);
    // A market pulled down with a load on its way: the grain goes back to the silo.
    silo!.grain = 10_000;
    setSellOrder(rules, market!, "wheat", Infinity);
    pass(20, () => bed().load > 9000 && structures(VehicleBarn)[0]!.bays[1]!.task!.startsWith("Taking"));
    deleteStructure(rules, market!.id);
    pass(20, () => bed().load === 0 && silo!.heap === 0 && !structures(VehicleBarn)[0]!.bays[1]!.task);
    expect(silo!.grain).toBeCloseTo(10_000, 0);
});

test("a plan built on a loan leaves the money alone, and stopping it pays the loan down", () => {
    const { world } = app;
    const loans = rules.resource(Loans);
    rules.resource(Money).balance = 400_000;
    setPlanning(rules, true);
    place("shed", 60, -60);
    const cost = planCost(rules);
    expect(buyOnLoan(rules, makeOffer("property", cost, 5, 1, loans.score), "the shed", (loan) => confirmPlan(rules, loan))).toBe(true);
    leavePlanning(world);
    expect(money()).toBe(400_000);
    const [loan] = loans.list;
    const [project] = planning().projects;
    expect([loan!.owed, project!.loan, project!.structure!.loan]).toEqual([cost, loan!.id, loan!.id]);
    pass(0.5);
    cancelProject(rules, project!.id);
    expect(money()).toBe(400_000);
    expect(loan!.owed).toBeCloseTo(cost / 2, -2);
    loans.list = [];
});

test("deleting takes a second press, soon after the first and for the same thing", () => {
    const { world } = app;
    expect(confirmRemoval(world, "a")).toBe(false);
    expect(confirmRemoval(world, "b")).toBe(false);
    expect(confirmRemoval(world, "b")).toBe(true);
    expect(confirmRemoval(world, "b")).toBe(false);
    for (let i = 0; i < 60; i++) world.step(0.1);
    expect(confirmRemoval(world, "b")).toBe(false);
});

test("a vehicle ordered while its barn is being built arrives once that stands", () => {
    const { world } = app;
    const had = money();
    rules.resource(Money).balance = 1_000_000;
    const before = new Set(structures(VehicleBarn));
    level(-160, 160, 40);
    place("vehicle-barn", -160, 160);
    expect(confirmPlan(rules)).toBe(true);
    leavePlanning(world);
    const barn = structures(VehicleBarn).find((b) => !before.has(b))!;
    expect(orderVehicle(rules, SmallSeedDrill, { parking: barn, bay: 0 })).not.toBeNull();
    expect(VEHICLE_PRICES.drill.months).toBeLessThan(STRUCTURE_PRICES["vehicle-barn"].months);
    // The ground is leveled first, then the barn goes up.
    pass(VEHICLE_PRICES.drill.months + 0.3);
    expect(barn.construction).not.toBeNull();
    expect(barn.bays.every((bay) => bay === null)).toBe(true);
    pass(8, () => barn.construction === null);
    world.step(1 / 60);
    expect(barn.bays[0]!.category).toBe("drill");
    deleteStructure(rules, barn.id);
    rules.resource(Money).balance = had;
});

test("a new seed drops planned earthworks and pays back those under way", () => {
    const { world } = app;
    const had = money();
    level(100, -100, 30);
    expect(confirmPlan(rules)).toBe(true);
    level(-150, -100, 30);
    expect(planJobs(rules)).toHaveLength(1);
    expect(money()).toBeLessThan(had);
    regenerate(rules, { seed: 77 });
    world.step(1 / 60);
    expect(planJobs(rules)).toHaveLength(0);
    expect(planning().projects).toHaveLength(0);
    expect(money()).toBeCloseTo(had, -1);
    expect(shown(100, -100)).toBe(real(100, -100));
    leavePlanning(world);
});
