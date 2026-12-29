import type { World } from "@dylanebert/shallot";
import { DAYS_PER_MONTH, durationText, monthText, today } from "../economy/clock";
import { borrowable } from "../economy/loans";
import { canAfford, Money } from "../economy/money";
import { CROP_TYPES, fieldAt, type FieldStats, fieldStats } from "../fields";
import { center, polygonArea } from "../fields/geometry";
import { farmableFraction, Terrain, waterFraction } from "../terrain";
import { soilNoise } from "../terrain/soil";
import { askedPrice, Auctions, bidProblem, mayLeave, winner } from "./auction";
import { buyProblem, Land, ownerName, ownPlots, PLAYER, type Plot, plotOf } from "./land";
import { settled } from ".";
import { choiceNow } from "./choice";
import { priceOfSample, sampledPlots, sampleProblem, sampleState } from "./samples";
import { surveyOf } from "./survey";

/** What the player is shown of land, as plain data (see ../sim/panels). */

/** What there is to do or wait for until the soil of a piece of land is known; null when it is. */
export function sample(world: World, { plot: id }: { plot: number }) {
    const plot = plotOf(world, id);
    const state = plot && sampleState(world, plot);
    if (!plot || state === "known") return null;
    const { cost, months } = priceOfSample(world, plot);
    return {
        plot: id,
        /** in how long the results come, or null when none was taken */
        results: state === "lab" ? durationText(plot.sampledAt! - today(world)) : null,
        problem: state === "lab" ? null : sampleProblem(world, id),
        cost,
        takes: durationText(months),
    };
}

/** All land with whose it is, for the map and the lists: null while it is as at version `since`. */
export function land(world: World, { since }: { since: string }) {
    const { plots, neighbours, enforced, fresh, version: changes } = world.resource(Land);
    const version = [changes, enforced, fresh, plots.length].join();
    if (version === since) return null;
    return {
        version,
        /** whether things can only be built on the player's own land */
        enforced,
        /** a new game's land that nobody has looked at yet */
        fresh,
        neighbours,
        plots: plots.map((plot) => ({ id: plot.id, owner: plot.owner, points: plot.points, area: polygonArea(plot.points), sample: sampleState(world, plot) })),
    };
}

/** The soil and slope of the piece of land asked about last: adding up a whole parcel takes a while. */
const Measured = { create: () => ({ id: 0, on: "", stats: null as FieldStats | null }) };

function statsOf(world: World, plot: Plot): FieldStats | null {
    const { map, version, settled } = world.resource(Terrain);
    const last = world.resource(Measured);
    const on = `${version}.${settled}`;
    if (last.id !== plot.id || last.on !== on) Object.assign(last, { id: plot.id, on, stats: map && fieldStats(plot.points, map, soilNoise(map.settings.seed)) });
    return last.stats;
}

/** The card of a piece of land: how large and how good it is, whose it is, and what it costs. */
export function plot(world: World, { id }: { id: number }) {
    const found = plotOf(world, id);
    if (!found) return null;
    const { coming } = world.resource(Auctions);
    const unknown = found.owner === PLAYER ? sample(world, { plot: id }) : null;
    const stats = unknown ? null : statsOf(world, found);
    return {
        id,
        owner: found.owner,
        /** the neighbour whose it is, or null */
        neighbour: found.owner ? ownerName(world, found.owner) : null,
        area: polygonArea(found.points),
        usable: found.usable,
        price: found.price,
        /** why the player can't buy it now, or null */
        problem: buyProblem(world, id),
        /** what there is to do before the soil is known; then the soil, with the crops it suits, best first */
        unknown,
        soil: stats?.soil ? { texture: stats.soil.texture, fertility: stats.soil.fertility, suits: stats.crops.slice(0, 2).map((c) => c.name) } : null,
        /** whether the player goes to its auction, or null when it isn't to be sold at one */
        attending: coming?.plot === id ? coming.attending : null,
    };
}

/** The auction that was announced, or how the last one went. */
export function auctionNews(world: World) {
    const { coming, news, live } = world.resource(Auctions);
    const now = today(world);
    const sold = coming && plotOf(world, coming.plot);
    return {
        news,
        /** whether the player is at one now */
        live: live !== null,
        coming: coming && sold && {
            plot: sold.id, at: center(sold.points), area: polygonArea(sold.points), price: sold.price,
            seller: ownerName(world, coming.seller),
            days: Math.max(0, Math.ceil((coming.at - now) * DAYS_PER_MONTH)), month: monthText(coming.at, now),
            attending: coming.attending,
        },
    };
}

/** The auction the player is at, or null. */
export function auction(world: World) {
    const { live, owed, news } = world.resource(Auctions);
    const sold = live && plotOf(world, live.plot);
    if (!live || !sold) return null;
    const field = fieldAt(world, ...center(sold.points));
    const { over, called, leader, bid, opening } = live;
    return {
        plot: { id: sold.id, area: polygonArea(sold.points), usable: sold.usable, price: sold.price, with: field ? (field.crop ? `A field of ${CROP_TYPES[field.crop].grain}` : "A bare field") : "Grazing land" },
        seller: ownerName(world, live.seller),
        over, called, bid, opening, news,
        /** what the next bid has to be */
        asked: askedPrice(live),
        leader: leader === null ? null : ownerName(world, leader),
        /** whether the highest bid is the player's, and whether that has won it */
        leads: leader === PLAYER,
        won: winner(live) === PLAYER,
        /** the last bids, the latest first */
        bids: live.bids.slice(0, 5).map(({ who, amount }) => ({ who, name: ownerName(world, who), amount })),
        problem: bidProblem(world, live),
        /** what the player has yet to pay for it, and whether they can without a loan */
        owed: owed && { amount: owed.amount, affordable: canAfford(world, owed.amount) },
        mayLeave: mayLeave(world),
        balance: Math.round(world.resource(Money).balance),
        borrowable: borrowable(world),
    };
}

/** What the soil samples told of the player's land, place by place: null while it is as at version `since`. */
export function soil(world: World, { since }: { since: string }) {
    const { map, version: made, settled: reshaped } = world.resource(Terrain);
    const [own, sampled] = [ownPlots(world), map ? sampledPlots(world) : []];
    const lab = own.some((p) => sampleState(world, p) === "lab");
    const version = [made, reshaped, own.length, lab, ...sampled.map((p) => p.id)].join();
    if (version === since) return null;
    return { version, size: map?.settings.size ?? 0, owned: own.length, lab, plots: sampled.map((p) => ({ id: p.id, ...surveyOf(world, p, map!) })) };
}

/** The map as it was asked for last, and how far that is. */
export function map(world: World) {
    const { map: there, settings, pendingAt, inFlight, ready } = world.resource(Terrain);
    return {
        choice: choiceNow(world),
        /** whether its land is there */
        there: there?.settings.seed === settings.seed,
        /** whether nothing of it is still being made, its roads and markets included */
        finished: pendingAt < 0 && !inFlight && !ready && settled(world),
    };
}

/** What the map there is has to offer, as shares of it: null while it is as at version `since`. */
export function mapWorth(world: World, { since }: { since: string }) {
    const { map: there, version: made, settled: reshaped } = world.resource(Terrain);
    const version = `${made}.${reshaped}`;
    return !there || version === since ? null : { version, farmable: farmableFraction(there), water: waterFraction(there) };
}
