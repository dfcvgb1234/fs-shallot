import type { Plugin, World } from "@dylanebert/shallot";
import { Land, ownerName, ownPlots } from "../countryside/land";
import { finishWork, NeighboursPlugin } from "../countryside/neighbours";
import { ClockPlugin, DAYS_PER_MONTH, durationText, today } from "../economy/clock";
import { earn, formatMoney } from "../economy/money";
import { CONTRACT_PENALTY } from "../economy/prices";
import { CROP_TYPES, type Field, Fields } from "../fields";
import { Harvest, harvestProblem, harvestStatus, startHarvest } from "../fields/harvest";
import { cancelSowing, sowProblem, sowStatus, startSowing } from "../fields/sowing";
import { cancelTilling, startTilling, TILLAGE, tillProblem, tillStatus, usableTools } from "../fields/tillage";
import { cancelTreatment, canTreat, startTreatment, TREATMENTS, treatProblem, treatStatus } from "../fields/treatment";
import { bedOf } from "../haul";
import { DREGS } from "../structures";
import { Harvester, type TillageCategory, type Treatment, Vehicles } from "../vehicles";
import { lacks } from "./machines";
import { hasContracts, makeOffers, offerStubble } from "./offers";
import { type Contract, contractOf, Contracts, type ContractWork, type FieldContract, isFieldContract, type Outcome } from "./state";

export * from "./machines";
export * from "./offers";
export * from "./state";

/**
 * Work for others. Neighbours give away work on their fields, which the player does with their own machines, and markets
 * ask for an amount of grain by a day. What isn't taken, or isn't done in time, the neighbours do themselves, unseen.
 */

/** Months from one look for new offers to the next, and from telling the player of some to telling them again. */
const LOOKS = 0.2;
const TELL_AFTER = 1;
/** Contracts that ended which are kept to read. */
const KEPT = 20;

const fieldOf = (world: World, contract: FieldContract): Field | undefined => world.resource(Fields).list.find((f) => f.id === contract.field);

const DOING: Record<ContractWork, string> = { harvest: "harvest", sow: "sow", plough: "plough", cultivate: "cultivate", fertilize: "fertilize", spray: "spray the weeds on" };

/** What a contract is about: "Harvest 8.2 ha of wheat". */
export function contractTitle(contract: Contract): string {
    const { grain } = CROP_TYPES[contract.crop];
    if (!isFieldContract(contract)) return `Bring ${contract.amount.toLocaleString("en")} L of ${grain}`;
    const { kind, area } = contract;
    const doing = `${DOING[kind][0]!.toUpperCase()}${DOING[kind].slice(1)}`;
    const size = `${(area / 10_000).toFixed(1)} ha`;
    if (kind === "sow") return `${doing} ${size} with ${grain}`;
    return `${doing} ${size} of ${kind === "plough" || kind === "cultivate" ? "stubble" : grain}`;
}

/** Whose a contract is: the neighbour or the market. */
export const contractFor = (world: World, contract: Contract): string => (isFieldContract(contract) ? ownerName(world, contract.owner) : contract.market.name);

/** Why an offer can't be taken, or null. */
export function acceptProblem(world: World, contract: Contract): string | null {
    if (contract.state !== "offered") return "It is no longer offered";
    const missing = lacks(world, contract);
    return missing.length ? `You lack ${missing.join(", and ")}` : null;
}

/** Take an offer. From now on the time for it runs. */
export function acceptContract(world: World, id: number): boolean {
    const contract = contractOf(world, id);
    if (!contract || acceptProblem(world, contract)) return false;
    const field = isFieldContract(contract) ? fieldOf(world, contract) : null;
    if (isFieldContract(contract)) {
        if (!field) return false;
        // As the machines will say where they go.
        field.name = `${ownerName(world, contract.owner)}’s field`;
    }
    Object.assign(contract, { state: "active", by: today(world) + contract.months, seen: true });
    world.resource(Contracts).version++;
    world.resource(Fields).version++;
    return true;
}

/** A way to do the work in a contract: with a kind of soil tool, a kind of fertilizer, or the only way there is. */
export type Way = TillageCategory | Treatment | null;

/** The ways the farm can do the work in a contract, the usual one first. */
export function waysFor(world: World, { kind }: FieldContract): Way[] {
    if (kind === "plough") return ["plough"];
    if (kind === "cultivate") {
        const tools = usableTools(world);
        const ways = (["cultivator", "disc-harrow"] as const).filter((tool) => tools[tool]);
        return ways.length ? ways : ["cultivator"];
    }
    if (kind === "fertilize") {
        const ways = (["solid", "liquid"] as const).filter((treatment) => canTreat(world, treatment));
        return ways.length ? ways : ["solid"];
    }
    return [kind === "spray" ? "herbicide" : null];
}

/** What a button for the work in a contract says. */
export function wayText({ kind, crop }: FieldContract, way: Way): string {
    if (kind === "harvest") return "Harvest";
    if (kind === "sow") return `Sow ${CROP_TYPES[crop].name.toLowerCase()}`;
    return way! in TILLAGE ? TILLAGE[way as TillageCategory].verb : way === "herbicide" ? "Spray weeds" : TREATMENTS[way as Treatment].name;
}

/** Why the work in a contract can't be started now, or null. */
export function startProblem(world: World, contract: FieldContract, way: Way = waysFor(world, contract)[0]!): string | null {
    const { kind, field, crop } = contract;
    if (contract.state !== "active") return "Take the contract first";
    if (kind === "harvest") return harvestProblem(world, field);
    if (kind === "sow") return sowProblem(world, field, crop);
    if (kind === "plough" || kind === "cultivate") return tillProblem(world, field, way as TillageCategory);
    return treatProblem(world, field, way as Treatment);
}

/** Send the machines for the work in a contract, as on the farm's own fields. The neighbour supplies what goes on the field. */
export function startWork(world: World, contract: FieldContract, way: Way = waysFor(world, contract)[0]!): boolean {
    const { kind, field, crop } = contract;
    if (startProblem(world, contract, way)) return false;
    if (kind === "harvest") return startHarvest(world, field);
    if (kind === "sow") return startSowing(world, field, crop);
    if (kind === "plough" || kind === "cultivate") return startTilling(world, field, way as TillageCategory);
    return startTreatment(world, field, way as Treatment);
}

/** Whether a field's state says that the work in its contract is done. */
function isDone(world: World, { kind, crop }: FieldContract, field: Field): boolean {
    if (kind === "harvest") return field.crop !== null && field.bareSince !== null;
    if (kind === "sow") return field.crop === crop && field.bareSince === null && ["none", "returning"].includes(sowStatus(world, field.id).state);
    if (kind === "plough" || kind === "cultivate") return field.soil !== "stubble";
    return kind === "fertilize" ? field.fertilized !== null : (field.growth?.sprayed ?? null) !== null;
}

/** How much of a contract is done, 0 to 1. */
export function contractProgress(world: World, contract: Contract): number {
    if (contract.state === "ended") return contract.share;
    if (!isFieldContract(contract)) return Math.min(1, contract.delivered / contract.amount);
    const { kind, field } = contract;
    if (contract.state === "offered") return 0;
    const status = kind === "harvest" ? harvestStatus(world, field) : kind === "sow" ? sowStatus(world, field) : kind === "plough" || kind === "cultivate" ? tillStatus(world, field) : treatStatus(world, field);
    return status.state === "none" ? 0 : status.progress;
}

/** What a contract pays for a share of it: all it says when it is done, or less a penalty when it isn't. */
export const payFor = (contract: Pick<Contract, "pay">, share: number): number => (share >= 1 ? contract.pay : Math.round(contract.pay * share * (1 - CONTRACT_PENALTY)));

/** Have the machines come home from a contract's field, and its owner do what is left of the work. */
function handBack(world: World, contract: FieldContract, field: Field): void {
    cancelSowing(world, field.id);
    cancelTilling(world, field.id);
    cancelTreatment(world, field.id);
    finishWork(world, field, contract.kind, contract.crop);
}

/** End a contract and pay for it. */
function settle(world: World, contract: Contract, outcome: Outcome): void {
    const state = world.resource(Contracts);
    const now = today(world);
    const share = outcome === "done" ? 1 : contractProgress(world, contract);
    const paid = outcome === "sold" ? Math.round(contract.pay * share) : payFor(contract, share);
    Object.assign(contract, { state: "ended", outcome, ended: now, share, paid });
    earn(world, paid);
    const year = Math.floor(now / 12);
    if (state.earned.year !== year) state.earned = { year, amount: 0 };
    state.earned.amount += paid;
    if (isFieldContract(contract) && outcome !== "sold") {
        const field = fieldOf(world, contract);
        if (field && outcome !== "done") handBack(world, contract, field);
        else if (field) {
            field.note = "";
            // It looks after its crop as after all of them.
            if (contract.kind === "sow") Object.assign(field.growth!, { weeds: 0, drilled: false });
        }
    }
    const how = { done: "done", late: "not done in time", "given up": "given up", sold: "the land was sold" }[outcome];
    const part = share >= 1 ? "" : ` for the ${Math.round(share * 100)}% that was done`;
    state.news = `${contractTitle(contract)}: ${how}. ${paid > 0 ? `${contractFor(world, contract)} paid you ${formatMoney(paid)}${part}` : "Nothing is paid"}`;
    const ended = state.list.filter((c) => c.state === "ended").sort((a, b) => b.ended - a.ended);
    const carried = new Set(world.resource(Vehicles).list.map((v) => (v instanceof Harvester ? v.contract : bedOf(v)?.contract)));
    // The haulers still have to know where to take what they have on.
    const old = new Set(ended.slice(KEPT).filter((c) => !carried.has(c.id)));
    state.list = state.list.filter((c) => !old.has(c));
    state.version++;
}

/** Give a contract up: what was done is paid less the penalty, as when time runs out. */
export function giveUp(world: World, id: number): boolean {
    const contract = contractOf(world, id);
    if (contract?.state !== "active") return false;
    settle(world, contract, "given up");
    return true;
}

/** Take back an offer nobody took: its owner does the work after all. */
function withdraw(world: World, contract: Contract): void {
    const state = world.resource(Contracts);
    state.list = state.list.filter((c) => c !== contract);
    state.version++;
    const field = isFieldContract(contract) && fieldOf(world, contract);
    if (field && field.owner === contract.owner) finishWork(world, field, contract.kind, contract.crop);
}

/** The neighbour fetches what is left of their grain in a combine that is done with it. */
function emptyTanks(world: World): void {
    for (const vehicle of world.resource(Vehicles).list) {
        if (!(vehicle instanceof Harvester) || !vehicle.contract || world.resource(Harvest).jobs.some((job) => job.vehicle === vehicle && !job.done)) continue;
        const contract = contractOf(world, vehicle.contract);
        if (contract) contract.delivered += vehicle.grain;
        Object.assign(vehicle, { grain: 0, contract: 0 });
    }
}

/** Say that there are offers, if it is a while since that was said. */
function tell(world: World, offers: readonly Contract[]): void {
    const state = world.resource(Contracts);
    const now = today(world);
    if (!offers.length || state.news || now < state.told + TELL_AFTER) return;
    state.told = now;
    const [first] = offers;
    const more = offers.length - 1;
    state.news = `${contractFor(world, first!)} offers you a contract. ${contractTitle(first!)} for ${formatMoney(first!.pay)}${more ? `, and ${more} more offer${more === 1 ? "" : "s"}` : ""}`;
}

/** Move the contracts along: settle what is done or late, take back old offers and make new ones. */
export function contractsStep(world: World): void {
    const state = world.resource(Contracts);
    const now = today(world);
    emptyTanks(world);
    for (const contract of [...state.list]) {
        if (contract.state === "ended") continue;
        const field = isFieldContract(contract) ? fieldOf(world, contract) : null;
        const sold = isFieldContract(contract) && field?.owner !== contract.owner;
        if (contract.state === "offered") {
            if (sold || now >= contract.until) withdraw(world, contract);
            continue;
        }
        if (sold) settle(world, contract, "sold");
        else if (isFieldContract(contract) ? isDone(world, contract, field!) : contract.delivered >= contract.amount - DREGS) settle(world, contract, "done");
        // A crop that was left standing until nothing was left of it can't be cut any more.
        else if (now >= contract.by || (contract.kind === "harvest" && !field!.crop)) settle(world, contract, "late");
    }
    if (now < state.nextLook || !hasContracts(world) || !ownPlots(world).length) return;
    // A new farm finds a few, and later one comes now and then.
    const first = state.nextLook === 0;
    state.nextLook = now + LOOKS;
    tell(world, makeOffers(world, first ? 3 : 1, first || Math.floor(now / LOOKS) % 5 === 0 ? 1 : 0));
}

/** Offers the player hasn't had the chance to see. */
export const newOffers = (world: World): number => world.resource(Contracts).list.filter((c) => c.state === "offered" && !c.seen).length;

/** Note that the player has seen the offers there are. */
export function lookedAt(world: World): void {
    for (const contract of world.resource(Contracts).list) contract.seen = true;
}

/** "in 12 days", "today" */
export const inDays = (months: number): string => (months * DAYS_PER_MONTH < 1 ? "today" : `in ${durationText(months)}`);

export const ContractsPlugin: Plugin = {
    name: "Contracts",
    dependencies: [ClockPlugin, NeighboursPlugin],
    initialize(world) {
        world.resource(Contracts).leaveStubble = (_, field) => ownPlots(world).length > 0 && world.resource(Land).enforced && offerStubble(world, field);
    },
    systems: [{ name: "Contracts/Run", update: contractsStep }],
};
