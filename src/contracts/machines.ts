import type { World } from "@dylanebert/shallot";
import { DAYS_PER_MONTH, MONTH } from "../economy/clock";
import { Drill, Harvester, Header, type Implement, isCareTool, SelfPropelledSprayer, Puller, Tillage, Trailer, Truck, type Vehicle, Vehicles } from "../vehicles";
import { type Contract, type ContractWork, isFieldContract } from "./state";

/** What machines a contract takes: how wide for a field to be done in a reasonable time, and which of them the farm lacks. */

interface Tools {
    /** what does it, in the middle of a sentence */
    name: string;
    /** meters across that small, medium and large ones work at least */
    widths: readonly [number, number, number];
    /** m/s it is done at, and the most months a neighbour allows for it */
    speed: number;
    months: number;
    /** meters across that a vehicle does of it, or 0 */
    widthOf(vehicle: Vehicle): number;
}

const care = (kinds: readonly string[]) => (v: Vehicle) => (isCareTool(v) && kinds.includes(v.care) ? v.toolWidth : 0);
const tillage = (kinds: readonly string[]) => (v: Vehicle) => (v instanceof Tillage && kinds.includes(v.category) ? v.workingWidth : 0);

const TOOLS: Record<ContractWork, Tools> = {
    harvest: { name: "combine", widths: [5, 9.3, 12.2], speed: 7, months: 3.5, widthOf: (v) => (v instanceof Harvester && !v.detachable ? v.harvestWidth : v instanceof Header ? v.cuttingWidth : 0) },
    sow: { name: "seed drill", widths: [4, 8, 15], speed: 6, months: 4, widthOf: (v) => (v instanceof Drill ? v.sowingWidth : 0) },
    plough: { name: "plough", widths: [1.8, 2.7, 5.4], speed: 4, months: 6, widthOf: tillage(["plough"]) },
    cultivate: { name: "stubble cultivator or disc harrow", widths: [3.5, 6, 9], speed: 6, months: 4, widthOf: tillage(["cultivator", "disc-harrow"]) },
    fertilize: { name: "fertilizer spreader or field sprayer", widths: [12, 24, 36], speed: 6, months: 2, widthOf: care(["spreader", "sprayer"]) },
    spray: { name: "field sprayer", widths: [12, 24, 36], speed: 6, months: 2, widthOf: care(["sprayer"]) },
};

/** Share of a lane that is new ground, and of the time that goes on turning and refilling the farm's own tanks. */
const NEW_GROUND = 0.95;
const TURNING = 1.3;
/** Months for getting there, and those a neighbour leaves for a few wet days. */
const ON_THE_WAY = 0.3;
const WET_DAYS = 8;

/** Months one machine `width` meters wide takes for some work on `area` m². */
export const monthsFor = (work: ContractWork, area: number, width: number): number => ON_THE_WAY + (TURNING * area) / (width * NEW_GROUND * TOOLS[work].speed) / MONTH;

/** The size (0 to 2) and width of the smallest machines that do a field in good time, and how many months there are for it. Null for one that is too large. */
export function sizeFor(work: ContractWork, area: number): { size: number; width: number; months: number } | null {
    const { widths, months: most } = TOOLS[work];
    const size = widths.findIndex((width) => monthsFor(work, area, width) <= most);
    if (size < 0) return null;
    // Rain stops combines, and a load has to be fetched now and then.
    const slack = work === "harvest" ? 1.4 : 1.2;
    return { size, width: widths[size]!, months: Math.ceil(monthsFor(work, area, widths[size]!) * slack * DAYS_PER_MONTH + WET_DAYS) / DAYS_PER_MONTH };
}

const HAULER = "a grain truck, or a tractor or semi-truck with a grain trailer";

/** The machines a contract takes, for the player: "Seed drill of 8 m or more, and a tractor for it". */
export function needsText(contract: Contract): string {
    if (!isFieldContract(contract)) return `A silo or flat grain storage to fetch it from, and ${HAULER}`;
    const { name } = TOOLS[contract.kind];
    return `${name[0]!.toUpperCase()}${name.slice(1)} of ${contract.width} m or more, and ${contract.kind === "harvest" ? `for the grain ${HAULER}` : "a tractor for it"}`;
}

const tows = (list: readonly Vehicle[], tool: Implement) => list.some((v) => v instanceof Puller && v.canTow(tool));
const canHaul = (list: readonly Vehicle[]) => list.some((v) => v instanceof Truck || (v instanceof Trailer && tows(list, v)));

/** What the farm has none of that a contract takes, busy or not, in the middle of a sentence each. */
export function lacks(world: World, contract: Contract): string[] {
    const { list } = world.resource(Vehicles);
    const missing: string[] = [];
    if (isFieldContract(contract)) {
        const { name, widthOf } = TOOLS[contract.kind];
        const wide = list.filter((v) => widthOf(v) >= contract.width);
        const works = (v: Vehicle) =>
            v instanceof Harvester || v instanceof SelfPropelledSprayer || (v instanceof Header ? list.some((c) => c instanceof Harvester && c.canTow(v)) : tows(list, v as Implement));
        if (!wide.length) missing.push(`a ${name} of ${contract.width} m or more`);
        else if (!wide.some(works)) missing.push(contract.kind === "harvest" ? "a combine that takes your header" : `a tractor strong enough for your ${wide[0]!.model.toLowerCase()}`);
    }
    if ((contract.kind === "harvest" || contract.kind === "deliver") && !canHaul(list)) missing.push(HAULER);
    return missing;
}
