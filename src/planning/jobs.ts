import { type Barrier, type Gate, gateEnds } from "../barriers";
import { BARRIER_TYPES } from "../barriers/pieces";
import {
    areaPrice,
    barrierPrice,
    bridgePrice,
    CLEAR_COST,
    earthworksPrice,
    GATE_PRICE,
    PLANT_MONTHS,
    plantCost,
    type Price,
    roadPrice,
    STRUCTURE_PRICES,
} from "../economy/prices";
import { bounds, type Point2, pointInPolygon, polygonArea } from "../fields/geometry";
import { roadOutline, ROAD_TYPES, type RoadType } from "../roads";
import { closestOnPolygon, closestOnSegment } from "../roads/graph";
import type { Structure } from "../structures";
import { type Earthwork, RESOLUTION } from "../terrain";
import type { Spec } from "./intake";

export type PlantSpec = Extract<Spec, { kind: "plant" }>;

/** One piece of work with a price: a building, a road, all the earthworks of a plan. */
export type Work =
    | Exclude<Spec, { kind: "plant" }>
    | { kind: "planting"; plants: PlantSpec[] }
    | { kind: "earthworks"; earth: Earthwork };

/** One thing drawn into the plan, in the order it was drawn. */
export interface PlanItem {
    id: number;
    spec: Spec | { kind: "stroke"; earth: Earthwork };
    /** for a building: how it stands in the plan */
    structure: Structure | null;
    /** why it doesn't fit any more, or "" */
    problem: string;
}

/** A line of the plan: one item, or all of a kind that is priced together. */
export interface Job {
    work: Work;
    label: string;
    /** how much of it there is, such as "120 m" */
    detail: string;
    price: Price;
    items: PlanItem[];
}

export const lineLength = (points: readonly Point2[]) =>
    points.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]) : 0), 0);

const meters = (v: number) => `${Math.round(v).toLocaleString("en")} m`;
const hectares = (m2: number) => (m2 >= 10_000 ? `${(m2 / 10_000).toFixed(2)} ha` : `${Math.round(m2)} m²`);

/** m³ dug off plus filled in by a change of the ground, on a map `size` meters across. What is in `without` doesn't count as a part of it. */
export function earthVolume(change: Float32Array, size: number, without?: Float32Array): number {
    const cell = (size / (RESOLUTION - 1)) ** 2;
    let sum = 0;
    // By index, and without a list of the differences: it is added up again and again during a stroke.
    if (without) for (let k = 0; k < change.length; k++) sum += Math.abs(change[k]! - without[k]!);
    else for (let k = 0; k < change.length; k++) sum += Math.abs(change[k]!);
    return sum * cell;
}

/** The samples a change of the whole ground really moves. */
export function sparse(change: Float32Array): Earthwork {
    const index: number[] = [];
    for (let k = 0; k < change.length; k++) if (Math.abs(change[k]!) > 1e-4) index.push(k);
    return { index: Uint32Array.from(index), change: Float32Array.from(index, (k) => change[k]!) };
}

/** Labels for what a job builds; `labels` names buildings, surfaces and barriers. */
export interface Labels {
    structure(kind: string): string;
    surface(kind: string): string;
}

/** The jobs a plan comes to. Earthworks are one job on what all strokes come to, so undoing a hill costs nothing. */
export function jobsOf(items: readonly PlanItem[], earth: Float32Array | null, size: number, labels: Labels): Job[] {
    const jobs: Job[] = [];
    const strokes = items.filter((item) => item.spec.kind === "stroke");
    if (strokes.length && earth) {
        const work = sparse(earth);
        const volume = earthVolume(work.change, size);
        if (volume >= 1)
            jobs.push({
                work: { kind: "earthworks", earth: work },
                label: "Earthworks",
                detail: `${Math.round(volume).toLocaleString("en")} m³`,
                price: earthworksPrice(volume),
                items: strokes,
            });
    }
    for (const item of items) {
        const { spec } = item;
        const add = (label: string, detail: string, price: Price) => jobs.push({ work: spec as Work, label, detail, price, items: [item] });
        switch (spec.kind) {
            case "structure":
                add(labels.structure(spec.structure), "", STRUCTURE_PRICES[spec.structure]);
                break;
            case "field":
                // The player's own tractor and plough make it (see `finish` in ./index).
                add("Field", hectares(polygonArea(spec.points)), { cost: 0, months: 0 });
                break;
            case "area":
                add(labels.surface(spec.surface), hectares(polygonArea(spec.points)), areaPrice(spec.surface, polygonArea(spec.points)));
                break;
            case "resurface":
                add(`Resurface: ${labels.surface(spec.surface).toLowerCase()}`, hectares(polygonArea(spec.points)), areaPrice(spec.surface, polygonArea(spec.points)));
                break;
            case "road": {
                const length = lineLength(spec.points);
                const { label } = ROAD_TYPES[spec.type];
                if (spec.bridge) add(`Bridge (${label.toLowerCase()})`, meters(length), bridgePrice(spec.type, length));
                else add(label, meters(length), roadPrice(spec.type, length));
                break;
            }
            case "barrier": {
                const length = lineLength(spec.barrier.points);
                add(BARRIER_TYPES[spec.barrier.type].label, meters(length), barrierPrice(spec.barrier.type, length));
                break;
            }
            case "gate":
                add("Gate", "", GATE_PRICE);
        }
    }
    const plantings = items.filter((item) => item.spec.kind === "plant");
    if (plantings.length) {
        const plants = plantings.map((item) => item.spec as PlantSpec);
        jobs.push({
            work: { kind: "planting", plants },
            label: "Planting",
            detail: `${plants.length} plant${plants.length === 1 ? "" : "s"}`,
            price: { cost: plants.reduce((sum, p) => sum + plantCost(p.species), 0), months: PLANT_MONTHS },
            items: plantings,
        });
    }
    const clears = items.filter((item) => item.spec.kind === "clear");
    if (clears.length) {
        const plants = new Map(clears.flatMap((item) => [...(item.spec as Extract<Spec, { kind: "clear" }>).plants]));
        jobs.push({
            work: { kind: "clear", plants },
            label: "Clearing",
            detail: `${plants.size} plant${plants.size === 1 ? "" : "s"}`,
            price: { cost: plants.size * CLEAR_COST, months: PLANT_MONTHS },
            items: clears,
        });
    }
    return jobs;
}

function nearLine(points: readonly Point2[], x: number, z: number, reach: number): boolean {
    for (let i = 0; i + 1 < points.length; i++) {
        const [ax, az] = points[i]!;
        const [bx, bz] = points[i + 1]!;
        if (closestOnSegment(x, z, { x: ax, z: az }, { x: bx, z: bz }).distance <= reach) return true;
    }
    return false;
}

/** Where a job stands on the ground: a box around it, and a test for points within `margin` of it. Null if it doesn't. */
function ground(work: Work, structure: Structure | null, margin: number): { box: [number, number, number, number]; on(x: number, z: number): boolean } | null {
    const around = (points: readonly Point2[], reach: number, on: (x: number, z: number) => boolean) => {
        const [x0, z0, x1, z1] = bounds(points);
        return { box: [x0 - reach, z0 - reach, x1 + reach, z1 + reach] as [number, number, number, number], on };
    };
    switch (work.kind) {
        case "structure":
            return structure && around(structure.footprint(), margin, (x, z) => structure.contains(x, z, margin));
        case "field":
        case "area":
            return around(work.points, margin, (x, z) => pointInPolygon(x, z, work.points) || closestOnPolygon(x, z, work.points).distance <= margin);
        case "road": {
            const reach = ROAD_TYPES[work.type].width / 2 + margin;
            return around(work.points, reach, (x, z) => nearLine(work.points, x, z, reach));
        }
        case "barrier":
            return around(work.barrier.points, margin, (x, z) => nearLine(work.barrier.points, x, z, margin));
        case "planting": {
            const points = work.plants.map((p): Point2 => [p.x, p.z]);
            return around(points, margin, (x, z) => points.some((p) => Math.hypot(p[0] - x, p[1] - z) <= margin));
        }
        default:
            return null;
    }
}

/** Whether earthworks move the ground a job is built on. */
export function standsOn(work: Work, structure: Structure | null, earth: Earthwork, size: number): boolean {
    const cell = size / (RESOLUTION - 1);
    const place = ground(work, structure, cell * 1.5);
    if (!place) return false;
    const [x0, z0, x1, z1] = place.box;
    for (const k of earth.index) {
        const i = k % RESOLUTION;
        const x = i * cell - size / 2;
        const z = ((k - i) / RESOLUTION) * cell - size / 2;
        if (x >= x0 && x <= x1 && z >= z0 && z <= z1 && place.on(x, z)) return true;
    }
    return false;
}

type RoadLine = { type: RoadType; points: readonly Point2[]; curve: ReadonlySet<number>; bridge?: boolean };

/** Whether a road ends or turns on another, so that one has to be there first for them to join. */
export function joinsRoad(road: RoadLine, other: RoadLine): boolean {
    // A bridge and a road that meet end to end do so in either order: the road beyond needn't wait for the bridge.
    const ends = ({ points }: RoadLine) => [points[0]!, points.at(-1)!];
    if ((road.bridge || other.bridge) && ends(road).some((p) => ends(other).some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01))) return false;
    const reach = Math.max(ROAD_TYPES[road.type].width, ROAD_TYPES[other.type].width);
    return road.points.some(([x, z], i) => !road.curve.has(i) && nearLine(other.points, x, z, reach));
}

/** The lines that show where a job will be, each with whether it is a closed loop. */
export function linesOf(work: Work, barrierOf: (id: number) => Barrier | null): { points: Point2[]; closed: boolean }[] {
    switch (work.kind) {
        case "field":
        case "area":
        case "resurface":
            return [{ points: work.points, closed: true }];
        case "road":
            // A bridge is shown in the air (see drawDeck).
            return work.bridge ? [] : [{ points: roadOutline(work.points, ROAD_TYPES[work.type].width), closed: true }];
        case "barrier":
            return [{ points: work.barrier.points, closed: false }];
        case "gate": {
            const barrier = barrierOf(work.barrier);
            return barrier ? [{ points: gateLine(barrier, work.gate), closed: false }] : [];
        }
        default:
            return [];
    }
}

const gateLine = (barrier: Barrier, gate: Gate): Point2[] => gateEnds(barrier.points, gate.segment, gate.along);
