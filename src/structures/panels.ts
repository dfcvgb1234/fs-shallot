import type { World } from "@dylanebert/shallot";
import { AnimalBarn, ManureStore } from "../animals";
import { BALE_GOODS, BALE_KINDS, balesText } from "../bales";
import { Clock, durationText, MONTH } from "../economy/clock";
import type { Bay } from "../economy/purchases";
import { buyingPrice, Difficulty, running } from "../economy/difficulty";
import { SPRINKLER_DAY, vehiclePrice, WATER_PRICE } from "../economy/prices";
import { Fields } from "../fields";
import { fieldsInReach, sprinklerText } from "../fields/sprinkling";
import { GRAINS } from "../fields/crop-types";
import { GOODS } from "../goods";
import { divideProblem, reserveProblem } from "../haul/dividing";
import { loaderText } from "../haul/loading";
import { Intake } from "../planning/intake";
import { Production } from "../production";
import { misplaced } from "../relocate";
import { buildingOf } from "../sim/building";
import { Implement } from "../vehicles";
import { machineStatus } from "../vehicles/panels";
import { Workers } from "../workers";
import { type BayRef, CLEARANCE, contentsOf, contentsText, CORNER, deleteProblem, filterText, FlatStorage, HayShelter, Housing, Market, modelNamed, modelsFor, MOST_COMPARTMENTS, openBays, orderProblem, pairProblem, Parking, Silo, spaceProblem, Sprinkler, Structure, Structures, SupplyStore, type VehicleOrder, WaterPump, WaterTank } from ".";

/** What the cards of buildings show, as plain data (see ../sim/panels). */

function siloLevel(silo: Silo): string {
    const amount = `${Math.round(silo.grain + silo.heap).toLocaleString("en")} of ${silo.capacity.toLocaleString("en")} L`;
    return silo.holds ? `${GOODS[silo.holds].name} · ${amount}` : amount;
}

const tonnes = (kg: number) => `${(kg / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} t`;

/** What is in a hay shelter: how many bales of each size and good, and how full it is. */
function shelterLevel(shelter: HayShelter): string {
    const goods = BALE_GOODS.flatMap((good) => {
        const bales = BALE_KINDS.filter((kind) => shelter.holds(kind, good) > 0).map((kind) => balesText(shelter.holds(kind, good), { kind, good }));
        return bales.length ? [`${bales.join(", ")} · ${tonnes(shelter.stockOf(good))}`] : [];
    });
    return goods.join(" · ") || "Empty";
}

/** What a building is for, where its card has more to say about that; there is a panel for each. */
const USES = { "flat-storage": FlatStorage, parking: Parking, market: Market, supplies: SupplyStore, production: Production, barn: AnimalBarn, manure: ManureStore, housing: Housing };
type Use = keyof typeof USES | "water";
const useOf = (structure: Structure): Use | null =>
    (Object.keys(USES) as (keyof typeof USES)[]).find((use) => structure instanceof USES[use]) ??
    (structure instanceof WaterTank || structure instanceof WaterPump || structure instanceof Sprinkler ? "water" : null);

/** A building of any kind. */
export function building(world: World, { id }: { id: number }) {
    const structure = buildingOf(world, id, Structure);
    if (!structure) return null;
    const contents = contentsOf(structure);
    return {
        id,
        name: structure.name,
        label: structure.label,
        own: !structure.public,
        /** whether it is still being built */
        unfinished: structure.construction !== null,
        width: structure.width,
        depth: structure.depth,
        use: useOf(structure),
        /** why it can't be taken down, or null */
        problem: deleteProblem(world, id),
        /** what is in a silo or a hay shelter, or null */
        level: structure instanceof Silo ? siloLevel(structure) : structure instanceof HayShelter ? shelterLevel(structure) : null,
        bales: structure instanceof HayShelter,
        /** what would be lost with it, or null */
        contents: contents && contentsText(contents),
        /** changes with anything about buildings and workers that its card is to be made anew for */
        version: `${world.resource(Structures).version}:${world.resource(Workers).version}`,
    };
}

/** What is kept in each bay of a barn or parking space, and what each is for. */
export function parking(world: World, { id }: { id: number }) {
    const parking = buildingOf(world, id, Parking);
    if (!parking) return null;
    const arrival = (order: VehicleOrder) => {
        const left = order.arrives - world.resource(Clock).elapsed;
        return left > 0 ? `Arrives in ${durationText(left / MONTH)}` : "On its way";
    };
    return {
        id,
        name: parking.name,
        label: parking.label,
        /** whether its card shows more than that, and so is another one */
        apart: parking instanceof FlatStorage,
        unfinished: parking.construction !== null,
        /** why it can't be taken down, or null */
        problem: deleteProblem(world, id),
        bays: parking.bays.map((vehicle, bay) => {
            const order = parking.orders[bay];
            const filter = parking.filters[bay]!;
            return {
                name: parking.bayName(bay),
                /** names of the models that are small enough for it, and go with what else is in it */
                fitting: modelsFor(parking, bay).filter((model) => pairProblem({ parking, bay }, new (modelNamed(model))()) === null),
                /** whether what it is for is the player's to say */
                filterable: parking.filterable(bay),
                vehicle: vehicle && { id: vehicle.id, model: vehicle.model, color: vehicle.color },
                /** the model on order for it, or null */
                ordered: order ? new order.Model().model : null,
                /** what its machine is doing, or when that comes */
                status: vehicle ? machineStatus(vehicle) : order ? arrival(order) : "",
                /** names of the models that may be kept in it, or null for any */
                filter: filter && [...filter],
                /** what has to come for a machine that no longer may be kept in it: null when that may, "" when it goes by itself */
                movedBy: !misplaced({ parking, bay }) ? null : vehicle instanceof Implement ? "tractor" : "",
                corners: parking.bayOutline(bay),
            };
        }),
    };
}

/** The compartments of a flat grain storage. */
export function flatStorage(world: World, { id }: { id: number }) {
    const storage = buildingOf(world, id, FlatStorage);
    if (!storage) return null;
    return {
        compartments: storage.compartments.map((compartment) => ({
            /** the grain in it, or null */
            holds: compartment.holds,
            there: compartment.holds ? compartment.totalOf(compartment.holds) : 0,
            capacity: compartment.capacity,
            /** the only grain that may be brought, or null for any */
            reserved: compartment.reserved,
            /** why it can't be kept for each grain, or null */
            problems: GRAINS.map((grain) => reserveProblem(compartment, grain)),
        })),
        /** what its loader is doing, or why nothing can be loaded there */
        loader: loaderText(world, storage),
        /** why it can't be divided in one compartment, in two and so on, or null */
        divide: Array.from({ length: MOST_COMPARTMENTS }, (_, i) => (i + 1 === storage.compartments.length ? null : divideProblem(world, storage, i + 1))),
    };
}

/** What the choice of a bay calls it. */
function bayName({ parking, bay }: BayRef): string {
    const name = parking.bayCount > 1 ? `${parking.name}, ${parking.bayName(bay).toLowerCase()}` : parking.name;
    const filter = parking.filters[bay]!;
    return `${name}${filter ? ` · for ${filterText(filter).toLowerCase()}` : ""}${parking.construction !== null ? " · being built" : ""}`;
}

/** A model for sale, and the bays it can be kept in. `bay` is the one that is chosen for it, if any. */
export function shop(world: World, { model, bay }: { model: string; bay: Bay | null }) {
    const Model = modelNamed(model);
    const vehicle = new Model();
    const parking = bay && buildingOf(world, bay.parking, Parking);
    const chosen = bay && parking ? { parking, bay: bay.bay } : null;
    const open = openBays(world, vehicle);
    // The chosen one stays in the list even where it won't do, with the reason beside it.
    const listed = chosen && !open.some((ref) => ref.parking === chosen.parking && ref.bay === chosen.bay) ? [chosen, ...open] : open;
    const { orderedFor } = world.resource(Structures);
    return {
        ...buyingPrice(world, vehiclePrice(vehicle)),
        /** what the prices of all machines are multiplied by (see ../economy/difficulty) */
        buying: world.resource(Difficulty).buying,
        /** why it can't be bought, and why not whatever it costs, or null */
        problem: orderProblem(world, Model, chosen),
        spaceProblem: spaceProblem(world, Model, chosen),
        bays: listed.map((ref) => ({ parking: ref.parking.id, bay: ref.bay, name: bayName(ref) })),
        /** whether the chosen bay is no longer there */
        gone: bay !== null && !chosen,
        /** where the machine bought last goes, or null */
        orderedFor: orderedFor && (orderedFor.parking.bayCount > 1 ? `${orderedFor.parking.bayName(orderedFor.bay).toLowerCase()} of ${orderedFor.parking.name}` : orderedFor.parking.name),
    };
}

/** A water tank, a pump or a sprinkler. */
export function water(world: World, { id }: { id: number }) {
    const structure = buildingOf(world, id, Structure);
    const { sandbox } = world.resource(Intake);
    if (structure instanceof WaterPump) return { kind: "pump" as const };
    if (structure instanceof WaterTank) return { kind: "tank" as const, sandbox, there: structure.stockOf("water"), room: structure.capacityOf("water"), unpaid: structure.unpaid, price: running(world, WATER_PRICE) };
    if (!(structure instanceof Sprinkler)) return null;
    return {
        kind: "sprinkler" as const,
        sandbox,
        on: structure.on,
        status: sprinklerText(world, structure),
        reach: structure.reach,
        /** euros a day that it runs */
        price: running(world, SPRINKLER_DAY),
        fields: reached(world, structure),
    };
}

/** The fields each sprinkler waters, as that takes a while to work out: kept until a field changes. */
const Reached = { create: () => ({ version: -1, of: new WeakMap<Sprinkler, { name: string; share: number }[]>() }) };
function reached(world: World, sprinkler: Sprinkler) {
    const state = world.resource(Reached);
    const { version } = world.resource(Fields);
    if (state.version !== version) Object.assign(state, { version, of: new WeakMap() });
    const known = state.of.get(sprinkler) ?? fieldsInReach(world, sprinkler).map((field) => ({ name: field.name, share: sprinkler.shareOf(field) }));
    state.of.set(sprinkler, known);
    return known;
}

/** Outlines of the buildings, and of what vehicles keep clear of: null while they are as at version `since`. */
export function bounds(world: World, { since }: { since: string }) {
    const { list } = world.resource(Structures);
    const version = list.map((s) => `${s.id}@${s.position}/${s.heading}`).join(";") || "none";
    if (version === since) return null;
    return {
        version,
        buildings: list.map((s) => {
            const [side, front] = [s.width / 2, s.depth / 2];
            const yard = [[-side, front], [side, front], [side, front + s.yard], [-side, front + s.yard]] as const;
            return { footprint: s.footprint(), keepOut: s.footprint(CLEARANCE), rounding: s.footprint(CORNER), yard: s.yard > 0 ? yard.map(([x, z]) => s.toWorld(x, z)) : [] };
        }),
    };
}
