import type { Plugin, World } from "@dylanebert/shallot";
import { type Calendar, ClockPlugin, nextMonth, today } from "../economy/clock";
import { createField, type Crop, CROP_TYPES, CROPS, type Field, Fields, FieldsPlugin, type Growth, plant, sowing, statsFor } from "../fields";
import { center, type Point2, polygonArea } from "../fields/geometry";
import { groundYield } from "../fields/sowing";
import { mulberry32 } from "../terrain/noise";
import { firstPlot, Land, type Neighbour, type Plot } from "./land";
import { inset } from "./polygons";

/** The farmers around the player: which land is theirs, and what they grow on it. Nobody is seen working it. */

const NAMES = ["Ashworth", "Bramwell", "Calloway", "Dunning", "Ellery", "Fenwick", "Garrick", "Holloway", "Ingram", "Jessop", "Kirkby", "Lowther"];
/** Share of the land that is a neighbour's, and most neighbours there are. */
const SETTLED = 0.55;
const MOST = 8;
/** Pieces of land nearest to where a game starts that are left for sale. */
const LEFT_FREE = 4;
/** Their fields are numbered from here, so the player's first is still Field 1. */
export const FIRST_FIELD = 8000;
/** Most m² of fields they have in all: every one is drawn, sown and cut. */
const MOST_FIELDS = 8_000_000;
/** Meters a field keeps from the edge of its land, and the least of it that has to be good ground. */
const HEADLAND = 5;
const GOOD = 0.7;

const middleOf = (plot: Plot): Point2 => center(plot.points);
const apart = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Give part of the land to neighbours, each with their pieces close together. Returns who they are. */
export function settle(plots: readonly Plot[], near: Point2, budget: number, random: () => number): Neighbour[] {
    const start = firstPlot(plots, near, budget);
    const from = start ? middleOf(start) : near;
    const free = new Set([...plots].sort((a, b) => apart(middleOf(a), from) - apart(middleOf(b), from)).slice(0, LEFT_FREE));
    const open = plots.filter((p) => !free.has(p) && p !== start);
    const count = Math.min(MOST, Math.floor(open.length / 3));
    if (count === 0) return [];
    const names = [...NAMES];
    const neighbours = Array.from({ length: count }, (_, i): Neighbour => ({ id: i + 1, name: names.splice(Math.floor(random() * names.length), 1)[0]! }));
    // Each starts from the piece furthest from those of the others, and they take turns with what is nearest to it.
    const homes: Plot[] = [];
    for (const { id } of neighbours) {
        const home = open
            .filter((p) => p.owner === null)
            .map((plot) => ({ plot, far: homes.length ? Math.min(...homes.map((h) => apart(middleOf(h), middleOf(plot)))) : random() }))
            .reduce((a, b) => (b.far > a.far ? b : a)).plot;
        home.owner = id;
        homes.push(home);
    }
    for (let given = count; given < Math.round(plots.length * SETTLED); ) {
        for (const [i, home] of homes.entries()) {
            const left = open.filter((p) => p.owner === null);
            if (!left.length) return neighbours;
            const next = left.reduce((a, b) => (apart(middleOf(b), middleOf(home)) < apart(middleOf(a), middleOf(home)) ? b : a));
            // Some are larger farmers than others.
            if (random() < 0.35 + 0.65 * ((i + 1) / count)) {
                next.owner = home.owner;
                given++;
            }
        }
    }
    return neighbours;
}

/** The outline of the field a piece of land has room for, or null where it is only good for grazing. */
export function fieldOn(plot: Plot): Point2[] | null {
    if (plot.usable < polygonArea(plot.points) * GOOD) return null;
    return inset(plot.points, HEADLAND) ?? inset(plot.points, HEADLAND / 2);
}

/** A number from 0 to 1 that is the same every time for a field and what it is for. */
const chance = (field: Field, what: number) => mulberry32(field.id * 7919 + what * 104_729)();

/** What is sown after a crop: something else, of the few things this field gets the one that can be sown soonest. */
export function nextCrop(field: Field, now: Calendar): { crop: Crop; at: Calendar } {
    const turn = Math.floor(now);
    const choices = CROPS.filter((crop) => crop !== field.previous)
        .map((crop, i) => ({ crop, luck: chance(field, turn * 10 + i) }))
        .sort((a, b) => a.luck - b.luck)
        .slice(0, 2)
        .map(({ crop }) => {
            const [from, to] = CROP_TYPES[crop].sow;
            // Everyone sows on a day of their own in the months for it.
            const wait = (to - from + 1) * (0.05 + 0.8 * chance(field, 1));
            const start = nextMonth(now - wait, from);
            return { crop, at: start + wait };
        });
    return choices.reduce((a, b) => (b.at < a.at ? b : a));
}

/** The day a field's crop is cut: some time in its harvest months. */
export const cutAt = (field: Field, growth: Growth): Calendar => growth.ripe + (growth.spoils - growth.ripe) * (0.1 + 0.75 * chance(field, 2));

const sow = (world: World, field: Field, crop: Crop, at: Calendar) =>
    // All at once: nobody comes to drill it.
    plant(world, field.id, crop, { ...sowing(crop, at, groundYield(world, field.id, crop)), drilled: false });

/** What each field is sown with next, once it was worked out. */
const Neighbours = { create: () => ({ plans: new Map<number, { crop: Crop; at: Calendar }>(), turn: 0 }) };

/** See whether a neighbour's field is to be sown or cut by now. Returns whether anything was done. */
export function tend(world: World, field: Field): boolean {
    const now = today(world);
    const { plans } = world.resource(Neighbours);
    if (field.crop && field.growth) {
        if (now < cutAt(field, field.growth)) return false;
        const { crop } = field;
        // Its soil is worked at once, by the same unseen hands.
        plant(world, field.id, null, null);
        Object.assign(field, { previous: crop, bareSince: now });
        return true;
    }
    let next = plans.get(field.id);
    if (!next) plans.set(field.id, (next = nextCrop(field, now)));
    if (now < next.at) return false;
    plans.delete(field.id);
    sow(world, field, next.crop, now);
    return true;
}

/** Lay out the neighbours' fields on their land, nearest to a point first, with last autumn's crops standing on some. */
export function plantNeighbours(world: World, near: Point2): void {
    const state = world.resource(Fields);
    const { plots } = world.resource(Land);
    world.resource(Neighbours).plans.clear();
    state.list = state.list.filter((f) => f.owner === 0);
    let id = FIRST_FIELD;
    let area = 0;
    for (const plot of plots.filter((p) => p.owner).sort((a, b) => apart(middleOf(a), near) - apart(middleOf(b), near))) {
        const outline = fieldOn(plot);
        if (!outline) continue;
        area += polygonArea(outline);
        if (area > MOST_FIELDS) break;
        const field = createField(world, outline, { id: id++, owner: plot.owner! });
        const winter = chance(field, 3);
        // Sown last autumn: September or October of the year before.
        if (winter < 0.5 && statsFor(world, field.id)) sow(world, field, winter < 0.32 ? "wheat" : "rye", nextMonth(today(world) - 12, 8) + 1.7 * chance(field, 4));
    }
}

export const NeighboursPlugin: Plugin = {
    name: "Neighbours",
    dependencies: [ClockPlugin, FieldsPlugin],
    systems: [
        {
            name: "Neighbours/Farm",
            update(world) {
                const state = world.resource(Neighbours);
                const { list } = world.resource(Fields);
                if (!list.some((f) => f.owner)) return;
                // Sowing or cutting a whole field writes a hundred thousand cells, so it is one a frame.
                for (let i = 0; i < list.length; i++) {
                    const field = list[state.turn++ % list.length]!;
                    if (field.owner && tend(world, field)) return;
                }
            },
        },
    ],
};
