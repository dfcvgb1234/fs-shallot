import type { World } from "@dylanebert/shallot";
import type { Calendar } from "../economy/clock";
import type { Crop, Field, Grain } from "../fields";
import type { Market } from "../structures";
import { Harvester, Trailer, Truck, Vehicles } from "../vehicles";

/** Work for others: what the contracts are, and whose a field's work and a load of grain are. Making and settling them is in ./index. */

/** Work on a neighbour's field that they give away. */
export const CONTRACT_WORK = ["harvest", "sow", "plough", "cultivate", "fertilize", "spray"] as const;
export type ContractWork = (typeof CONTRACT_WORK)[number];

/** Everything that is done on fields. What isn't given away is for one's own fields alone. */
export type Work = ContractWork | "seedbed" | "mow" | "bale" | "water" | "manure" | "plough up";

/** How a contract ended: all done in time, too late, given up by the player, or because the land was sold. */
export type Outcome = "done" | "late" | "given up" | "sold";

interface Deal {
    /** from 1; loads of grain that aren't the farm's carry it */
    id: number;
    state: "offered" | "active" | "ended";
    /** euros for all of it */
    pay: number;
    /** until when it can be taken, and how long there is for it from then on */
    until: Calendar;
    months: number;
    /** the last day for it, once it is taken */
    by: Calendar;
    /** whether the player has had the chance to see it */
    seen: boolean;
    /** where it takes grain to */
    market: Market | null;
    /** liters that got there, or were fetched out of a combine's tank */
    delivered: number;
    outcome: Outcome | null;
    /** when it ended, how much was done by then, 0 to 1, and what was paid */
    ended: Calendar;
    share: number;
    paid: number;
}

/** A neighbour's field that wants work. They supply what goes on it, and what comes off it is theirs. */
export interface FieldContract extends Deal {
    kind: ContractWork;
    field: number;
    /** the neighbour whose it is */
    owner: number;
    /** what is cut, sown or grows there, or on stubble what grew */
    crop: Crop;
    /** m² */
    area: number;
    /** how large machines it takes, 0 to 2, and how wide, in meters */
    size: number;
    width: number;
}

/** A market that wants an amount of one grain, at more than its usual price. */
export interface CropContract extends Deal {
    kind: "deliver";
    market: Market;
    crop: Grain;
    /** liters */
    amount: number;
    /** euros for 1,000 L */
    price: number;
}

export type Contract = FieldContract | CropContract;

export const Contracts = {
    create: () => ({
        /** the offers, those taken, and the last that ended */
        list: [] as Contract[],
        nextId: 1,
        /** when to look for new offers */
        nextLook: 0 as Calendar,
        /** what is new, for the player to read, or "", and when offers were last told of */
        news: "",
        told: -Infinity as Calendar,
        /** euros earned with them in a year */
        earned: { year: 0, amount: 0 },
        /** asks whether a neighbour leaves the stubble of a field that was just cut to the player: filled in by ./index */
        leaveStubble: null as ((world: World, field: Field) => boolean) | null,
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

export const contractOf = (world: World, id: number): Contract | null => world.resource(Contracts).list.find((c) => c.id === id) ?? null;

export const isFieldContract = (contract: Contract): contract is FieldContract => contract.kind !== "deliver";

/** The contract a field is in, offered or taken. Meanwhile its owner leaves it alone. */
export const contractOn = (world: World, field: number): FieldContract | null =>
    world.resource(Contracts).list.find((c): c is FieldContract => isFieldContract(c) && c.field === field && c.state !== "ended") ?? null;

/** The contract the player has taken for a field, or null. */
export function takenOn(world: World, field: number): FieldContract | null {
    const contract = contractOn(world, field);
    return contract?.state === "active" ? contract : null;
}

/** The markets' contracts the player has taken, the most pressing first. */
export const deliveries = (world: World): CropContract[] =>
    world
        .resource(Contracts)
        .list.filter((c): c is CropContract => c.kind === "deliver" && c.state === "active")
        .sort((a, b) => a.by - b.by);

/** Whether the player may do some work on a field: anything on their own, on a neighbour's just what they have a contract for. */
export function mayWork(world: World, field: Pick<Field, "id" | "owner">, work: Work, crop?: Crop): boolean {
    if (!field.owner) return true;
    const contract = takenOn(world, field.id);
    return contract !== null && contract.kind === work && (work !== "sow" || crop === undefined || crop === contract.crop);
}

/** Why the player may not do some work on a field, or null. */
export function notAllowed(world: World, field: Pick<Field, "id" | "owner">, work: Work, crop?: Crop): string | null {
    if (mayWork(world, field, work, crop)) return null;
    return takenOn(world, field.id) ? "That isn't in the contract" : "It isn't your field";
}

/** Forget every contract, as on a new map. The neighbours' grain on the vehicles went with the old one. */
export function dropContracts(world: World): void {
    const state = world.resource(Contracts);
    for (const vehicle of world.resource(Vehicles).list) if (vehicle instanceof Harvester && vehicle.contract) Object.assign(vehicle, { grain: 0, contract: 0 });
    for (const vehicle of world.resource(Vehicles).list) if ((vehicle instanceof Truck || vehicle instanceof Trailer) && vehicle.bed.contract) Object.assign(vehicle.bed, { load: 0, contract: 0 });
    Object.assign(state, { list: [], news: "", nextLook: 0, told: -Infinity });
    state.version++;
}
