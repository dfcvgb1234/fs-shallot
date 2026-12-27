import type { Plugin, World } from "@dylanebert/shallot";
import { setInputEnabled } from "@dylanebert/shallot/input";
import { contractOn } from "../contracts/state";
import { type Calendar, Clock, ClockPlugin, today } from "../economy/clock";
import { borrowProblem } from "../economy/loans";
import { canAfford, formatMoney, spend } from "../economy/money";
import { type Field, Fields } from "../fields";
import { center, type Point2, pointInPolygon } from "../fields/geometry";
import { Land, ownerName, ownPlots, PLAYER, type Plot, plotOf } from "./land";

/** Neighbours sell a piece of land now and then, to whoever bids most for it. */

/** Months from one auction to the news of the next, at least and at most, and from the news to the auction. */
const BETWEEN = [3, 7] as const;
const NOTICE = 1;
/** The first price asked, and the least the seller takes, as shares of what the land is worth. */
const OPENING = 0.7;
const RESERVE = [0.8, 0.95] as const;

/** Someone in the room, and the most they will pay: that is theirs to know. */
export interface Bidder {
    id: number;
    top: number;
}

/** An auction under way. It runs in real time, whatever the game's speed. */
export interface Auction {
    plot: number;
    seller: number;
    bidders: Bidder[];
    /** the first price asked, how much each bid adds, and the least it is sold for */
    opening: number;
    step: number;
    reserve: number;
    /** the highest bid, or 0, and who made it */
    bid: number;
    leader: number | null;
    /** every bid, the last one first */
    bids: { who: number; amount: number }[];
    /** times the auctioneer has called since the last bid; the third call ends it */
    called: number;
    /** seconds until someone does something */
    wait: number;
    over: boolean;
}

/** What the next bid has to be. */
export const askedPrice = (a: Auction): number => (a.bid ? a.bid + a.step : a.opening);

export function makeAuction(plot: Pick<Plot, "id" | "price">, seller: number, bidders: Bidder[], random: () => number): Auction {
    const round = (v: number) => Math.round(v / 500) * 500;
    const reserve = round(plot.price * (RESERVE[0] + (RESERVE[1] - RESERVE[0]) * random()));
    return { plot: plot.id, seller, bidders, opening: round(plot.price * OPENING), step: Math.max(500, round(plot.price * 0.03)), reserve, bid: 0, leader: null, bids: [], called: 0, wait: 4, over: false };
}

/** Bid what is asked. Nobody bids against themselves. */
export function placeBid(a: Auction, who: number): boolean {
    if (a.over || a.leader === who) return false;
    a.bid = askedPrice(a);
    a.leader = who;
    a.bids.unshift({ who, amount: a.bid });
    a.called = 0;
    return true;
}

/** Let `seconds` go by: a neighbour bids, or the auctioneer calls once, twice, and that is that. */
export function tickAuction(a: Auction, seconds: number, random: () => number): void {
    if (a.over) return;
    a.wait -= seconds;
    if (a.wait > 0) return;
    const keen = a.bidders.filter((b) => b.id !== a.leader && b.top >= askedPrice(a));
    // They think it over, all the more when it gets near what they want to pay.
    if (keen.length && random() < 0.85) {
        placeBid(a, keen[Math.floor(random() * keen.length)]!.id);
        a.wait = 1.5 + random() * 2;
        return;
    }
    a.called++;
    a.wait = 2.5;
    if (a.called >= 3) a.over = true;
}

/** Who has bought it, or null when it stays with the seller. */
export const winner = (a: Auction): number | null => (a.over && a.leader !== null && a.bid >= a.reserve ? a.leader : null);

export const Auctions = {
    create: () => ({
        /** when the next one is announced, or null before the first map */
        next: null as Calendar | null,
        /** the one that was announced, and whether the player is going */
        coming: null as { plot: number; seller: number; at: Calendar; attending: boolean } | null,
        /** the one the player is at */
        live: null as Auction | null,
        /** what the player won and has yet to pay for */
        owed: null as { plot: number; seller: number; amount: number } | null,
        /** whether game time was already stopped when it began */
        paused: false,
        /** the menu is open over it: nobody bids meanwhile */
        held: false,
        /** how the last one ended, for the player to read, or "" */
        news: "",
        /** bumped on any change the UI should show */
        version: 0,
        random: Math.random as () => number,
        /** seconds on the wall clock, and at the last look: the engine's own time runs slow when frames take long */
        clock: () => performance.now() / 1000,
        looked: 0,
    }),
};

const between = (random: () => number) => BETWEEN[0] + (BETWEEN[1] - BETWEEN[0]) * random();
const apart = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A neighbour's piece of land to sell, more likely one near the player's; nobody sells their last. */
function pickPlot(world: World, random: () => number): Plot | null {
    const { plots } = world.resource(Land);
    const count = new Map<number, number>();
    for (const { owner } of plots) if (owner) count.set(owner, (count.get(owner) ?? 0) + 1);
    const own = ownPlots(world).map((p) => center(p.points));
    const open = plots
        // Land that the player has work on, or could have, stays with its owner until that is done.
        .filter((p) => p.owner && count.get(p.owner)! > 1 && !fieldsOn(world, p).some((f) => contractOn(world, f.id)))
        .map((plot) => ({ plot, luck: random() * (own.length ? 1 / (300 + Math.min(...own.map((o) => apart(o, center(plot.points))))) : 1) }));
    return open.length ? open.reduce((a, b) => (b.luck > a.luck ? b : a)).plot : null;
}

/** Announce an auction for a month from now, or `notice` months. Returns whether there is anything to sell. */
export function announce(world: World, notice = NOTICE): boolean {
    const state = world.resource(Auctions);
    const plot = pickPlot(world, state.random);
    state.next = null;
    if (!plot || state.live) {
        state.next = today(world) + between(state.random);
        return false;
    }
    state.coming = { plot: plot.id, seller: plot.owner!, at: today(world) + notice, attending: false };
    state.news = "";
    state.version++;
    return true;
}

/** Say whether the player will be at the auction that was announced. */
export function attend(world: World, going: boolean): void {
    const state = world.resource(Auctions);
    if (!state.coming) return;
    state.coming.attending = going;
    state.version++;
}

/** The neighbours who come to bid. Land close to their own is worth more to them. */
function biddersFor(world: World, plot: Plot, random: () => number): Bidder[] {
    const { neighbours, plots } = world.resource(Land);
    const at = center(plot.points);
    return neighbours
        .filter((n) => n.id !== plot.owner)
        .map(({ id }) => {
            const nearest = Math.min(...plots.filter((p) => p.owner === id).map((p) => apart(center(p.points), at)));
            return { id, top: plot.price * (0.65 + 0.3 / (1 + nearest / 800) + 0.35 * random()) };
        });
}

/** The fields on a piece of land. */
const fieldsOn = (world: World, plot: Plot): Field[] => world.resource(Fields).list.filter((f) => f.owner === plot.owner && pointInPolygon(...center(f.points), plot.points));

/** Hand land over to its new owner, with its fields and what stands on them. */
export function handOver(world: World, plot: Plot, to: number): void {
    const fields = world.resource(Fields);
    for (const field of fieldsOn(world, plot)) {
        field.owner = to;
        // From now on it is in the player's own list.
        if (to === PLAYER) field.name = `Field ${fields.nextId++}`;
    }
    plot.owner = to;
    fields.version++;
    world.resource(Land).version++;
}

/** What a bid that won comes to, for the news. */
const wonText = (plot: number, amount: number) => `Plot ${plot} is yours for ${formatMoney(amount)}`;

/** Whether the player could pay an amount in one way or the other. */
const canPay = (world: World, amount: number) => canAfford(world, amount) || borrowProblem(world, amount) === null;

/** Pay for the land the player won, on a `loan` or not. Returns whether it is theirs now. */
export function settleAuction(world: World, loan?: number): boolean {
    const state = world.resource(Auctions);
    const plot = state.owed && plotOf(world, state.owed.plot);
    if (!state.owed || !plot || !spend(world, state.owed.amount)) return false;
    handOver(world, plot, PLAYER);
    plot.loan = loan;
    state.news = wonText(plot.id, state.owed.amount);
    state.owed = null;
    state.version++;
    return true;
}

/** End an auction that is over: a neighbour pays at once, the player chooses how (see `settleAuction`). */
function conclude(world: World, a: Auction): void {
    const state = world.resource(Auctions);
    const plot = plotOf(world, a.plot);
    const to = winner(a);
    const sold = plot && to !== null;
    if (sold && to === PLAYER) state.owed = { plot: a.plot, seller: a.seller, amount: a.bid };
    else if (sold) handOver(world, plot, to);
    state.news = !sold ? `Plot ${a.plot} wasn't sold: ${ownerName(world, a.seller)} keeps it` : to === PLAYER ? wonText(a.plot, a.bid) : `${ownerName(world, to)} bought plot ${a.plot} for ${formatMoney(a.bid)}`;
    state.next = today(world) + between(state.random);
    state.version++;
}

/** The player bids what is asked, if they can pay it, on a loan or not. */
export function playerBid(world: World): boolean {
    const { live } = world.resource(Auctions);
    if (!live || !canPay(world, askedPrice(live)) || !placeBid(live, PLAYER)) return false;
    live.wait = 1.5 + world.resource(Auctions).random() * 1.5;
    world.resource(Auctions).version++;
    return true;
}

/** Start the auction that was announced: with the player there, or at once among the neighbours. */
export function holdAuction(world: World): void {
    const state = world.resource(Auctions);
    const { coming, random } = state;
    state.coming = null;
    const plot = coming && plotOf(world, coming.plot);
    if (!plot || plot.owner !== coming.seller) {
        state.next = today(world) + between(random);
        return;
    }
    const auction = makeAuction(plot, coming.seller, biddersFor(world, plot, random), random);
    state.version++;
    if (!coming.attending) {
        while (!auction.over) tickAuction(auction, Infinity, random);
        conclude(world, auction);
        return;
    }
    const clock = world.resource(Clock);
    state.live = auction;
    state.paused = clock.paused;
    clock.paused = true;
    // Going ahead in time ends here.
    clock.ahead = 0;
}

/** Why the player can't bid what is asked, or null. */
export const bidProblem = (world: World, a: Auction): string | null => (canPay(world, askedPrice(a)) ? null : "You can't pay or borrow enough to bid");

/** Whether the player may go: not before it is over, nor without paying for what they won, if they can. */
export function mayLeave(world: World): boolean {
    const { live, owed } = world.resource(Auctions);
    return !!live?.over && !(owed && canPay(world, owed.amount));
}

/** Leave an auction that is over; the game goes on. */
export function leaveAuction(world: World): void {
    const state = world.resource(Auctions);
    if (!mayLeave(world)) return;
    state.live = state.owed = null;
    // The player has seen how it went.
    state.news = "";
    state.version++;
    world.resource(Clock).paused = state.paused;
    setInputEnabled(world, true);
}

export const AuctionPlugin: Plugin = {
    name: "Auction",
    dependencies: [ClockPlugin],
    systems: [
        {
            name: "Auction/Run",
            update(world) {
                const state = world.resource(Auctions);
                const { enforced, neighbours } = world.resource(Land);
                if (!enforced || !neighbours.length) return;
                const { live } = state;
                const time = state.clock();
                // One long wait, as in a hidden tab, is not to end it.
                const seconds = Math.min(time - state.looked, 1);
                state.looked = time;
                if (live) {
                    // Time stands still, whatever is pressed.
                    world.resource(Clock).paused = true;
                    // The menu gives the controls back when it closes.
                    setInputEnabled(world, false);
                    if (live.over || state.held) return;
                    const { called } = live;
                    const { length } = live.bids;
                    tickAuction(live, seconds, state.random);
                    if (live.over) conclude(world, live);
                    else if (live.called !== called || live.bids.length !== length) state.version++;
                    return;
                }
                const now = today(world);
                if (state.coming) {
                    if (now >= state.coming.at) holdAuction(world);
                } else if (state.next === null) state.next = now + between(state.random);
                else if (now >= state.next) announce(world);
            },
        },
    ],
};
