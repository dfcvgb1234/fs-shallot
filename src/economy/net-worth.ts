import type { World } from "@dylanebert/shallot";
import { ownPlots } from "../countryside/land";
import { CROP_TYPES } from "../fields/crop-types";
import { Planning, refundFor } from "../planning";
import { HayShelter, parkings, Silo, STRAW_PRICE, type Structure, Structures } from "../structures";
import { type Vehicle, Vehicles } from "../vehicles";
import { type Calendar, today } from "./clock";
import { Money } from "./money";
import { STRUCTURE_PRICES, vehiclePrice } from "./prices";

/** What things would fetch, as shares of their price. Machines are worth less from the day they come, and each year after. */
const MACHINE_SHARE = 0.85;
const MACHINE_KEEPS = 0.9;
const MACHINE_LEAST = 0.2;
const BUILDING_SHARE = 0.7;
const GRAIN_SHARE = 0.8;

export const machineShare = (months: number): number => Math.max(MACHINE_LEAST, MACHINE_SHARE * MACHINE_KEEPS ** (Math.max(0, months) / 12));
export const vehicleValue = (vehicle: Vehicle, now: Calendar): number => vehiclePrice(vehicle).cost * machineShare(now - vehicle.boughtAt);
/** A finished building; one going up is counted with its project. */
export const structureValue = (structure: Structure): number => (structure.public || structure.construction !== null ? 0 : STRUCTURE_PRICES[structure.kind].cost * BUILDING_SHARE);
/** The grain in a silo, or the straw in a hay shelter, at usual prices. */
export function grainValue(structure: Structure): number {
    if (structure instanceof HayShelter) return (structure.straw / 1000) * STRAW_PRICE * GRAIN_SHARE;
    return structure instanceof Silo && structure.holds ? ((structure.grain + structure.heap) / 1000) * CROP_TYPES[structure.holds].price * GRAIN_SHARE : 0;
}

export interface Assets {
    land: number;
    machines: number;
    buildings: number;
    /** and straw */
    grain: number;
}

/** What the player has besides money. Fields, roads, fences and earthworks count for nothing: nobody could sell them. */
export function assets(world: World): Assets {
    const now = today(world);
    const { list } = world.resource(Structures);
    const sum = <T>(of: readonly T[], value: (item: T) => number) => of.reduce((total, item) => total + value(item), 0);
    const orders = parkings(world).flatMap((p) => p.orders.flatMap((order) => order ?? []));
    return {
        land: sum(ownPlots(world), (plot) => plot.price),
        machines: sum(world.resource(Vehicles).list, (v) => vehicleValue(v, now)) + sum(orders, (order) => order.cost),
        buildings: sum(list, structureValue) + sum(world.resource(Planning).projects, (p) => refundFor(p) + (p.structure ? p.price.cost * p.progress * BUILDING_SHARE : 0)),
        grain: sum(list, grainValue),
    };
}

/** What the player would be left with after selling everything and paying off `owed`. */
export function netWorth(world: World, owed: number): number {
    const { land, machines, buildings, grain } = assets(world);
    return world.resource(Money).balance + land + machines + buildings + grain - owed;
}
