import { expect, test } from "bun:test";
import { GOODS, lotOf } from "../goods";
import { DEFAULT_SETTINGS, RESOLUTION } from "../terrain";
import { earthVolume, jobsOf, joinsRoad, type PlanItem, sparse, standsOn, type Work } from "../planning/jobs";
import { ROAD_TYPE_LIST } from "../roads";
import { Market, MAX_GLUT, Shed } from "../structures";
import { dateText, durationText, MONTH } from "./clock";
import { deliverTo, marketPrice, MAX_DRIFT, nextDrift, priceTrend, sellTo } from "./market";
import { formatMoney } from "./money";
import { bridgePrice, earthworksPrice, roadPrice, STRUCTURE_PRICES } from "./prices";

const LABELS = { structure: (kind: string) => kind, surface: (kind: string) => kind };
const item = (spec: PlanItem["spec"]): PlanItem => ({ id: 1, spec, structure: null, problem: "" });

test("the calendar starts in February and turns the year", () => {
    expect(dateText(0)).toBe("1 February, year 1");
    expect(dateText(MONTH / 2)).toBe("16 February, year 1");
    expect(dateText(MONTH * 10.99)).toBe("30 December, year 1");
    expect(dateText(MONTH * 11)).toBe("1 January, year 2");
    expect(durationText(3)).toBe("3 months");
    expect(durationText(1)).toBe("1 month");
    expect(durationText(0.5)).toBe("15 days");
    expect(durationText(0)).toBe("at once");
    expect(formatMoney(12500)).toBe("€12,500");
    expect(formatMoney(-300)).toBe("−€300");
});

test("roads and earthworks cost by how much there is of them", () => {
    expect(roadPrice("dirt-road", 100)).toEqual({ cost: 2000, months: 1 });
    expect(roadPrice("asphalt-road", 100).cost).toBeGreaterThan(roadPrice("dirt-road", 100).cost);
    // A bridge is dear and slow next to as much road.
    expect(bridgePrice("asphalt-road", 50)).toEqual({ cost: 80_000, months: 4 });
    for (const type of ROAD_TYPE_LIST) {
        expect(bridgePrice(type, 50).cost).toBeGreaterThan(roadPrice(type, 50).cost * 15);
        expect(bridgePrice(type, 50).months).toBeGreaterThan(roadPrice(type, 50).months * 4);
    }
    expect(earthworksPrice(1000).cost).toBe(4000);
    expect(earthworksPrice(1e6).months).toBe(6);
});

test("a plan is priced per item, with all earthworks on what they come to and plants counted once", () => {
    const { size } = DEFAULT_SETTINGS;
    const cell = (size / (RESOLUTION - 1)) ** 2;
    const change = new Float32Array(RESOLUTION * RESOLUTION);
    for (let k = 5000; k < 5400; k++) change[k] = k % 2 ? 1 : -1;
    // Dug and filled both count.
    expect(earthVolume(change, size)).toBeCloseTo(400 * cell, 3);
    const stroke = item({ kind: "stroke", earth: sparse(change) });
    const birch = item({ kind: "plant", species: "birch", x: 0, z: 0, angle: 0, scale: 1 });
    const clear = (keys: string[]) => item({ kind: "clear", plants: new Map(keys.map((key) => [key, [0, 0]])) });
    const shed = item({ kind: "structure", structure: "shed", position: [0, 0], heading: 0 });
    const jobs = jobsOf([stroke, birch, shed, clear(["a", "b"]), birch, stroke, clear(["b", "c"])], change, size, LABELS);
    expect(jobs.map((job) => [job.label, job.price.cost])).toEqual([
        ["Earthworks", earthworksPrice(400 * cell).cost],
        ["shed", STRUCTURE_PRICES.shed.cost],
        ["Planting", 160],
        ["Clearing", 60],
    ]);
    expect(jobs[0]!.items).toHaveLength(2);
    // A hill raised and taken down again is no work at all.
    expect(jobsOf([stroke, stroke], new Float32Array(change.length), size, LABELS)).toEqual([]);
});

test("only what stands on moved ground waits for the earthworks", () => {
    const { size } = DEFAULT_SETTINGS;
    const change = new Float32Array(RESOLUTION * RESOLUTION);
    const middle = (RESOLUTION - 1) / 2;
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) change[(middle + j) * RESOLUTION + middle + i] = 1;
    const earth = sparse(change);
    const shed = (x: number) => Object.assign(new Shed(), { position: [x, 0] });
    const work: Work = { kind: "structure", structure: "shed", position: [0, 0], heading: 0 };
    expect(standsOn(work, shed(0), earth, size)).toBe(true);
    expect(standsOn(work, shed(200), earth, size)).toBe(false);
    const road = { kind: "road", type: "dirt-road", curve: new Set<number>() } as const;
    expect(standsOn({ ...road, points: [[-300, 0], [300, 0]] }, null, earth, size)).toBe(true);
    expect(standsOn({ ...road, points: [[-300, 90], [300, 90]] }, null, earth, size)).toBe(false);
    const ring = [[-200, -200], [200, -200], [200, 200], [-200, 200]] as [number, number][];
    expect(standsOn({ kind: "field", points: ring }, null, earth, size)).toBe(true);
    expect(standsOn({ kind: "barrier", barrier: { id: 1, type: "hedge", points: ring, gates: [] } }, null, earth, size)).toBe(false);
});

test("a road waits for the one it ends on, not for one it passes", () => {
    const line = (...points: [number, number][]) => ({ type: "dirt-road" as const, points, curve: new Set<number>() });
    const main = line([0, 0], [100, 0]);
    expect(joinsRoad(line([50, 40], [50, 1]), main)).toBe(true);
    expect(joinsRoad(line([50, 40], [50, -40]), main)).toBe(false);
    // A bridge's roads meet it end to end, and are laid while it is built; one that starts partway along a road waits.
    const bridge = { ...line([100, 0], [150, 0]), bridge: true };
    expect(joinsRoad(line([150, 0], [154, 0], [200, 0]), bridge)).toBe(false);
    expect(joinsRoad(bridge, main)).toBe(false);
    expect(joinsRoad({ ...line([50, 0], [50, 60]), bridge: true }, main)).toBe(true);
});

test("a market's price drifts within bounds, falls as it is sold to, and recovers", () => {
    let drift = 0;
    for (const luck of [1, 0]) {
        for (let month = 0; month < 200; month++) drift = nextDrift(drift, () => luck);
        expect(Math.abs(drift)).toBeLessThanOrEqual(MAX_DRIFT);
        expect(Math.sign(drift)).toBe(luck ? 1 : -1);
    }
    // Left to itself it comes back.
    for (let month = 0; month < 30; month++) drift = nextDrift(drift, () => 0.5);
    expect(Math.abs(drift)).toBeLessThan(0.001);

    const { trade } = new Market();
    const market = trade.wheat;
    expect(market.base).toBeGreaterThanOrEqual(1500 * 0.8);
    expect(market.base).toBeLessThanOrEqual(1500 * 1.2);
    const before = marketPrice(market, 0);
    const euros = sellTo(market, 17_000, 0);
    expect(euros).toBeLessThan(17 * before);
    expect(euros).toBeGreaterThan(17 * marketPrice(market, 0));
    expect(marketPrice(market, 0)).toBeLessThan(before * 0.96);
    expect(priceTrend(market)).toBe("rising");
    sellTo(market, 5_000_000, 0);
    expect(market.glut).toBeCloseTo(MAX_GLUT, 3);
    expect(marketPrice(market, 0)).toBeCloseTo(before * (1 - MAX_GLUT), 0);
    // One big load earns what the same in small ones does.
    // The other grains' prices don't mind.
    expect(trade.barley.glut).toBe(0);
    const [one, many] = [new Market().trade.rye, new Market().trade.rye];
    many.base = one.base;
    let sum = 0;
    for (let i = 0; i < 20; i++) sum += sellTo(many, 1000, 0);
    expect(sellTo(one, 20_000, 0)).toBeCloseTo(sum, 0);
});

test("a market's price for other goods falls as fast for what they are worth, and animals are paid by the head", () => {
    for (const good of ["cheese", "pigs", "milk"] as const) {
        const trade = new Market().trade[good];
        trade.base = GOODS[good].price;
        const amount = (13_000 / GOODS[good].price) * lotOf(good);
        const euros = sellTo(trade, amount, 0);
        expect(euros).toBeGreaterThan(12_000);
        expect(euros).toBeLessThan(13_000);
        expect(trade.glut).toBeCloseTo(0.4 * (1 - Math.exp(-0.1)), 6);
    }
});

test("what is delivered comes off the order, which ends when it is filled", () => {
    const market = new Market();
    market.trade.milk.order = { left: 1500 };
    deliverTo(market, "milk", 1000);
    expect([market.trade.milk.order!.left, market.trade.milk.unpaid]).toEqual([500, 1000]);
    deliverTo(market, "milk", 500);
    expect(market.trade.milk.order).toBeNull();
    expect(market.trade.milk.unpaid).toBe(1500);
});
