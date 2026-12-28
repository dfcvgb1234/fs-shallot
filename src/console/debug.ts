import { Devices } from "@dylanebert/shallot/input";
import { areaAt, Areas, SURFACE_LABELS } from "../areas";
import { BALE_GOODS, BALE_KINDS, balesText } from "../bales";
import { Barriers } from "../barriers";
import { contractTitle, hasContracts, makeOffers } from "../contracts";
import { announce, Auctions } from "../countryside/auction";
import { Land } from "../countryside/land";
import { Clock, dateText, DRIVE_STEP, MONTH, today } from "../economy/clock";
import { type Crop, CROP_TYPES, CROPS, Fields, GRAINS, isGrain, ownFields, plant, pointInPolygon, polygonArea, ripenCrop, stageText, standingRipe } from "../fields";
import { amountText, goodName, GOODS, seedOf } from "../goods";
import { harvestStatus } from "../fields/harvest";
import { weedCover } from "../fields/weeds";
import { beingSown, expectedYield } from "../fields/sowing";
import { Haul } from "../haul";
import { BaleHaul } from "../haul/bales";
import { MapDebug, roadNetworks } from "../map-debug";
import { fillInputs, Production } from "../production";
import { RtsCamera, snapPose } from "../rts-camera";
import { ROAD_TYPES, Roads } from "../roads";
import { contentsText, HayShelter, SeedSilo, Silo, Structures, SupplyStore } from "../structures";
import { AnimalBarn, fillBarn, ManureStore } from "../animals";
import { fertility, slopeAt, soilAt, soilNoise, textureClass } from "../terrain/soil";
import { heightAt, RESOLUTION, Terrain } from "../terrain";
import { Baler, BaleTrailer, Harvester, Implement, Trailer, Truck, vehicleActivity, type Vehicle, Vehicles } from "../vehicles";
import { setWeather, Weather, WEATHER_KINDS, weatherNow, withoutWeather } from "../weather";
import { type Command, CommandError, toggleCommand } from ".";
import { pickAt } from "../view/ground";
import { picked } from "../selection";

/** Most ticks `step` goes on for. */
const MOST_STEPS = 600;
const MOST_MONTHS = 24;

const whole = (value: number) => Math.round(value).toLocaleString("en-US");
const nothingExpected = (args: readonly string[]) => {
    if (args.length) throw new CommandError("It takes nothing after it.");
};

/** A crop by name, or a complaint. */
function cropNamed(name: string): Crop {
    const crop = CROPS.find((c) => c === name.toLowerCase());
    if (!crop) throw new CommandError(`Crops are ${CROPS.join(", ")}.`);
    return crop;
}

/** What is in a vehicle that carries grain or bales, e.g. "wheat 4,200 L"; nothing for the others. */
function loadText(vehicle: Vehicle): string[] {
    if (vehicle instanceof BaleTrailer) return [vehicle.count ? balesText(vehicle.count, vehicle) : "empty"];
    if (vehicle instanceof Baler) return [`${vehicle.good} ${whole(vehicle.chamber)} kg`];
    const { liters, crop } =
        vehicle instanceof Harvester
            ? { liters: vehicle.grain, crop: vehicle.crop }
            : vehicle instanceof Truck || vehicle instanceof Trailer
              ? { liters: vehicle.bed.load, crop: vehicle.bed.good }
              : { liters: null, crop: null };
    return liters === null ? [] : [liters >= 1 ? `${crop} ${whole(liters)} L` : "empty"];
}

export const DEBUG_COMMANDS: Command[] = [
    toggleCommand(
        "roads",
        "Road network, a color for each that is joined up",
        (world) => world.resource(MapDebug).roads,
        (world, on) => (world.resource(MapDebug).roads = on),
    ),
    toggleCommand(
        "bounds",
        "Building footprints and what vehicles keep clear of",
        (world) => world.resource(MapDebug).bounds,
        (world, on) => (world.resource(MapDebug).bounds = on),
    ),
    {
        name: "vehicles",
        usage: "",
        help: "Lists every vehicle: job, speed, fuel, load and place",
        run(world, args) {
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
    },
    {
        name: "where",
        usage: "",
        help: "Tells about the ground under the mouse, or in the middle of the view",
        run(world, args) {
            nothingExpected(args);
            const { map } = world.resource(Terrain);
            if (!map) return "There is no map yet";
            const { pointer } = world.resource(Devices);
            const hit = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
            const { focusX, focusZ } = world.resource(RtsCamera);
            const [x, z] = hit ? [hit[0], hit[2]] : [focusX, focusZ];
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
                `${hit ? "Under the mouse" : "Middle of the view"}: ${Math.round(x)} ${Math.round(z)}`,
                `Height ${height.toFixed(1)} m${height < 0 ? " (under water)" : ""} · slope ${((Math.atan(slopeAt(map, k)) * 180) / Math.PI).toFixed(1)}° · water ${whole(map.waterDistance[k]!)} m away`,
                `Soil: ${textureClass(soil)} · pH ${soil.ph.toFixed(1)} · moisture ${whole(soil.moisture * 100)}% · fertility ${whole(fertility(soil))}`,
                `Here: ${here.join(" · ") || "open ground"}`,
            ].join("\n");
        },
    },
    {
        name: "stats",
        usage: "",
        help: "Counts what is on the map",
        run(world, args) {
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
    },
    {
        name: "skip",
        usage: "<months>",
        help: "Goes ahead in time, working through it at speed",
        run(world, args) {
            const months = Number(args[0]);
            if (args.length !== 1 || !(months > 0 && months <= MOST_MONTHS)) throw new CommandError(`Give a number of months, up to ${MOST_MONTHS}; part of one is fine.`);
            const clock = world.resource(Clock);
            clock.ahead += months * MONTH;
            return `Going ahead to ${dateText(clock.elapsed + clock.ahead)}`;
        },
    },
    {
        name: "step",
        usage: "[ticks]",
        help: "Pauses, and lets a tick of the game pass, a tenth of a second, or some",
        run(world, args) {
            const ticks = args.length ? Number(args[0]) : 1;
            if (args.length > 1 || !Number.isInteger(ticks) || ticks < 1 || ticks > MOST_STEPS) throw new CommandError(`Give a whole number of ticks, up to ${MOST_STEPS}.`);
            const clock = world.resource(Clock);
            clock.paused = true;
            clock.ahead += ticks * DRIVE_STEP;
            return `Paused, ${ticks} tick${ticks === 1 ? "" : "s"} on`;
        },
    },
    {
        name: "auction",
        usage: "",
        help: "Has a neighbour put land up for auction, in three days",
        run(world, args) {
            nothingExpected(args);
            if (!world.resource(Land).enforced) return "Nobody owns land here";
            if (world.resource(Auctions).coming) return "There is one coming already";
            if (!announce(world, 0.1)) return "No neighbour has land to spare";
            return `Plot ${world.resource(Auctions).coming!.plot} is to be sold`;
        },
    },
    {
        name: "contracts",
        usage: "",
        help: "Has neighbours and markets offer all the work they have now",
        run(world, args) {
            nothingExpected(args);
            if (!hasContracts(world)) return "There are no contracts here";
            const made = makeOffers(world);
            return made.length ? `${made.length} new offer${made.length === 1 ? "" : "s"}: ${made.map(contractTitle).join(", ")}` : "Nobody has any other work now";
        },
    },
    {
        name: "weather",
        usage: `[${WEATHER_KINDS.join("|")}|auto|off] [days]`,
        help: "Sets the weather from today on, or for some days; auto goes back to the map's own, and off does without any",
        run(world, [name, length, ...rest]) {
            const kind = WEATHER_KINDS.find((k) => k === name?.toLowerCase());
            const days = length === undefined ? Infinity : Number(length);
            const alone = name === "auto" || name === "off";
            if (name !== undefined && !kind && !alone) throw new CommandError(`Weather is ${WEATHER_KINDS.join(", ")}, auto or off.`);
            if (rest.length || (alone && length !== undefined) || !(days >= 1)) throw new CommandError("Give a number of days after the weather, or nothing.");
            if (name === "off") withoutWeather(world);
            else if (name !== undefined) setWeather(world, kind ?? null, Number.isFinite(days) ? Math.round(days) : days);
            if (!world.resource(Weather).on) return "Weather: off";
            const now = weatherNow(world);
            return `Weather: ${now.kind}, ${now.temperature}°${now.rain ? `, ${now.rain} mm` : ""}${world.resource(Weather).forced ? "" : " (the map's own)"}`;
        },
    },
    {
        name: "ripen",
        usage: `[${CROPS.join("|")}]`,
        help: "Makes the selected field's crop ripe, or puts another there",
        run(world, args) {
            if (args.length > 1) throw new CommandError("Name one crop.");
            const named = args[0] === undefined ? null : cropNamed(args[0]);
            const { list, selected } = world.resource(Fields);
            const field = list.find((f) => f.id === selected);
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
    },
    {
        name: "weeds",
        usage: "<0-100>",
        help: "Puts so many weeds in the crop on the selected field",
        run(world, args) {
            const share = Number(args[0]);
            if (args.length !== 1 || !(share >= 0 && share <= 100)) throw new CommandError("Give a share of the ground from 0 to 100.");
            const { list, selected } = world.resource(Fields);
            const field = list.find((f) => f.id === selected);
            if (!field) return "Select a field first";
            const { growth } = field;
            if (!growth || field.bareSince !== null) return `Nothing grows on ${field.name}`;
            Object.assign(growth, { weeds: share / 100, sprayed: null });
            world.resource(Fields).version++;
            const cover = weedCover(growth, today(world));
            return `${field.name}: ${whole(cover * 100)}% weeds${cover < share / 100 - 0.005 ? `, ${whole(share)}% once they are up` : ""}`;
        },
    },
    {
        name: "fill",
        usage: `[${[...GRAINS, ...BALE_KINDS].join("|")}] [hay]`,
        help: "Fills the selected grain silo, or hay shelter with bales of a size, of straw or hay, in place of what is in it; or a seed silo, fertilizer silo or liquid tank; a mill or the like with what it takes in; a barn with animals, feed and straw; or a manure store",
        run(world, args) {
            const state = world.resource(Structures);
            const silo = state.list.find((s) => s.id === picked(world, "structure"));
            if (args.length > (silo instanceof HayShelter ? 2 : 1)) throw new CommandError("Name one crop.");
            if (silo instanceof HayShelter) {
                const words = args.map((word) => word.toLowerCase());
                const good = BALE_GOODS.find((g) => words.includes(g)) ?? "straw";
                const [size = "medium", more] = words.filter((word) => word !== good);
                const kind = BALE_KINDS.find((k) => k === size);
                if (!kind || more) throw new CommandError(`Bales are ${BALE_KINDS.join(", ")}.`);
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
                if (!goods.length) throw new CommandError(`It takes in ${silo.recipe.makes.map(({ good }) => good).join(", ")}.`);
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
            if (!(silo instanceof Silo)) return "Select a grain silo first";
            if (silo.construction !== null) return "The silo is still being built";
            const crop = named ?? silo.holds ?? "wheat";
            if (!isGrain(crop)) throw new CommandError(`Grains are ${GRAINS.join(", ")}.`);
            if (!silo.clearFor(crop)) return `There is still ${CROP_TYPES[silo.heapCrop].grain} on its grate`;
            silo.crop = crop;
            silo.grain = silo.capacity - silo.heap;
            state.version++;
            return `${silo.name || silo.label}: ${whole(silo.grain)} L. ${GOODS[crop].name}`;
        },
    },
    {
        name: "goto",
        usage: "<x> <z>",
        help: "Looks at a place, in meters from the middle of the map",
        run(world, args) {
            const [x, z] = args.map(Number);
            if (args.length !== 2 || !Number.isFinite(x) || !Number.isFinite(z)) throw new CommandError("Give two numbers, as where tells them.");
            const half = (world.resource(Terrain).map?.settings.size ?? 4096) / 2;
            if (Math.max(Math.abs(x!), Math.abs(z!)) > half) throw new CommandError(`The map goes from ${-half} to ${half}.`);
            Object.assign(world.resource(RtsCamera), { focusX: x, focusZ: z });
            snapPose(world);
            return `At ${x} ${z}`;
        },
    },
];
