import type { World } from "@dylanebert/shallot";
import { areaAt, Areas, SURFACE_LABELS } from "../areas";
import { BALE_GOODS, BALE_KINDS, balesText } from "../bales";
import { Barriers } from "../barriers";
import { contractTitle, hasContracts, makeOffers } from "../contracts";
import { announce, Auctions } from "../countryside/auction";
import { Land } from "../countryside/land";
import { Clock, dateText, DRIVE_STEP, MONTH, today } from "../economy/clock";
import { type Crop, CROP_TYPES, CROPS, Fields, type Grain, GRAINS, isGrain, ownFields, plant, pointInPolygon, polygonArea, ripenCrop, stageText, standingRipe } from "../fields";
import { amountText, goodName, GOODS, seedOf } from "../goods";
import { harvestStatus } from "../fields/harvest";
import { weedCover } from "../fields/weeds";
import { beingSown, expectedYield } from "../fields/sowing";
import { Haul } from "../haul";
import { BaleHaul } from "../haul/bales";
import { fillInputs, Production } from "../production";
import { ROAD_TYPES, Roads } from "../roads";
import { contentsOf, contentsText, FlatStorage, HayShelter, SeedSilo, Silo, Structures, SupplyStore } from "../structures";
import { AnimalBarn, fillBarn, ManureStore } from "../animals";
import { fertility, slopeAt, soilAt, soilNoise, textureClass } from "../terrain/soil";
import { heightAt, RESOLUTION, Terrain } from "../terrain";
import { Baler, BaleTrailer, BoxTrailer, Harvester, Implement, Tanker, Trailer, Truck, vehicleActivity, type Vehicle, Vehicles } from "../vehicles";
import { setWeather, Weather, WEATHER_KINDS, weatherNow, withoutWeather } from "../weather";
import { BEST_SCORE, WORST_SCORE } from "../economy/credit";
import { Loans } from "../economy/loans";
import { earn, formatMoney, Money } from "../economy/money";
import type { Point2 } from "../fields/geometry";
import { roadNetworks } from "../roads/networks";

/**
 * What the console has the rules do for whoever is looking for a mistake, by name: past what a player can. Each answers
 * with what the console prints.
 */

/** What was typed after a command makes no sense to it. */
class Misuse extends Error {}

/** What the console's commands are about, as the page has it. */
export interface Subject {
    /** the field and the building that are picked, 0 for none */
    field: number;
    building: number;
    /** the ground under the mouse, or else in the middle of the view */
    at: Point2;
    pointed: boolean;
}

/** What was answered last, by the number each was asked with. */
const Replies = { create: () => ({ list: [] as { ask: number; text: string }[] }) };
const KEPT = 20;

/** Most ticks `step` goes on for. */
const MOST_STEPS = 600;
const MOST_MONTHS = 24;

const whole = (value: number) => Math.round(value).toLocaleString("en-US");
const nothingExpected = (args: readonly string[]) => {
    if (args.length) throw new Misuse("It takes nothing after it.");
};

/** A crop by name, or a complaint. */
function cropNamed(name: string): Crop {
    const crop = CROPS.find((c) => c === name.toLowerCase());
    if (!crop) throw new Misuse(`Crops are ${CROPS.join(", ")}.`);
    return crop;
}

/** What is in a vehicle that carries grain or bales, e.g. "wheat 4,200 L"; nothing for the others. */
function loadText(vehicle: Vehicle): string[] {
    if (vehicle instanceof BaleTrailer) return [vehicle.count ? balesText(vehicle.count, vehicle) : "empty"];
    if (vehicle instanceof BoxTrailer || vehicle instanceof Tanker) return [vehicle.hold.amount >= 1 ? `${vehicle.hold.good} ${amountText(vehicle.hold.good, vehicle.hold.amount)}` : "empty"];
    if (vehicle instanceof Baler) return [`${vehicle.good} ${whole(vehicle.chamber)} kg`];
    const { liters, crop } =
        vehicle instanceof Harvester
            ? { liters: vehicle.grain, crop: vehicle.crop }
            : vehicle instanceof Truck || vehicle instanceof Trailer
              ? { liters: vehicle.bed.load, crop: vehicle.bed.good }
              : { liters: null, crop: null };
    return liters === null ? [] : [liters >= 1 ? `${crop} ${whole(liters)} L` : "empty"];
}

const TOOLS: Record<string, (world: World, args: readonly string[], subject: Subject) => string> = {
    vehicles(world, args) {
        nothingExpected(args);
        const { list } = world.resource(Vehicles);
        if (!list.length) return "No vehicles";
        return list
            .map((v) => {
                const driving = v instanceof Implement ? [] : [`${whole(v.speed * 3.6)} km/h${v.holding ? " (holding)" : ""}`, `fuel ${whole((v.fuel / v.fuelCapacity) * 100)}%`];
                return [`#${v.id} ${v.model}`, vehicleActivity(v), ...driving, ...loadText(v), `at ${v.position.map(Math.round).join(" ")}`].join(" · ");
            })
            .join("\n");
    },
    where(world, args, { at: [x, z], pointed }) {
        nothingExpected(args);
        const { map } = world.resource(Terrain);
        if (!map) return "There is no map yet";
        const { size } = map.settings;
        const cell = (at: number) => Math.max(0, Math.min(RESOLUTION - 1, Math.round((at / size + 0.5) * (RESOLUTION - 1))));
        const k = cell(z) * RESOLUTION + cell(x);
        const soil = soilAt(map, soilNoise(map.settings.seed), k);
        const height = heightAt(map, x, z);
        const edge = world.resource(Roads).graph.edgeAt(x, z);
        const field = world.resource(Fields).list.findLast((f) => pointInPolygon(x, z, f.points));
        const area = areaAt(world, x, z);
        const building = world.resource(Structures).list.find((s) => s.contains(x, z));
        const here = [
            building && (building.name || building.label),
            edge && `${ROAD_TYPES[edge.type].label} #${edge.road}`,
            area && `${area.name} (${SURFACE_LABELS[area.surface]})`,
            field && `${field.name}${field.crop ? `, ${CROP_TYPES[field.crop].grain}, ${stageText(field.growth!, today(world)).toLowerCase()}` : ", bare"}`,
        ].filter(Boolean);
        return [
            `${pointed ? "Under the mouse" : "Middle of the view"}: ${Math.round(x)} ${Math.round(z)}`,
            `Height ${height.toFixed(1)} m${height < 0 ? " (under water)" : ""} · slope ${((Math.atan(slopeAt(map, k)) * 180) / Math.PI).toFixed(1)}° · water ${whole(map.waterDistance[k]!)} m away`,
            `Soil: ${textureClass(soil)} · pH ${soil.ph.toFixed(1)} · moisture ${whole(soil.moisture * 100)}% · fertility ${whole(fertility(soil))}`,
            `Here: ${here.join(" · ") || "open ground"}`,
        ].join("\n");
    },
    stats(world, args) {
        nothingExpected(args);
        const { graph } = world.resource(Roads);
        const fields = ownFields(world);
        const { list: vehicles } = world.resource(Vehicles);
        const meters = [...graph.edges.values()].reduce((sum, edge) => sum + graph.edgeLength(edge), 0);
        const hectares = fields.reduce((sum, f) => sum + polygonArea(f.points), 0) / 10_000;
        return [
            `Fields: ${fields.length}, ${hectares.toFixed(1)} ha, ${fields.filter((f) => f.crop).length} with a crop`,
            `Buildings: ${world.resource(Structures).list.length} · ground areas: ${world.resource(Areas).list.length} · fences and hedges: ${world.resource(Barriers).list.length}`,
            `Roads: ${graph.roads.size}, ${(meters / 1000).toFixed(2)} km, ${graph.nodes.size} points, ${graph.edges.size} links, ${roadNetworks(graph).count} separate networks`,
            `Vehicles: ${vehicles.length}, ${vehicles.filter((v) => v.task).length} at work · hauling jobs: ${world.resource(Haul).jobs.length + world.resource(BaleHaul).jobs.length}`,
        ].join("\n");
    },
    skip(world, args) {
        const months = Number(args[0]);
        if (args.length !== 1 || !(months > 0 && months <= MOST_MONTHS)) throw new Misuse(`Give a number of months, up to ${MOST_MONTHS}; part of one is fine.`);
        const clock = world.resource(Clock);
        clock.ahead += months * MONTH;
        return `Going ahead to ${dateText(clock.elapsed + clock.ahead)}`;
    },
    step(world, args) {
        const ticks = args.length ? Number(args[0]) : 1;
        if (args.length > 1 || !Number.isInteger(ticks) || ticks < 1 || ticks > MOST_STEPS) throw new Misuse(`Give a whole number of ticks, up to ${MOST_STEPS}.`);
        const clock = world.resource(Clock);
        clock.paused = true;
        clock.ahead += ticks * DRIVE_STEP;
        return `Paused, ${ticks} tick${ticks === 1 ? "" : "s"} on`;
    },
    auction(world, args) {
        nothingExpected(args);
        if (!world.resource(Land).enforced) return "Nobody owns land here";
        if (world.resource(Auctions).coming) return "There is one coming already";
        if (!announce(world, 0.1)) return "No neighbour has land to spare";
        return `Plot ${world.resource(Auctions).coming!.plot} is to be sold`;
    },
    contracts(world, args) {
        nothingExpected(args);
        if (!hasContracts(world)) return "There are no contracts here";
        const made = makeOffers(world);
        return made.length ? `${made.length} new offer${made.length === 1 ? "" : "s"}: ${made.map(contractTitle).join(", ")}` : "Nobody has any other work now";
    },
    weather(world, [name, length, ...rest]) {
        const kind = WEATHER_KINDS.find((k) => k === name?.toLowerCase());
        const days = length === undefined ? Infinity : Number(length);
        const alone = name === "auto" || name === "off";
        if (name !== undefined && !kind && !alone) throw new Misuse(`Weather is ${WEATHER_KINDS.join(", ")}, auto or off.`);
        if (rest.length || (alone && length !== undefined) || !(days >= 1)) throw new Misuse("Give a number of days after the weather, or nothing.");
        if (name === "off") withoutWeather(world);
        else if (name !== undefined) setWeather(world, kind ?? null, Number.isFinite(days) ? Math.round(days) : days);
        if (!world.resource(Weather).on) return "Weather: off";
        const now = weatherNow(world);
        return `Weather: ${now.kind}, ${now.temperature}°${now.rain ? `, ${now.rain} mm` : ""}${world.resource(Weather).forced ? "" : " (the map's own)"}`;
    },
    ripen(world, args, { field: picked }) {
        if (args.length > 1) throw new Misuse("Name one crop.");
        const named = args[0] === undefined ? null : cropNamed(args[0]);
        const field = world.resource(Fields).list.find((f) => f.id === picked);
        if (!field) return "Select a field first";
        if (beingSown(world, field.id)) return `${field.name} is still being sown`;
        const { state } = harvestStatus(world, field.id);
        const cut = state === "done" || state === "returning";
        if (state !== "none" && !cut) return `${field.name} is being harvested`;
        const crop = named ?? field.crop;
        if (!crop) return `Nothing grows on ${field.name}: name a crop to put there`;
        // What is growing keeps its yield, and the shape it was sown in.
        if (crop === field.crop && !cut) ripenCrop(world, field.id);
        else plant(world, field.id, crop, { ...standingRipe(crop, today(world)), yield: expectedYield(world, field.id, crop) });
        return `${field.name}: ripe ${CROP_TYPES[crop].grain}`;
    },
    weeds(world, args, { field: picked }) {
        const share = Number(args[0]);
        if (args.length !== 1 || !(share >= 0 && share <= 100)) throw new Misuse("Give a share of the ground from 0 to 100.");
        const field = world.resource(Fields).list.find((f) => f.id === picked);
        if (!field) return "Select a field first";
        const { growth } = field;
        if (!growth || field.bareSince !== null) return `Nothing grows on ${field.name}`;
        Object.assign(growth, { weeds: share / 100, sprayed: null });
        world.resource(Fields).version++;
        const cover = weedCover(growth, today(world));
        return `${field.name}: ${whole(cover * 100)}% weeds${cover < share / 100 - 0.005 ? `, ${whole(share)}% once they are up` : ""}`;
    },
    fill(world, args, { building }) {
        const state = world.resource(Structures);
        const silo = state.list.find((s) => s.id === building);
        if (args.length > (silo instanceof HayShelter ? 2 : 1)) throw new Misuse("Name one crop.");
        if (silo instanceof HayShelter) {
            const words = args.map((word) => word.toLowerCase());
            const good = BALE_GOODS.find((g) => words.includes(g)) ?? "straw";
            const [size = "medium", more] = words.filter((word) => word !== good);
            const kind = BALE_KINDS.find((k) => k === size);
            if (!kind || more) throw new Misuse(`Bales are ${BALE_KINDS.join(", ")}.`);
            if (silo.construction !== null) return "The hay shelter is still being built";
            for (const bay of silo.bays) bay.count = 0;
            while (silo.put(kind, good));
            state.version++;
            return `${silo.name || silo.label}: ${balesText(silo.holds(kind, good), { kind, good })}`;
        }
        if (silo instanceof SupplyStore) {
            if (silo.construction !== null) return `The ${silo.label.toLowerCase()} is still being built`;
            const good = silo instanceof SeedSilo ? seedOf(args[0] === undefined ? "wheat" : cropNamed(args[0])) : silo.goods[0]!;
            silo.putIn(good, silo.spaceFor(good));
            state.version++;
            return `${silo.name || silo.label}: ${whole(silo.stockOf(good))} L of ${goodName(good)}`;
        }
        if (silo instanceof Production) {
            if (silo.construction !== null) return "It is still being built";
            const goods = fillInputs(silo, args[0]?.toLowerCase());
            if (!goods.length) throw new Misuse(`It takes in ${silo.recipe.makes.map(({ good }) => good).join(", ")}.`);
            state.version++;
            return `${silo.name || silo.label}: ${goods.map((good) => `${amountText(good, silo.stockOf(good))} ${goodName(good)}`).join(", ")}`;
        }
        if (silo instanceof AnimalBarn || silo instanceof ManureStore) {
            if (silo.construction !== null) return "It is still being built";
            if (silo instanceof AnimalBarn) fillBarn(silo);
            else silo.putIn("manure", silo.spaceFor("manure"));
            state.version++;
            return `${silo.name || silo.label}: ${contentsText(silo)}`;
        }
        const named = args[0] === undefined ? null : cropNamed(args[0]);
        if (silo instanceof FlatStorage) {
            if (silo.construction !== null) return "The flat grain storage is still being built";
            if (named && !isGrain(named)) throw new Misuse(`Grains are ${GRAINS.join(", ")}.`);
            // Every compartment that can take it; without a crop, each what it is for.
            for (const compartment of silo.compartments) {
                const crop = (named as Grain | null) ?? compartment.holds ?? compartment.reserved ?? "wheat";
                compartment.putIn(crop, compartment.spaceFor(crop));
            }
            state.version++;
            return `${silo.name || silo.label}: ${contentsText(contentsOf(silo)!) ?? "empty"}`;
        }
        if (!(silo instanceof Silo)) return "Select a grain silo first";
        if (silo.construction !== null) return "The silo is still being built";
        const crop = named ?? silo.holds ?? "wheat";
        if (!isGrain(crop)) throw new Misuse(`Grains are ${GRAINS.join(", ")}.`);
        if (!silo.clearFor(crop)) return `There is still ${CROP_TYPES[silo.heapCrop].grain} on its grate`;
        silo.crop = crop;
        silo.grain = silo.capacity - silo.heap;
        state.version++;
        return `${silo.name || silo.label}: ${whole(silo.grain)} L. ${GOODS[crop].name}`;
    },
    money(world, args) {
        if (args.length !== 1 || !/^[+-]?\d{1,12}$/.test(args[0]!)) throw new Misuse("Give a whole amount.");
        const money = world.resource(Money);
        earn(world, Math.max(Number(args[0]), -Math.max(0, money.balance)));
        return `Balance: ${formatMoney(money.balance)}`;
    },
    score(world, args) {
        const score = Number(args[0]);
        if (args.length !== 1 || !Number.isInteger(score) || score < WORST_SCORE || score > BEST_SCORE) throw new Misuse(`A score is ${WORST_SCORE} to ${BEST_SCORE}.`);
        const state = world.resource(Loans);
        state.score = score;
        state.version++;
        return `Credit score: ${score}`;
    },
};

/** Have a command carried out, and keep its answer for `debugReply`. Returns why it can't be, or null. */
export function debug(world: World, { ask, name, args, subject }: { ask: number; name: string; args: string[]; subject: Subject }): string | null {
    try {
        const text = TOOLS[name]!(world, args, subject);
        const { list } = world.resource(Replies);
        list.push({ ask, text });
        list.splice(0, list.length - KEPT);
        return null;
    } catch (error) {
        if (error instanceof Misuse) return error.message;
        throw error;
    }
}

/** What a command was answered with. */
export const debugReply = (world: World, { ask }: { ask: number }): string | null => world.resource(Replies).list.find((r) => r.ask === ask)?.text ?? null;
