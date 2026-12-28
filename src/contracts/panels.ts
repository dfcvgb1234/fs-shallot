import type { World } from "@dylanebert/shallot";
import { calendarAt, dateText, durationText, MONTH, today } from "../economy/clock";
import { center, fieldById, isGrain } from "../fields";
import { harvestStatus } from "../fields/harvest";
import { sowStatus } from "../fields/sowing";
import { workText } from "../fields/status";
import { tillStatus } from "../fields/tillage";
import { treatStatus } from "../fields/treatment";
import { fetchProblem, haulProblem, onTheWay } from "../haul";
import { acceptProblem, type Contract, contractFor, contractProgress, Contracts, contractTitle, type FieldContract, inDays, isFieldContract, needsText, newOffers, startProblem, waysFor, wayText } from ".";

/** What the player is shown of contracts, as plain data (see ../sim/panels). */

const liters = (amount: number) => `${Math.round(amount).toLocaleString("en")} L`;
const dayText = (date: number) => dateText((date - calendarAt(0)) * MONTH);

/** Which work of the player's on a field a contract is. */
export const workOf = ({ kind }: FieldContract) => (kind === "harvest" || kind === "sow" ? kind : kind === "plough" || kind === "cultivate" ? "till" : "treat");
const STATUS = { harvest: harvestStatus, sow: sowStatus, till: tillStatus, treat: treatStatus };

/** What the machines sent to a contract's field are doing: "none", "waiting" for one that is free, or something else. */
const workState = (world: World, contract: FieldContract): string => STATUS[workOf(contract)](world, contract.field).state;

/** How a contract that was taken comes along, in a line or two. */
function progressText(world: World, contract: Contract): string {
    if (!isFieldContract(contract)) {
        const { market, crop, delivered, amount, id } = contract;
        const coming = onTheWay(world, market, crop, id);
        return `${liters(delivered)} brought${coming > 0 ? `, ${liters(coming)} on its way` : ""} · ${Math.floor(contractProgress(world, contract) * 100)}% of ${liters(amount)}`;
    }
    return workState(world, contract) === "none" ? "Not started" : workText(world, contract.field);
}

/** What holds a contract up that was taken, or null. */
function heldUp(world: World, contract: Contract): string | null {
    if (!isFieldContract(contract)) return onTheWay(world, contract.market, contract.crop, contract.id) > 0 ? null : fetchProblem(world, contract.market, contract.crop, contract.amount - contract.delivered);
    if (workState(world, contract) === "none") return startProblem(world, contract);
    return contract.kind === "harvest" && isGrain(contract.crop) ? haulProblem(world, contract.crop, contract.id) : null;
}

/** What the contract is about: a neighbour's field, or a market. */
function subject(world: World, contract: Contract) {
    if (!isFieldContract(contract)) return { kind: "structure" as const, id: (contract.market as unknown as { id: number }).id, at: [contract.market.position[0], contract.market.position[1]] as [number, number] };
    const field = fieldById(world, contract.field);
    return field ? { kind: "field" as const, id: field.id, at: center(field.points) as [number, number] } : null;
}

export function contractData(world: World, contract: Contract) {
    const now = today(world);
    const { id, state, outcome, share, pay, paid } = contract;
    const active = state === "active";
    const work = active && isFieldContract(contract) ? workState(world, contract) : null;
    return {
        id,
        state,
        title: contractTitle(contract),
        for: contractFor(world, contract),
        needs: needsText(contract),
        /** the neighbour whose field it is, or null for grain a market wants, with its price for 1,000 L */
        owner: isFieldContract(contract) ? contract.owner : null,
        price: isFieldContract(contract) ? null : contract.price,
        subject: subject(world, contract),
        /** where the neighbour's grain goes, or null */
        grainTo: isFieldContract(contract) ? (contract.market?.name ?? null) : null,
        pay,
        paid,
        months: durationText(contract.months),
        offerEnds: state === "offered" ? inDays(contract.until - now) : "",
        until: active ? `${dayText(contract.by)}, ${inDays(contract.by - now)}` : "",
        /** why an offer can't be taken, or what holds up one that was, or null */
        problem: state === "offered" ? acceptProblem(world, contract) : active ? heldUp(world, contract) : null,
        /** how it comes along; this changes all the time */
        progress: active ? progressText(world, contract) : "",
        /** the ways to have the work done, while nobody is at it */
        ways: isFieldContract(contract) && work === "none" ? waysFor(world, contract).map((way) => ({ way, text: wayText(contract, way), problem: startProblem(world, contract, way) })) : [],
        /** work that waits for a machine and can be called off, or null */
        waiting: isFieldContract(contract) && work === "waiting" && contract.kind !== "harvest" ? { field: contract.field, work: workOf(contract) as "sow" | "till" | "treat" } : null,
        outcome,
        share,
        ended: state === "ended" ? dayText(contract.ended) : "",
    };
}

/** The contracts in a state, those that press the most first, and how many there are in each. */
export function contracts(world: World, { state }: { state: Contract["state"] }) {
    const { list } = world.resource(Contracts);
    const count = (of: Contract["state"]) => list.filter((c) => c.state === of).length;
    const shown = list.filter((c) => c.state === state).sort((a, b) => (state === "ended" ? b.ended - a.ended : state === "active" ? a.by - b.by : a.until - b.until));
    return { /** whether there are offers the player hasn't seen */ fresh: newOffers(world) > 0, offered: count("offered"), active: count("active"), list: shown.map((c) => contractData(world, c)) };
}

/** The latest news of contracts, or "". */
export const contractNews = (world: World): string => world.resource(Contracts).news;
