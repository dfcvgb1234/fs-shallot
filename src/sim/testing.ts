import { createApp, type World } from "@dylanebert/shallot";
import { bareMap } from "../bench/farms";
import { Countryside } from "../countryside";
import { Clock, MONTH, nextMonth, today } from "../economy/clock";
import { setSellOrder } from "../economy/market";
import { Money } from "../economy/money";
import { createField, type Crop, type Field, Fields, setCrop } from "../fields";
import { baleProblem, startBaling } from "../fields/baling";
import type { Point2 } from "../fields/geometry";
import { harvestProblem, startHarvest } from "../fields/harvest";
import { irrigateProblem, startIrrigation } from "../fields/irrigation";
import { mowingProblem, startMowing } from "../fields/mowing";
import { assignRotation, createRotation, type Step } from "../fields/rotation";
import { sowProblem, startSowing } from "../fields/sowing";
import { startTilling, tillProblem } from "../fields/tillage";
import { startTreatment, treatProblem } from "../fields/treatment";
import type { Good, MarketGood } from "../goods";
import { Intake } from "../planning/intake";
import { buyVehicle, Market, type Model, stockOf, type Structure, type StructureKind, Structures, type SupplyStore, type VehicleBarn } from "../structures";
import { DEFAULT_SETTINGS, generateHeightmap, type Heightmap, PRESETS, regenerate, Terrain, type TerrainSettings } from "../terrain";
import { type TillageCategory, type Treatment, type Vehicle, Vehicles } from "../vehicles";
import { withoutWeather } from "../weather";
import { SimPlugin } from ".";
import { setMonth } from "./dates";
import { hashSim } from "./hash";
import { placeBarnNear, placeNear, placeSpaceNear, placeSupplies, staff } from "./places";

/**
 * Runs the rules of the game without a picture, for checks and for tools/sim.ts:
 *
 *     const sim = await createSim({ month: 6 });
 *     const field = sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]], { crop: "wheat" });
 *     sim.farm({ machines: [CombineHarvester, GrainTruck], buildings: ["silo"], workers: 4 });
 *     sim.send({ type: "harvest", field: field.id });
 *     sim.until(() => sim.stock("wheat") > 0);
 */

export interface SimOptions {
    seed?: number;
    /** one of the kinds of land in the menu */
    preset?: string;
    /** what else is different about the land */
    land?: Partial<TerrainSettings>;
    /** month of the year it starts in, 0 = January; February without it, as in the game */
    month?: number;
    /** whether it rains, which stops harvests and changes yields */
    weather?: boolean;
    /** whether the map comes with roads, markets and neighbours of its own */
    countryside?: boolean;
    money?: number;
    /** everything is built and delivered at once and for free */
    sandbox?: boolean;
}

/** What a player can order. */
export type Command =
    | { type: "harvest" | "mow" | "bale" | "irrigate"; field: number }
    | { type: "sow"; field: number; crop: Crop }
    | { type: "till"; field: number; tool: TillageCategory }
    | { type: "treat"; field: number; treatment: Treatment }
    | { type: "rotate"; fields: number[]; steps: Step[] }
    | { type: "sell"; good: MarketGood; amount: number };

/** The first reason something can't be done, or null once it was. */
const attempt = (problem: string | null, start: () => boolean): string | null => problem ?? (start() ? null : "It can't be done now");

function order(world: World, command: Command): string | null {
    switch (command.type) {
        case "harvest":
            return attempt(harvestProblem(world, command.field), () => startHarvest(world, command.field));
        case "mow":
            return attempt(mowingProblem(world, command.field), () => startMowing(world, command.field));
        case "bale":
            return attempt(baleProblem(world, command.field), () => startBaling(world, command.field));
        case "irrigate":
            return attempt(irrigateProblem(world, command.field), () => startIrrigation(world, command.field));
        case "sow":
            return attempt(sowProblem(world, command.field, command.crop), () => startSowing(world, command.field, command.crop));
        case "till":
            return attempt(tillProblem(world, command.field, command.tool), () => startTilling(world, command.field, command.tool));
        case "treat":
            return attempt(treatProblem(world, command.field, command.treatment), () => startTreatment(world, command.field, command.treatment));
        case "rotate":
            assignRotation(world, command.fields, createRotation(world, command.steps).id);
            return null;
        case "sell": {
            const market = world.resource(Structures).list.find((s): s is Market => s instanceof Market && s.construction === null);
            if (!market) return "There is no market";
            setSellOrder(world, market, command.good, command.amount);
            return null;
        }
    }
}

export interface FarmOptions {
    /** meters from the middle that the buildings keep clear */
    around?: number;
    near?: Point2;
    /** each gets a place in the barn, or a space of its own when that is full */
    machines?: readonly Model[];
    buildings?: readonly StructureKind[];
    /** stores of supplies, and what is in them */
    supplies?: Partial<Record<SupplyStore["kind"], Partial<Record<Good, number>>>>;
    workers?: number;
}

const made = new Map<string, Heightmap>();

/** A map, a copy of the one made before if there is one: that takes most of the time a sim needs to start. */
function remembered(settings: TerrainSettings): Heightmap {
    const key = JSON.stringify(settings);
    let map = made.get(key);
    if (!map) made.set(key, (map = generateHeightmap({ ...settings })));
    return { ...map, settings: { ...map.settings }, heights: map.heights.slice(), waterDistance: map.waterDistance.slice() };
}

export class Sim {
    readonly world: World;
    private readonly close: () => void;

    constructor(world: World, close: () => void = () => {}) {
        this.world = world;
        this.close = close;
    }

    /** Make the map, and set the date and the money. */
    start({ seed = 1234, preset = "Farmland", land, month, weather = false, countryside = false, money, sandbox }: SimOptions = {}): this {
        const { world } = this;
        if (countryside) world.resource(Countryside).enabled = true;
        else bareMap(world);
        if (sandbox !== undefined) world.resource(Intake).sandbox = sandbox;
        if (!weather) withoutWeather(world);
        if (month !== undefined) setMonth(world, month, weather);
        if (!PRESETS[preset]) throw new Error(`no such land: ${preset}. There is ${Object.keys(PRESETS).join(", ")}`);
        regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS[preset], seed, ...land }, remembered);
        world.step(1 / 60);
        if (money !== undefined) world.resource(Money).balance = money;
        return this;
    }

    /** Make a field, with a ripe crop on it if one is given. */
    field(points: readonly Point2[], { crop = null, soil }: { crop?: Crop | null; soil?: Field["soil"] } = {}): Field {
        const field = createField(this.world, points, { soil });
        if (crop) setCrop(this.world, field.id, crop);
        this.world.step(1 / 60);
        return field;
    }

    /** Put up buildings around a place, and machines and workers in them, at once. */
    farm({ around = 90, near = [0, 0], machines = [], buildings = [], supplies = {}, workers = 0 }: FarmOptions): { barn: VehicleBarn; machines: Vehicle[]; buildings: Structure[] } {
        const { world } = this;
        const barn = placeBarnNear(world, near, around);
        const bought = machines.map((Model) => buyVehicle(world, barn, Model) ?? buyVehicle(world, placeSpaceNear(world, near, around + 10), Model)!);
        const built = buildings.map((kind) => placeNear(world, kind, near, barn, around));
        for (const [kind, stock] of Object.entries(supplies)) built.push(placeSupplies(world, kind as SupplyStore["kind"], stock, near, barn, around));
        if (workers) staff(world, workers);
        return { barn, machines: bought, buildings: built };
    }

    /** Give an order. Returns why it can't be, or null. */
    send(command: Command): string | null {
        return order(this.world, command);
    }

    /** Let game time pass, `stride` seconds of it a frame, until something is so; `each` looks at every frame. Returns the seconds it took. */
    until(done: () => boolean, { limit = MONTH * 3, stride = 1, each }: { limit?: number; stride?: number; each?: () => void } = {}): number {
        const clock = this.world.resource(Clock);
        let seconds = 0;
        for (; !done(); seconds += stride) {
            if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${this.vehicles.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
            clock.skip = stride;
            this.world.step(1 / 60);
            each?.();
        }
        return seconds;
    }

    /** Let so many seconds of game time pass, to the nearest tick. */
    run(seconds: number, stride = 10): void {
        const clock = this.world.resource(Clock);
        const end = clock.elapsed + seconds;
        while (clock.elapsed < end - 1e-6) {
            clock.skip = Math.min(stride, end - clock.elapsed);
            this.world.step(1 / 60);
        }
    }

    /** Jump to the next start of a month of the year (0 = January) at once: for when nothing is driving. */
    goTo(month: number): void {
        const now = today(this.world);
        this.world.resource(Clock).elapsed += (nextMonth(now, month) - now) * MONTH + 1;
        this.world.step(1 / 60);
    }

    get map(): Heightmap {
        return this.world.resource(Terrain).map!;
    }

    get vehicles(): Vehicle[] {
        return this.world.resource(Vehicles).list;
    }

    /** Whether every machine is parked. */
    get idle(): boolean {
        return this.vehicles.every((v) => !v.task);
    }

    /** What there is of a good in all stores of the farm. */
    stock(good: Good): number {
        return stockOf(this.world, good);
    }

    get money(): number {
        return this.world.resource(Money).balance;
    }

    /** How the farm is doing, as plain data. */
    report() {
        const fields = this.world.resource(Fields).list.filter((f) => !f.owner);
        return {
            month: today(this.world),
            money: this.money,
            fields: fields.length,
            growing: fields.filter((f) => f.crop).length,
            machines: this.vehicles.length,
            busy: this.vehicles.filter((v) => v.task).length,
            driven: this.vehicles.reduce((sum, v) => sum + v.odometer, 0),
        };
    }

    /** One hash for each part of the game: two runs that went the same have the same. */
    hash() {
        return hashSim(this.world);
    }

    dispose(): void {
        this.close();
    }
}

/** The rules of the game alone, on a map of its own. `dispose` it when done. */
export async function createSim(options: SimOptions = {}): Promise<Sim> {
    const app = await createApp({ defaults: false, plugins: [SimPlugin] });
    return new Sim(app.world, () => app.dispose()).start(options);
}
