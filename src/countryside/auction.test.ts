import { describe, expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock, MONTH, today } from "../economy/clock";
import { makeOffer, mostDebt } from "../economy/credit";
import { buyOnLoan, Loans } from "../economy/loans";
import { Money } from "../economy/money";
import { createField, Fields, ownFields, plant, standingRipe } from "../fields";
import { seedChance } from "../sim/chance";
import { DEFAULT_SETTINGS, generateHeightmap, Terrain } from "../terrain";
import { mulberry32 } from "../terrain/noise";
import { announce, askedPrice, attend, type Auction, AuctionPlugin, Auctions, type Bidder, leaveAuction, makeAuction, mayLeave, placeBid, playerBid, settleAuction, tickAuction, winner } from "./auction";
import { Land, PLAYER, type Plot, plotOf } from "./land";

const map = generateHeightmap({ ...DEFAULT_SETTINGS, size: 1024 });
const PRICE = 100_000;
const runOut = (a: Auction, random: () => number) => {
    for (let i = 0; i < 5000 && !a.over; i++) tickAuction(a, 1, random);
    return a;
};

describe("bidding", () => {
    test("nobody goes over what they will pay, and the keenest gets it", () => {
        for (let seed = 1; seed <= 200; seed++) {
            const random = mulberry32(seed);
            const bidders: Bidder[] = [2, 3, 4].map((id) => ({ id, top: PRICE * (0.6 + 0.6 * random()) }));
            const a = runOut(makeAuction({ id: 1, price: PRICE }, 1, bidders, random), random);
            expect(a.over).toBe(true);
            for (const { who, amount } of a.bids) expect(amount).toBeLessThanOrEqual(bidders.find((b) => b.id === who)!.top);
            const amounts = a.bids.map((b) => b.amount);
            expect(amounts).toEqual([...amounts].sort((x, y) => y - x));
            // Nobody is outbid by themselves.
            a.bids.forEach((b, i) => expect(b.who).not.toBe(a.bids[i + 1]?.who));
            expect(winner(a)).toBe(a.bid >= a.reserve ? a.leader : null);
        }
    });

    test("it stays with the seller when nobody bids enough", () => {
        const a = runOut(makeAuction({ id: 1, price: PRICE }, 1, [{ id: 2, top: PRICE * 0.72 }], () => 0.5), () => 0.5);
        expect(a.bids.length).toBe(1);
        expect(winner(a)).toBeNull();
        expect(runOut(makeAuction({ id: 1, price: PRICE }, 1, [], () => 0.5), () => 0.5).leader).toBeNull();
    });

    test("a bid starts the calls over, and none counts after the last", () => {
        const a = makeAuction({ id: 1, price: PRICE }, 1, [], () => 0.5);
        tickAuction(a, 4, () => 0.5);
        tickAuction(a, 2.5, () => 0.5);
        expect([a.called, a.over]).toEqual([2, false]);
        expect(placeBid(a, PLAYER)).toBe(true);
        expect([a.called, a.bid]).toEqual([0, a.opening]);
        expect(placeBid(a, PLAYER)).toBe(false);
        runOut(a, () => 0.5);
        expect(placeBid(a, 2)).toBe(false);
    });
});

const square = (x: number): [number, number][] => [[x, 0], [x + 100, 0], [x + 100, 100], [x, 100]];
const plot = (id: number, owner: number | null): Plot => ({ id, points: square(id * 110), usable: 10_000, price: PRICE, owner }) as Plot;

async function withWorld(run: (world: World, step: (months?: number, seconds?: number) => void) => void): Promise<void> {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        world.resource(Terrain).map = map;
        Object.assign(world.resource(Land), { enforced: true, neighbours: [{ id: 1, name: "Holt" }, { id: 2, name: "Dunn" }], plots: [plot(1, 1), plot(2, 1), plot(3, 2)] });
        seedChance(world, 3);
        let time = 0;
        world.resource(Auctions).clock = () => time;
        const step = (months = 0, seconds = 0) => {
            const clock = world.resource(Clock);
            if (!clock.paused) clock.elapsed += months * MONTH;
            time += seconds;
            AuctionPlugin.systems![0]!.update!(world);
        };
        run(world, step);
    } finally {
        app.dispose();
    }
}

describe("land for sale", () => {
    test("one is announced a month ahead, now and then, and the neighbours settle it by themselves", () =>
        withWorld((world, step) => {
            const state = world.resource(Auctions);
            step();
            const first = state.next!;
            expect(first - today(world)).toBeGreaterThanOrEqual(3);
            expect(first - today(world)).toBeLessThanOrEqual(7);
            step(first - today(world) + 0.01);
            expect(state.coming!.at - today(world)).toBeCloseTo(1);
            // Only Holt has more than one piece.
            expect(state.coming!.seller).toBe(1);
            const { balance } = world.resource(Money);
            step(1.01);
            expect([state.live, state.coming]).toEqual([null, null]);
            expect(state.news).toMatch(/^Dunn bought plot \d for €|^Plot \d wasn't sold/);
            expect(world.resource(Money).balance).toBe(balance);
            expect(world.resource(Land).plots.some((p) => p.owner === PLAYER)).toBe(false);
            expect(state.next! - today(world)).toBeGreaterThanOrEqual(3);
        }));

    test("the player outbids them, pays, and gets the land with its field and crop", () =>
        withWorld((world, step) => {
            const state = world.resource(Auctions);
            const { plots } = world.resource(Land);
            const fields = plots.map((p) => createField(world, p.points, { id: 4000 + p.id, owner: p.owner! }));
            for (const f of fields) plant(world, f.id, "rye", standingRipe("rye", today(world)));
            const money = world.resource(Money);
            money.balance = 500_000;
            announce(world);
            attend(world, true);
            step(1.01);
            const live = state.live!;
            const at = world.resource(Clock).elapsed;
            expect(world.resource(Clock).paused).toBe(true);
            // Leaving is for when it is over.
            leaveAuction(world);
            expect(state.live).toBe(live);
            // The menu over it holds the bidding.
            state.held = true;
            const { wait } = live;
            step(0, 0.2);
            expect(live.wait).toBe(wait);
            state.held = false;
            for (let i = 0; i < 5000 && !live.over; i++) {
                if (live.leader !== PLAYER) expect(playerBid(world)).toBe(true);
                step(0, 0.2);
            }
            expect(winner(live)).toBe(PLAYER);
            expect(world.resource(Clock).elapsed).toBe(at);
            // It is theirs once they have chosen how to pay.
            expect([money.balance, mayLeave(world)]).toEqual([500_000, false]);
            leaveAuction(world);
            expect(state.live).toBe(live);
            expect(settleAuction(world)).toBe(true);
            expect(settleAuction(world)).toBe(false);
            expect(money.balance).toBe(500_000 - live.bid);
            const won = plots.find((p) => p.id === live.plot)!;
            expect(won.owner).toBe(PLAYER);
            const [mine, ...others] = ownFields(world);
            expect([mine!.id, mine!.crop, mine!.name, others.length]).toEqual([4000 + won.id, "rye", "Field 1", 0]);
            expect(world.resource(Fields).list.length).toBe(3);
            leaveAuction(world);
            expect([state.live, world.resource(Clock).paused]).toEqual([null, false]);
        }));

    test("the player can bid what they could borrow, and no more", () =>
        withWorld((world, step) => {
            announce(world);
            attend(world, true);
            step(1.01);
            const live = world.resource(Auctions).live!;
            const money = world.resource(Money);
            const { score } = world.resource(Loans);
            // The least net worth that carries it.
            const least = askedPrice(live) / mostDebt(1, score);
            expect(least).toBeLessThan(askedPrice(live));
            money.balance = least * 0.99;
            expect(playerBid(world)).toBe(false);
            expect(live.leader).not.toBe(PLAYER);
            money.balance = least * 1.01;
            expect(playerBid(world)).toBe(true);
            live.bidders = [];
            live.reserve = 0;
            for (let i = 0; i < 100 && !live.over; i++) step(0, 1);
            // There isn't the cash for it, so only a loan will do.
            expect(settleAuction(world)).toBe(false);
            const { list } = world.resource(Loans);
            expect(buyOnLoan(world, makeOffer("property", live.bid, 10, 1, score), "land", (loan) => settleAuction(world, loan))).toBe(true);
            expect(list).toHaveLength(1);
            expect([plotOf(world, live.plot)!.owner, plotOf(world, live.plot)!.loan]).toEqual([PLAYER, list[0]!.id]);
            expect(money.balance).toBeCloseTo(least * 1.01, 6);
            expect(mayLeave(world)).toBe(true);
        }));
});
