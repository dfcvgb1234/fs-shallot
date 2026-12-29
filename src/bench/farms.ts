import type { Plugin, World } from "@dylanebert/shallot";
import { fillBarn, AnimalBarn } from "../animals";
import { Countryside, startFrom } from "../countryside";
import { Land } from "../countryside/land";
import { Clock, MONTH } from "../economy/clock";
import { setSellOrder } from "../economy/market";
import { Money } from "../economy/money";
import { type Crop, createField, setCrop } from "../fields";
import type { Point2 } from "../fields/geometry";
import { assignRotation, createRotation } from "../fields/rotation";
import { fillInputs, Production } from "../production";
import { Roads } from "../roads";
import { addStructure, buyVehicle, HayShelter, type Housing, Market, type Model, type Parking, Silo, type StructureKind, SupplyStore } from "../structures";
import { PRESETS, Terrain, type TerrainSettings } from "../terrain";
import {
    CombineHarvester,
    MediumFeedMixer,
    FlatBaleTrailer,
    GrainTrailer,
    GrainTruck,
    LivestockHauler,
    MediumSpreader,
    MilkTanker,
    RowCropTractor,
    SmallCultivator,
    SmallSeedDrill,
    MediumStrawBlower,
    TrailedManureSpreader,
    UtilityTractor,
} from "../vehicles";
import { withoutWeather } from "../weather";
import { hire, Workers } from "../workers";

/**
 * A farm as large as the game is meant for, all at once: hundreds of machines on hundreds of fields, to measure how
 * the game keeps up. Farmsteads of eight machines and four fields stand in a grid, on roads that join them.
 */

/** The land it is on: an 8 km map without anything in the way. */
export const STRESS_LAND: Partial<TerrainSettings> = { ...PRESETS.Farmland, seed: 1234, size: 8192, mountainCoverage: 0, lakeCoverage: 0, riverWidth: 0 };

/** Machines of a farmstead: half of them grow grain, and the others keep animals too. */
const GRAIN: readonly Model[] = [CombineHarvester, GrainTruck, RowCropTractor, SmallSeedDrill, UtilityTractor, SmallCultivator, RowCropTractor, GrainTrailer];
const ANIMALS: readonly (readonly Model[])[] = [
    [CombineHarvester, GrainTruck, RowCropTractor, MediumFeedMixer, UtilityTractor, MediumStrawBlower, RowCropTractor, MilkTanker],
    [CombineHarvester, GrainTrailer, RowCropTractor, FlatBaleTrailer, UtilityTractor, LivestockHauler, RowCropTractor, TrailedManureSpreader],
    [CombineHarvester, GrainTruck, RowCropTractor, MediumFeedMixer, UtilityTractor, MediumSpreader, RowCropTractor, FlatBaleTrailer],
];
const A_FARM = GRAIN.length;
/** Meters from one farmstead to the next. */
const ACROSS = 330;
const DOWN = 400;
/** The road in front of the buildings. */
const ROAD = 52;
const BARNS: readonly StructureKind[] = ["livestock-barn", "sheep-barn", "pigsty"];
const WORKS: readonly StructureKind[] = ["grain-mill", "dairy", "spinnery", "seed-plant"];
const CROPS: readonly Crop[] = ["wheat", "barley", "rye", "oats"];

/** Build it on the map there is, in July, with the grain ripe. Returns how many machines and fields there are. */
export function buildFarms(world: World, machines: number): { machines: number; fields: number } {
    withoutWeather(world);
    world.resource(Clock).elapsed = 5 * MONTH + 1;
    world.resource(Money).balance = 1e9;
    world.resource(Land).enforced = false;
    const farms = Math.max(1, Math.round(machines / A_FARM));
    const columns = Math.ceil(Math.sqrt((farms * DOWN) / ACROSS));
    const rows = Math.ceil(farms / columns);
    const left = (-columns * ACROSS) / 2;
    const top = (-rows * DOWN) / 2;
    const { graph } = world.resource(Roads);
    for (let i = 0; i <= columns; i++) graph.addRoad([[left + i * ACROSS, top], [left + i * ACROSS, top + rows * DOWN]], "dirt-road");
    for (let j = 0; j < rows; j++) graph.addRoad([[left, top + j * DOWN + DOWN / 2 + ROAD], [left + columns * ACROSS, top + j * DOWN + DOWN / 2 + ROAD]], "dirt-road");
    const rotation = createRotation(world, ["wheat", "barley"]).id;
    let bought = 0;
    const fields: number[] = [];
    for (let k = 0; k < farms; k++) {
        const cx = left + ((k % columns) + 0.5) * ACROSS;
        const cz = top + (Math.floor(k / columns) + 0.5) * DOWN;
        const put = (kind: StructureKind, x: number) => addStructure(world, kind, [cx + x, cz], 0);
        const animals = k % 2 === 1;
        const kit = animals ? ANIMALS[(k >> 1) % ANIMALS.length]! : GRAIN;
        const sheds = [put("vehicle-barn", -130), put("vehicle-barn", -95)] as Parking[];
        for (const [i, Model] of kit.entries()) if (buyVehicle(world, sheds[i >> 2]!, Model)) bought++;
        const silo = put("silo", -62) as Silo;
        silo.crop = CROPS[k % CROPS.length] as Silo["crop"];
        silo.grain = silo.capacity * 0.5;
        const house = put("farmhouse", -36) as Housing;
        for (let i = 0; i < house.beds; i++) hire(world, house, "permanent")!.reckoned = Infinity;
        if (animals) {
            const barn = put(BARNS[(k >> 1) % BARNS.length]!, 10);
            if (barn instanceof AnimalBarn) {
                fillBarn(barn);
                // They ask for more to be brought soon.
                for (const good of barn.type.feeds) barn.takeOut(good, barn.stockOf(good) * 0.6);
            }
            const shelter = put("hay-shelter", 50) as HayShelter;
            for (let i = 0; i < 60; i++) shelter.put("medium", i % 2 ? "hay" : "straw");
            put("manure-store", 85);
        } else {
            for (const [i, kind] of (["seed-silo", "fertilizer-silo", "liquid-tank"] as const).entries()) {
                const store = put(kind, -5 + i * 22) as SupplyStore;
                for (const good of store.goods) store.putIn(good, store.spaceFor(good) / store.goods.length);
            }
        }
        if (k % 8 === 2) {
            const market = put("market", 130) as Market;
            for (const good of ["wheat", "barley", "milk", "flour", "wool"] as const) setSellOrder(world, market, good, Infinity);
        } else if (k % 4 === 0) {
            const works = put(WORKS[(k >> 2) % WORKS.length]!, 130);
            if (works instanceof Production) fillInputs(works);
        }
        for (const [x0, z0, x1, z1] of [[-155, 64, -8, 185], [8, 64, 155, 185], [-155, -145, -8, -40], [8, -145, 155, -40]] as const) {
            const corners: Point2[] = [[cx + x0, cz + z0], [cx + x1, cz + z0], [cx + x1, cz + z1], [cx + x0, cz + z1]];
            const field = createField(world, corners);
            setCrop(world, field.id, CROPS[fields.length % CROPS.length]!);
            fields.push(field.id);
        }
    }
    world.resource(Workers).version++;
    assignRotation(world, fields, rotation);
    startFrom(world, [left + ACROSS / 2 + Math.floor(columns / 2) * ACROSS, top + DOWN / 2 + Math.floor(rows / 2) * DOWN]);
    return { machines: bought, fields: fields.length };
}

/** Have nothing come with the map: the farms take its place. */
export function bareMap(world: World): void {
    world.resource(Countryside).enabled = false;
}

/** Machines of the farm that is to be built once its land is there, or 0. */
const Coming = { create: () => ({ machines: 0 }) };

/** Start on a large farm with so many machines, in place of a new game. For before the map is made. */
export function startOnFarm(world: World, machines: number): void {
    bareMap(world);
    Object.assign(world.resource(Terrain).settings, STRESS_LAND);
    world.resource(Coming).machines = machines;
}

export const FarmsPlugin: Plugin = {
    name: "Farms",
    systems: [
        {
            name: "Farms/Build",
            update(world) {
                const coming = world.resource(Coming);
                if (!coming.machines || world.resource(Terrain).map?.settings.size !== STRESS_LAND.size) return;
                buildFarms(world, coming.machines);
                coming.machines = 0;
            },
        },
    ],
};
