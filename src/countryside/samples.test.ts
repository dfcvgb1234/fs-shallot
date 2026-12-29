import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock, MONTH } from "../economy/clock";
import { Money } from "../economy/money";
import type { Point2 } from "../fields/geometry";
import { Land, PLAYER, type Plot, plotOf } from "./land";
import { priceOfSample, sampledPlots, sampleProblem, SamplesPlugin, sampleState, soilKnown, takeSample, unsampledUnder } from "./samples";

const square = (x: number, z: number, size = 300): Point2[] => [[x, z], [x + size, z], [x + size, z + size], [x, z + size]];
const plot = (id: number, points: Point2[], owner: number | null): Plot => ({ id, points, field: null, byRoad: true, owner, price: 90_000, usable: 80_000 });

/** Plots 1 and 2 side by side are the player's, 3 above them a neighbour's, and 4 is for sale. */
async function withLand(check: (world: World) => void) {
    const app = await createApp({ defaults: false, plugins: [SamplesPlugin] });
    try {
        const plots = [plot(1, square(0, 0), PLAYER), plot(2, square(300, 0), PLAYER), plot(3, square(0, 300, 600), 2), plot(4, square(600, 0), null)];
        Object.assign(app.world.resource(Land), { enforced: true, neighbours: [{ id: 2, name: "Holt" }], plots });
        check(app.world);
    } finally {
        app.dispose();
    }
}

test("the player's own land is sampled once, for a price that goes by its size", () =>
    withLand((world) => {
        const money = world.resource(Money);
        const before = money.balance;
        expect(sampleProblem(world, 3)).toBe("It isn't your land");
        expect(sampleProblem(world, 4)).toBe("It isn't your land");
        expect(takeSample(world, 3)).toBe(false);
        const { cost } = priceOfSample(world, plotOf(world, 1)!);
        expect(cost).toBe(900);
        expect(takeSample(world, 1)).toBe(true);
        expect(takeSample(world, 1)).toBe(false);
        expect(money.balance).toBe(before - cost);
        money.balance = 400;
        expect(sampleProblem(world, 2)).toBe("You are €500 short");
        expect(takeSample(world, 2)).toBe(false);
    }));

test("results take a week, and the cards are told when they come", () =>
    withLand((world) => {
        const clock = world.resource(Clock);
        const [first] = world.resource(Land).plots;
        expect(sampleState(world, first!)).toBe("none");
        takeSample(world, 1);
        clock.elapsed += (6.9 / 30) * MONTH;
        world.step(1 / 60);
        expect(sampleState(world, first!)).toBe("lab");
        expect(sampledPlots(world)).toEqual([]);
        const { version } = world.resource(Land);
        clock.elapsed += (0.2 / 30) * MONTH;
        world.step(1 / 60);
        expect(sampleState(world, first!)).toBe("known");
        expect(world.resource(Land).version).toBe(version + 1);
    }));

test("a field's soil is known once all of the player's land under it is sampled", () =>
    withLand((world) => {
        const over = square(200, 50, 200);
        const all = square(0, 0);
        expect(unsampledUnder(world, over).map((p) => p.id)).toEqual([1, 2]);
        plotOf(world, 1)!.sampledAt = 0;
        expect(soilKnown(world, square(50, 50, 100))).toBe(true);
        // As large as the plot itself, and only touching the next.
        expect(soilKnown(world, all)).toBe(true);
        expect(soilKnown(world, over)).toBe(false);
        plotOf(world, 2)!.sampledAt = 0;
        expect(soilKnown(world, over)).toBe(true);
        // Where nobody owns land there is nothing to sample.
        delete plotOf(world, 2)!.sampledAt;
        world.resource(Land).enforced = false;
        expect(soilKnown(world, over)).toBe(true);
    }));

test("a field that fills a plot needs no sample of one that wraps round it", () =>
    withLand((world) => {
        const inner = square(100, 0, 100);
        const round: Point2[] = [[0, 0], [100, 0], [100, 100], [200, 100], [200, 0], [300, 0], [300, 300], [0, 300]];
        world.resource(Land).plots = [plot(1, inner, PLAYER), plot(2, round, PLAYER)];
        expect(unsampledUnder(world, inner).map((p) => p.id)).toEqual([1]);
        expect(unsampledUnder(world, square(110, 20, 90)).map((p) => p.id)).toEqual([1, 2]);
    }));
