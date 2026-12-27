import type { World } from "@dylanebert/shallot";
import { Land, ownPlots, type Plot } from "../countryside/land";
import { overlap } from "../countryside/polygons";
import { deleteField, ownFields } from "../fields";
import { pointInPolygon } from "../fields/geometry";
import { cancelProject, Planning } from "../planning";
import { deleteProblem, deleteStructure, Parking, parkings, scrapVehicle, type Structure, Structures } from "../structures";
import { Vehicles } from "../vehicles";
import { today } from "./clock";
import { refund } from "./money";
import { grainValue, structureValue, vehicleValue } from "./net-worth";

/** What the bank gets for what it sells, as a share of its value: it doesn't wait for the best price. */
export const SALE_SHARE = 0.7;

/** Sell a building with the machines and grain in it. What was bought on another loan pays that one. */
function sellStructure(world: World, structure: Structure, loan: number): void {
    const now = today(world);
    const inside = structure instanceof Parking ? structure.bays.flatMap((vehicle) => vehicle ?? []).map((v) => ({ loan: v.loan ?? loan, value: vehicleValue(v, now) })) : [];
    const own = { loan: structure.loan ?? loan, value: structureValue(structure) + grainValue(structure) };
    // What is on order for it is called off, and paid back by this.
    deleteStructure(world, structure.id);
    for (const { loan, value } of [own, ...inside]) refund(world, value * SALE_SHARE, loan);
}

/** Sell land with the player's buildings and fields on it. Returns false when a machine kept there is out. */
function sellPlot(world: World, plot: Plot, loan: number): boolean {
    const on = world.resource(Structures).list.filter((s) => !s.public && pointInPolygon(...s.position, plot.points));
    if (on.some((s) => deleteProblem(world, s.id))) return false;
    for (const { id, structure, work } of [...world.resource(Planning).projects])
        if ((structure && on.includes(structure)) || ((work.kind === "field" || work.kind === "area") && overlap(work.points, plot.points))) cancelProject(world, id);
    for (const structure of on) if (world.resource(Structures).list.includes(structure)) sellStructure(world, structure, loan);
    for (const field of ownFields(world)) if (overlap(field.points, plot.points)) deleteField(world, field.id);
    plot.owner = null;
    plot.loan = undefined;
    world.resource(Land).version++;
    refund(world, plot.price * SALE_SHARE, loan);
    return true;
}

/**
 * Take back what a loan paid for, one thing after another, for as long as `more` says so. What it sells for pays the loan
 * down, and the player gets anything over. Returns what was taken, and whether something is waited for: a machine out working.
 */
export function takeBack(world: World, loan: number, more: () => boolean): { taken: string[]; waiting: boolean } {
    const taken: string[] = [];
    let waiting = false;
    const take = <T>(things: readonly T[], sell: (thing: T) => string | null) => {
        for (const thing of things) {
            if (!more()) return;
            const name = sell(thing);
            if (name === null) waiting = true;
            else taken.push(name);
        }
    };
    // What isn't there yet goes first: it is paid back in full.
    for (const parking of parkings(world))
        take(
            [...parking.orders.entries()].filter(([, order]) => order?.loan === loan),
            ([bay, order]) => {
                parking.orders[bay] = null;
                world.resource(Structures).version++;
                refund(world, order!.cost, loan);
                return `the order for a ${new order!.Model().model.toLowerCase()}`;
            },
        );
    take(world.resource(Planning).projects.filter((p) => p.loan === loan), (project) => {
        cancelProject(world, project.id);
        return `the work on ${project.label.toLowerCase()}`;
    });
    take(world.resource(Vehicles).list.filter((v) => v.loan === loan), (vehicle) => {
        if (!scrapVehicle(world, vehicle)) return null;
        refund(world, vehicleValue(vehicle, today(world)) * SALE_SHARE, loan);
        return `the ${vehicle.model.toLowerCase()}`;
    });
    take(world.resource(Structures).list.filter((s) => s.loan === loan), (structure) => {
        if (deleteProblem(world, structure.id)) return null;
        sellStructure(world, structure, loan);
        return structure.name;
    });
    take(ownPlots(world).filter((p) => p.loan === loan), (plot) => (sellPlot(world, plot, loan) ? `plot ${plot.id}` : null));
    return { taken, waiting: waiting && more() };
}
