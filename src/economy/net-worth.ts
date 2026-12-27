import type { World } from "@dylanebert/shallot";
import { ownPlots } from "../countryside/land";
import { worthOf } from "../goods";
import { Planning, refundFor } from "../planning";
import { isStore, parkings, Silo, stockWorth, type Structure, Structures } from "../structures";
import { suppliesIn, type Vehicle, Vehicles } from "../vehicles";
import { type Calendar, today } from "./clock";
import { Money } from "./money";
import { STRUCTURE_PRICES, vehiclePrice } from "./prices";

/** What things would fetch, as shares of their price. Machines are worth less from the day they come, and each year after. */
const MACHINE_SHARE = 0.85;
const MACHINE_KEEPS = 0.9;
const MACHINE_LEAST = 0.2;
const BUILDING_SHARE = 0.7;
const GOODS_SHARE = 0.8;

export const machineShare = (months: number): number => Math.max(MACHINE_LEAST, MACHINE_SHARE * MACHINE_KEEPS ** (Math.max(0, months) / 12));
export const vehicleValue = (vehicle: Vehicle, now: Calendar): number => vehiclePrice(vehicle).cost * machineShare(now - vehicle.boughtAt);
/** A finished building; one going up is counted with its project. */
export const structureValue = (structure: Structure): number => (structure.public || structure.construction !== null ? 0 : STRUCTURE_PRICES[structure.kind].cost * BUILDING_SHARE);
/** The goods in a store with the animals that live there, and what still lies on a silo's grate, at usual prices. */
export function goodsValue(structure: Structure): number {
    if (!isStore(structure) || structure.public) return 0;
    return (stockWorth(structure) + (structure instanceof Silo ? worthOf(structure.heapCrop, structure.heap) : 0)) * GOODS_SHARE;
}

/** The seed, fertilizer or herbicide left in a tool. */
function suppliesValue(vehicle: Vehicle): number {
    const hold = suppliesIn(vehicle);
    return hold ? worthOf(hold.good, hold.amount) * GOODS_SHARE : 0;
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
        machines: sum(world.resource(Vehicles).list, (v) => vehicleValue(v, now)) + sum(orders, (order) => order.cost),
        buildings: sum(list, structureValue) + sum(world.resource(Planning).projects, (p) => refundFor(p) + (p.structure ? p.price.cost * p.progress * BUILDING_SHARE : 0)),
        goods: sum(list, goodsValue) + sum(world.resource(Vehicles).list, suppliesValue),
    };
}

/** What the player would be left with after selling everything and paying off `owed`. */
export function netWorth(world: World, owed: number): number {
    const { land, machines, buildings, goods } = assets(world);
    return world.resource(Money).balance + land + machines + buildings + goods - owed;
}
