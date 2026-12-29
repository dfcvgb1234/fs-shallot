import type { World } from "@dylanebert/shallot";
import { Countryside } from "../countryside";
import { Auctions } from "../countryside/auction";
import { Land, ownPlots, plotAt } from "../countryside/land";
import { cutAt, planOf } from "../countryside/neighbours";
import { type Calendar, nextMonth, today } from "../economy/clock";
import { Difficulty } from "../economy/difficulty";
import { markets, priceNow } from "../economy/market";
import { contractPay, CROP_CONTRACT_EXTRA } from "../economy/prices";
import { CROP_TYPES, type Field, Fields, GRAINS, type Grain, sowWindows } from "../fields";
import { center, type Point2, polygonArea } from "../fields/geometry";
import { untimely } from "../fields/treatment";
import { weedCover } from "../fields/weeds";
import { distance, nearest } from "../hitching";
import { stockOf } from "../structures";
import { Terrain } from "../terrain";
import { mulberry32 } from "../terrain/noise";
import type { Treatment } from "../vehicles";
import { lacks, sizeFor } from "./machines";
import { type Contract, type ContractWork, contractOn, Contracts, type CropContract, type FieldContract, isFieldContract } from "./state";

/** What work neighbours and markets have to give away: it follows the season, the map's seed, and where the player farms. */

/** Most offers of each kind there are at a time. */
export const FIELD_OFFERS = 4;
export const CROP_OFFERS = 2;
/** Months an offer stands, at the most and at the least. */
const STANDS = 0.8;
const SHORTEST = 0.15;
/** Meters from the farm within which a neighbour leaves stubble to the player, and the share of those that do. */
const NEARBY = 2500;
const LEAVES = 0.6;
/** Weeds a neighbour gives away to spray: how weedy it would get, and the most ground they may cover by then. */
const WEEDY = [0.45, 0.8] as const;
const MOST_COVER = 0.35;
/** Liters a market asks for: what a small or middling farm harvests off a few hectares. */
const CROP_AMOUNT = [15_000, 60_000] as const;

/** A number from 0 to 1 that is the same every time for a map, a date (to the week) and what it is for. */
function chance(world: World, now: Calendar, what: number): number {
    const { seed } = (world.resource(Terrain).map ?? world.resource(Terrain)).settings;
    return mulberry32(seed * 31 + Math.floor(now * 4) * 104_729 + what * 7919)();
}

/** Where the player farms, or will: the middles of their pieces of land. */
function farmAt(world: World): Point2[] {
    const own = ownPlots(world).map((plot) => center(plot.points));
    return own.length ? own : [world.resource(Countryside).start ?? [0, 0]];
}
const fromFarm = (world: World, at: Point2) => Math.min(...farmAt(world).map((own) => distance(own, at)));

const open = (world: World): Contract[] => world.resource(Contracts).list.filter((c) => c.state === "offered");

const blank = (now: Calendar, stands: number) => ({ state: "offered", until: now + stands, by: Infinity, seen: false, delivered: 0, outcome: null, ended: 0, share: 0, paid: 0 }) as const;

/** Until when a field could be offered for a treatment, so that it is in time still when that is taken on the last day. Null when it is too late, or too early. */
function timelyUntil(field: Field, treatment: Treatment, now: Calendar): Calendar | null {
    if (untimely(field, treatment, now) !== null) return null;
    const stands = [STANDS, STANDS / 2, STANDS / 4].find((months) => untimely(field, treatment, now + months) === null);
    return stands ? now + stands : null;
}

/** What a field wants done now that its owner could give away, and until when, or null. */
function needOf(world: World, field: Field, now: Calendar): { kind: ContractWork; until: Calendar; weeds?: number } | null {
    const { crop, growth } = field;
    const luck = chance(world, now, field.id);
    if (crop && growth && field.bareSince === null) {
        if (growth.sward) return null;
        if (growth.ripe <= now) return growth.kept === null ? { kind: "harvest", until: cutAt(field, growth) } : null;
        const weedy = { ...growth, weeds: WEEDY[0] + (WEEDY[1] - WEEDY[0]) * luck };
        const spray = growth.weeds || weedCover(weedy, now) > MOST_COVER ? null : timelyUntil({ ...field, growth: weedy }, "herbicide", now);
        const fertilize = untimely(field, "liquid", now) === null ? timelyUntil(field, "solid", now) : null;
        if (spray && (!fertilize || luck < 0.5)) return { kind: "spray", until: spray, weeds: weedy.weeds };
        return fertilize === null ? null : { kind: "fertilize", until: fertilize };
    }
    if (field.soil !== "worked") return null;
    const plan = planOf(world, field);
    const month = ((Math.floor(now) % 12) + 12) % 12;
    const window = sowWindows(plan.crop).find(([from, to]) => month >= from && month <= to);
    // A month's end is near enough for somebody to set out in time.
    return window ? { kind: "sow", until: Math.floor(now) + window[1] - month + 1 - SHORTEST } : null;
}

/** Work out the contract for some work on a field. Null when it is too large for any machine. */
function fieldContract(world: World, field: Field, kind: ContractWork, until: Calendar): FieldContract | null {
    const now = today(world);
    const at = center(field.points);
    const area = polygonArea(field.points);
    const machines = sizeFor(kind, area);
    if (!machines) return null;
    const crop = kind === "sow" ? planOf(world, field).crop : (field.crop ?? field.previous ?? "wheat");
    return {
        ...blank(now, Math.min(until - now, STANDS)),
        ...machines,
        id: 0,
        kind,
        field: field.id,
        owner: field.owner,
        crop,
        area,
        pay: Math.round((contractPay(kind, area, machines.size, fromFarm(world, at)) * world.resource(Difficulty).paid) / 10) * 10,
        market: kind === "harvest" ? nearest(markets(world), at) : null,
    };
}

function put(world: World, contract: Contract): Contract {
    const state = world.resource(Contracts);
    contract.id = state.nextId++;
    state.list.push(contract);
    state.version++;
    return contract;
}

/** Whether a field could be given away: its land isn't about to be sold. */
function settledOn(world: World, field: Field): boolean {
    const { coming, live, owed } = world.resource(Auctions);
    const plot = plotAt(world, ...center(field.points));
    return !plot || ![coming, live, owed].some((sale) => sale?.plot === plot.id);
}

/** Have the neighbour who wants something done soonest, nearest to the farm, offer it. Work the farm has the machines for goes first. */
export function offerField(world: World): FieldContract | null {
    const now = today(world);
    let best: { contract: FieldContract; field: Field; weeds?: number; score: number } | null = null;
    for (const field of world.resource(Fields).list) {
        if (!field.owner || contractOn(world, field.id) || !settledOn(world, field)) continue;
        const need = needOf(world, field, now);
        const contract = need && need.until - now >= SHORTEST && fieldContract(world, field, need.kind, need.until);
        // Of harvests just begun not all fields lie open: a kind of work is offered on one or two at a time.
        if (!contract || (contract.kind === "harvest" && !contract.market) || open(world).filter((c) => c.kind === contract.kind).length >= 2) continue;
        const score = (300 + fromFarm(world, center(field.points))) * (0.5 + chance(world, now, field.id + 1e6)) * (lacks(world, contract).length ? 2 : 1);
        if (!best || score < best.score) best = { contract, field, weeds: need.weeds, score };
    }
    if (!best) return null;
    if (best.weeds) best.field.growth!.weeds = best.weeds;
    return put(world, best.contract) as FieldContract;
}

/** Whether a neighbour leaves the stubble of a field they just cut to the player: they offer the work on it. */
export function offerStubble(world: World, field: Field): boolean {
    const now = today(world);
    const luck = chance(world, now, field.id + 2e6);
    if (luck > LEAVES || fromFarm(world, center(field.points)) > NEARBY || !settledOn(world, field)) return false;
    if (open(world).filter((c) => c.kind === "plough" || c.kind === "cultivate").length >= 2) return false;
    // Ploughing takes long, but has to be over by the end of the spring sowing.
    const plough = luck < LEAVES / 2 ? fieldContract(world, field, "plough", now + STANDS) : null;
    const inTime = plough && now + STANDS + plough.months <= nextMonth(now, 3);
    const contract = inTime ? plough : fieldContract(world, field, "cultivate", now + STANDS);
    if (!contract) return false;
    put(world, contract);
    return true;
}

/** How long a market gives for a grain: until it is harvested and brought, or less when the farm has it in store. Null when it isn't the time for it. */
function deliveryMonths(world: World, crop: Grain, now: Calendar): number | null {
    if (stockOf(world, crop) >= CROP_AMOUNT[0]) return 1.5;
    const [from, to] = CROP_TYPES[crop].harvest;
    const month = ((now % 12) + 12) % 12;
    // From a month before the harvest until two after it.
    return month >= from - 1 && month < to + 3 ? Math.max(1.5, to + 2 - month) : null;
}

/** Have a market ask for some grain. */
export function offerCrop(world: World): CropContract | null {
    const now = today(world);
    const luck = (what: number) => chance(world, now, 3e6 + what);
    const taken = world.resource(Contracts).list.filter((c) => c.state !== "ended" && !isFieldContract(c));
    const choices = markets(world).flatMap((market) => GRAINS.map((crop) => ({ market, crop, months: deliveryMonths(world, crop, now) })));
    const free = choices
        .filter(({ market, crop, months }) => months !== null && !taken.some((c) => c.crop === crop || c.market === market))
        .map((choice, i) => ({ ...choice, score: (500 + fromFarm(world, choice.market.position)) * (0.3 + luck(i)) }))
        .sort((a, b) => a.score - b.score)[0];
    if (!free) return null;
    const { market, crop } = free;
    const stock = stockOf(world, crop);
    const [least, most] = CROP_AMOUNT;
    const wanted = least + (most - least) * luck(100);
    const amount = Math.round((stock >= least ? Math.min(wanted, stock) : wanted) / 1000) * 1000;
    const extra = CROP_CONTRACT_EXTRA[0] + (CROP_CONTRACT_EXTRA[1] - CROP_CONTRACT_EXTRA[0]) * luck(101);
    const price = Math.round(priceNow(world, market.trade[crop]) * (1 + extra));
    return put(world, { ...blank(now, STANDS), id: 0, kind: "deliver", market, crop, amount, price, months: free.months!, pay: Math.round((amount / 1000) * price) }) as CropContract;
}

/** Whether there is anybody to give work away: not in the sandbox, nor on a map whose land isn't anyone's. */
export const hasContracts = (world: World): boolean => world.resource(Land).enforced;

/** Make up to so many new offers, as far as there is room and need for them. Returns them. */
export function makeOffers(world: World, fields = FIELD_OFFERS, crops = CROP_OFFERS): Contract[] {
    const made: Contract[] = [];
    if (!hasContracts(world)) return made;
    const room = (most: number, field: boolean) => most - open(world).filter((c) => isFieldContract(c) === field).length;
    for (let i = Math.min(fields, room(FIELD_OFFERS, true)); i > 0; i--) {
        const offer = offerField(world);
        if (!offer) break;
        made.push(offer);
    }
    for (let i = Math.min(crops, room(CROP_OFFERS, false)); i > 0; i--) {
        const offer = offerCrop(world);
        if (!offer) break;
        made.push(offer);
    }
    return made;
}
