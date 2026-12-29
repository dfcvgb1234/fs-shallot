import type { World } from "@dylanebert/shallot";
import { ownPlots } from "../countryside/land";
import { Planning, refundFor } from "../planning";
import { contentsOf, parkings, Silo, stockWorth, type Structure, Structures } from "../structures";
import { suppliesIn, type Vehicle, Vehicles } from "../vehicles";
import { type Calendar, today } from "./clock";
import { buyingPrice, worthHere } from "./difficulty";
import { Money } from "./money";
import { STRUCTURE_PRICES, vehiclePrice } from "./prices";

/** What things would fetch, as shares of their price in this game: what is dear to buy is worth more, so buying it costs no credit. Machines are worth less from the day they come, and each year after. */
const MACHINE_SHARE = 0.85;
const MACHINE_KEEPS = 0.9;
const MACHINE_LEAST = 0.2;
const BUILDING_SHARE = 0.7;
const GOODS_SHARE = 0.8;

export const machineShare = (months: number): number => Math.max(MACHINE_LEAST, MACHINE_SHARE * MACHINE_KEEPS ** (Math.max(0, months) / 12));
export const vehicleValue = (world: World, vehicle: Vehicle, now: Calendar): number => buyingPrice(world, vehiclePrice(vehicle)).cost * machineShare(now - vehicle.boughtAt);
/** A finished building; one going up is counted with its project. */
export const structureValue = (world: World, structure: Structure): number => (structure.public || structure.construction !== null ? 0 : buyingPrice(world, STRUCTURE_PRICES[structure.kind]).cost * BUILDING_SHARE);
/** The goods in a store with the animals that live there, and what still lies on a silo's grate, at usual prices. */
export function goodsValue(world: World, structure: Structure): number {
    const contents = structure.public ? null : contentsOf(structure);
    if (!contents) return 0;
    return (stockWorth(world, contents) + (structure instanceof Silo ? worthHere(world, structure.heapCrop, structure.heap) : 0)) * GOODS_SHARE;
}

/** The seed, fertilizer or herbicide left in a tool. */
function suppliesValue(world: World, vehicle: Vehicle): number {
    const hold = suppliesIn(vehicle);
    return hold ? worthHere(world, hold.good, hold.amount) * GOODS_SHARE : 0;
}

export interface Assets {
    land: number;
    machines: number;
    buildings: number;
    /** what is in store, animals, and what is in the drills, spreaders and sprayers */
    goods: number;
}

/** What the player has besides money. Fields, roads, fences and earthworks count for nothing: nobody could sell them. */
export function assets(world: World): Assets {
    const now = today(world);
    const { list } = world.resource(Structures);
    const sum = <T>(of: readonly T[], value: (item: T) => number) => of.reduce((total, item) => total + value(item), 0);
    const orders = parkings(world).flatMap((p) => p.orders.flatMap((order) => order ?? []));
    return {
        land: sum(ownPlots(world), (plot) => plot.price),
        machines: sum(world.resource(Vehicles).list, (v) => vehicleValue(world, v, now)) + sum(orders, (order) => order.cost),
        buildings: sum(list, (s) => structureValue(world, s)) + sum(world.resource(Planning).projects, (p) => refundFor(p) + (p.structure ? p.price.cost * p.progress * BUILDING_SHARE : 0)),
        goods: sum(list, (s) => goodsValue(world, s)) + sum(world.resource(Vehicles).list, (v) => suppliesValue(world, v)),
    };
}

/** What the player would be left with after selling everything and paying off `owed`. */
export function netWorth(world: World, owed: number): number {
    const { land, machines, buildings, goods } = assets(world);
    return world.resource(Money).balance + land + machines + buildings + goods - owed;
}
