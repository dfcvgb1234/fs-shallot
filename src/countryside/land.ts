import type { World } from "@dylanebert/shallot";
import { shortage, spend } from "../economy/money";
import { bounds, type Point2, pointInPolygon, polygonArea } from "../fields/geometry";
import { closestOnPolygon, closestOnSegment, type RoadGraph } from "../roads/graph";
import { RtsCamera } from "../rts-camera";
import type { Calendar } from "../economy/clock";
import type { Parcel } from "./parcels";

/** The owner of what is the player's. Neighbours are numbered from 1. */
export const PLAYER = 0;

/** A piece of land with its owner, or null when it is for sale to anyone. */
export interface Plot extends Parcel {
    owner: number | null;
    /** when the results of its soil sample come in, once the player has taken one (see ./samples) */
    sampledAt?: Calendar;
    /** the loan it was bought on, if any */
    loan?: number;
}

export interface Neighbour {
    id: number;
    name: string;
}

/** Who owns the land. The build tools only know this file, so everything that needs land can ask it. */
export const Land = {
    create: () => ({
        plots: [] as Plot[],
        neighbours: [] as Neighbour[],
        /** whether things can only be built on the player's own land */
        enforced: false,
        selected: 0,
        hovered: 0,
        /** a new game's land was just given out, and nobody has looked at it yet */
        fresh: false,
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

export const ownPlots = (world: World): Plot[] => world.resource(Land).plots.filter((p) => p.owner === PLAYER);
export const plotOf = (world: World, id: number): Plot | null => world.resource(Land).plots.find((p) => p.id === id) ?? null;
export const plotAt = (world: World, x: number, z: number): Plot | null => world.resource(Land).plots.find((p) => pointInPolygon(x, z, p.points)) ?? null;
/** Who a piece of land or a field belongs to, by name. */
export const ownerName = (world: World, owner: number): string => (owner === PLAYER ? "You" : (world.resource(Land).neighbours.find((n) => n.id === owner)?.name ?? "A neighbour"));
export const landArea = (plots: readonly Plot[]) => plots.reduce((sum, p) => sum + polygonArea(p.points), 0);

export function selectPlot(world: World, id: number): void {
    const state = world.resource(Land);
    if (state.selected === id) return;
    state.selected = id;
    state.version++;
}

/** Meters past the edge of a piece of land that still count: two that touch leave no gap between them. */
const SEAM = 1;
/** Meters from the middle of a public road that belong to it: a private road may run there to join it. */
const VERGE = 24;
/** Meters over which earthworks fade out toward the edge of the player's land. */
const FADE = 8;

const within = (x: number, z: number, points: readonly Point2[], slack: number) => {
    const [x0, z0, x1, z1] = bounds(points);
    if (x < x0 - slack || x > x1 + slack || z < z0 - slack || z > z1 + slack) return false;
    return pointInPolygon(x, z, points) || closestOnPolygon(x, z, points).distance <= slack;
};

/** Points along a line, a couple of meters apart. */
function along(points: readonly Point2[], closed: boolean): Point2[] {
    const out: Point2[] = points.length ? [points[0]!] : [];
    for (let i = 1; i < points.length + (closed ? 1 : 0); i++) {
        const [a, b] = [points[i - 1]!, points[i % points.length]!];
        const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
        for (let s = 1; s <= steps; s++) out.push([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]);
    }
    return out;
}

/** Why nothing can be built on ground that isn't the player's. */
function refusal(world: World, x: number, z: number): string {
    const plot = plotAt(world, x, z);
    if (!plot || plot.owner === PLAYER) return ownPlots(world).length ? "That is outside your land" : "You need land first: buy some from the Land panel";
    return plot.owner === null ? "That land isn't yours yet: you can buy it" : `That land is ${ownerName(world, plot.owner)}'s`;
}

/**
 * Why something along a line, or inside an outline with `closed`, can't be built for want of land, or "". Pieces of
 * land next to each other count as one. With `roads`, the ground beside public roads will do too.
 */
export function landProblem(world: World, points: readonly Point2[], closed = false, roads: RoadGraph | null = null): string {
    const { enforced, plots } = world.resource(Land);
    if (!enforced || points.length === 0) return "";
    const [x0, z0, x1, z1] = bounds(points);
    const near = plots.filter((p) => {
        const [a0, b0, a1, b1] = bounds(p.points);
        return a0 <= x1 + SEAM && a1 >= x0 - SEAM && b0 <= z1 + SEAM && b1 >= z0 - SEAM;
    });
    const own = near.filter((p) => p.owner === PLAYER);
    const others = near.filter((p) => p.owner !== PLAYER);
    const verges = roads
        ? [...roads.edges.values()].flatMap((edge) => {
              const [a, b] = [roads.node(edge.a), roads.node(edge.b)];
              const far = Math.min(a.x, b.x) > x1 + VERGE || Math.max(a.x, b.x) < x0 - VERGE || Math.min(a.z, b.z) > z1 + VERGE || Math.max(a.z, b.z) < z0 - VERGE;
              return far || !roads.roads.get(edge.road)?.public ? [] : [[a, b] as const];
          })
        : [];
    for (const [x, z] of along(points, closed)) {
        if (own.some((p) => within(x, z, p.points, SEAM))) continue;
        const beside = verges.some(([a, b]) => closestOnSegment(x, z, a, b).distance <= VERGE);
        if (beside && !others.some((p) => pointInPolygon(x, z, p.points))) continue;
        return refusal(world, x, z);
    }
    // All round it is the player's, but not what it goes round.
    const hole = closed && others.find((p) => p.points.some((c) => pointInPolygon(...c, points)));
    return hole ? refusal(world, ...hole.points[0]!) : "";
}

/**
 * Why a bridge can't stand between two points for want of land, or "": both its ends need ground a road could be on.
 * The water between may be nobody's, but not someone else's land or land for sale.
 */
export function crossingProblem(world: World, a: Point2, b: Point2, roads: RoadGraph): string {
    const { enforced } = world.resource(Land);
    if (!enforced) return "";
    const ends = landProblem(world, [a], false, roads) || landProblem(world, [b], false, roads);
    if (ends) return ends;
    const others = along([a, b], false).find(([x, z]) => {
        const plot = plotAt(world, x, z);
        return plot !== null && plot.owner !== PLAYER;
    });
    return others ? refusal(world, ...others) : "";
}

/** Where a corner placed at a ground point lands: just outside the player's land, on its edge, so that all of it can be used. */
export function ontoLand(world: World, x: number, z: number): Point2 {
    if (!world.resource(Land).enforced) return [x, z];
    const own = ownPlots(world);
    if (own.some((p) => pointInPolygon(x, z, p.points))) return [x, z];
    let best: Point2 = [x, z];
    let reach = Math.max(2, world.resource(RtsCamera).shownDistance / 40);
    for (const { points } of own) {
        const { at, distance } = closestOnPolygon(x, z, points);
        if (distance >= reach) continue;
        // Its corners take a point from further off than its sides.
        const corner = points.find((c) => Math.hypot(c[0] - x, c[1] - z) < reach);
        best = corner ? [corner[0], corner[1]] : [at[0], at[1]];
        reach = distance;
    }
    return best;
}

/** How much of the earthworks reaches a ground point, 0 to 1: nothing past the player's land, and less toward its edge. Undefined when all of it does. */
export function earthReach(world: World): ((x: number, z: number) => number) | undefined {
    if (!world.resource(Land).enforced) return undefined;
    const own = ownPlots(world).map((p) => p.points);
    return (x, z) => {
        const at = own.find((points) => pointInPolygon(x, z, points));
        if (!at) return 0;
        // The edge to another of the player's own is no edge.
        const { distance, at: edge } = closestOnPolygon(x, z, at);
        if (distance >= FADE || own.some((points) => points !== at && within(...edge, points, SEAM))) return 1;
        const t = distance / FADE;
        return t * t * (3 - 2 * t);
    };
}

/** Whether a ground point is the player's to change. */
export const mayChange = (world: World, x: number, z: number) => !world.resource(Land).enforced || ownPlots(world).some((p) => pointInPolygon(x, z, p.points));

/** Why a piece of land isn't for sale to the player, or null. */
export function saleProblem(world: World, id: number): string | null {
    const plot = plotOf(world, id);
    if (!plot) return "That land is gone";
    if (plot.owner === PLAYER) return "It is yours already";
    if (plot.owner !== null) return `It is ${ownerName(world, plot.owner)}'s`;
    return null;
}

/** Why a piece of land can't be bought now, or null. */
export const buyProblem = (world: World, id: number): string | null => saleProblem(world, id) ?? shortage(world, plotOf(world, id)!.price);

/** Buy a piece of land nobody owns, on a `loan` or not. Returns whether it is the player's now. */
export function buyPlot(world: World, id: number, loan?: number): boolean {
    const plot = plotOf(world, id);
    if (!plot || buyProblem(world, id) || !spend(world, plot.price)) return false;
    plot.owner = PLAYER;
    plot.loan = loan;
    world.resource(Land).version++;
    return true;
}

/** The piece of land to show a new player: a good one near a point that they can well afford. */
export function firstPlot(plots: readonly Plot[], near: Point2, budget: number): Plot | null {
    const worth = (p: Plot) => {
        const [x, z] = p.points[0]!;
        const share = p.usable / polygonArea(p.points);
        return share * 2 + Math.min(1, p.usable / 100_000) - Math.hypot(x - near[0], z - near[1]) / 1000 - (p.price > budget ? 100 : 0);
    };
    return plots.filter((p) => p.owner === null).reduce<Plot | null>((best, p) => (!best || worth(p) > worth(best) ? p : best), null);
}
