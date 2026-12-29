import type { World } from "@dylanebert/shallot";
import { AnimalClock } from "../animals";
import { Areas } from "../areas";
import { Bales } from "../bales";
import { Barriers } from "../barriers";
import { Contracts } from "../contracts/state";
import { Auctions } from "../countryside/auction";
import { Land } from "../countryside/land";
import { Neighbours } from "../countryside/neighbours";
import { Clock } from "../economy/clock";
import { Difficulty } from "../economy/difficulty";
import { Loans } from "../economy/loans";
import { Trade } from "../economy/market";
import { Money } from "../economy/money";
import { Fields } from "../fields";
import { Baling } from "../fields/baling";
import { Harvest } from "../fields/harvest";
import { HeaderTrips } from "../fields/header-trip";
import { Irrigating } from "../fields/irrigation";
import { Mowing } from "../fields/mowing";
import { Rotations } from "../fields/rotation";
import { Sowing } from "../fields/sowing";
import { Tilling } from "../fields/tillage";
import { Treating } from "../fields/treatment";
import { Haul } from "../haul";
import { BaleHaul } from "../haul/bales";
import { GoodsHaul } from "../haul/goods-jobs";
import { Loading } from "../haul/loading";
import { Planning } from "../planning";
import { Moves } from "../relocate";
import { Roads } from "../roads";
import { Structures } from "../structures";
import { Ground, type PagedGrid, Terrain } from "../terrain";
import { Vegetation } from "../vegetation";
import { Planted } from "../vegetation/planted";
import { Vehicles } from "../vehicles";
import { Weather } from "../weather";
import { Moisture } from "../weather/moisture";
import { Workers } from "../workers";
import { Chance } from "./chance";

/**
 * Two runs that went the same have the same hashes, down to the last bit of every number. What the player has
 * selected or is drawing, what was only looked up, and how often something changed, is left out.
 */

/** What each part of the game is made of. */
const PARTS = {
    clock: (w) => w.resource(Clock).elapsed,
    chance: (w) => w.resource(Chance),
    money: (w) => [w.resource(Money).balance, w.resource(Trade)],
    loans: (w) => w.resource(Loans),
    difficulty: (w) => w.resource(Difficulty),
    vehicles: (w) => w.resource(Vehicles).list,
    structures: (w) => w.resource(Structures).list,
    roads: (w) => w.resource(Roads).graph,
    fields: (w) => w.resource(Fields).list,
    rotations: (w) => w.resource(Rotations).list,
    work: (w) => [Harvest, HeaderTrips, Sowing, Tilling, Treating, Irrigating, Mowing, Baling].map((work) => w.resource<object>(work)),
    haul: (w) => [Haul, GoodsHaul, BaleHaul, Loading, Moves].map((work) => w.resource<object>(work)),
    bales: (w) => w.resource(Bales).onFields,
    animals: (w) => w.resource(AnimalClock),
    workers: (w) => w.resource(Workers),
    land: (w) => [w.resource(Land).plots, w.resource(Land).neighbours, w.resource(Neighbours)],
    auctions: (w) => {
        const { next, coming, live, owed } = w.resource(Auctions);
        return { next, coming, live, owed };
    },
    contracts: (w) => w.resource(Contracts),
    planning: (w) => [w.resource(Planning).items, w.resource(Planning).projects],
    areas: (w) => w.resource(Areas).list,
    barriers: (w) => w.resource(Barriers).list,
    plants: (w) => [w.resource(Planted).list, w.resource(Vegetation).settings, w.resource(Vegetation).cleared],
    weather: (w) => [w.resource(Weather), w.resource(Moisture)],
    terrain: (w) => w.resource(Terrain).map?.heights,
    ground: (w) => [w.resource(Ground).cover, w.resource(Ground).roads, w.resource(Ground).areas].map(pagesOf),
} satisfies Record<string, (world: World) => unknown>;
export type Part = keyof typeof PARTS;

/** Kept for speed or for show, wherever they turn up: how often something changed depends on who looked. */
const LEFT_OUT = new Set(["version", "terrainVersion", "fieldsVersion", "news", "message"]);

/** A grid's pages with anything on them, in order of place. */
const pagesOf = ({ pages }: PagedGrid<Uint8Array<ArrayBuffer>> | PagedGrid<Uint16Array<ArrayBuffer>>) =>
    [...pages].sort(([a], [b]) => a - b).map(([at, { data }]) => [at, data]);

/** Takes in numbers and gives one for all of them, in their order. */
class Hash {
    private a = 0x9e3779b9;
    private b = 0x85ebca6b;
    private readonly float = new Float64Array(1);
    private readonly words = new Uint32Array(this.float.buffer);

    word(value: number): void {
        this.a = Math.imul(this.a ^ value, 0x01000193);
        this.a = (this.a << 13) | (this.a >>> 19);
        this.b = Math.imul(this.b ^ value ^ (this.a >>> 7), 0x5bd1e995);
    }

    number(value: number): void {
        // -0 and 0 are the same.
        this.float[0] = value + 0;
        this.word(this.words[0]!);
        this.word(this.words[1]!);
    }

    text(value: string): void {
        this.word(value.length);
        for (let i = 0; i < value.length; i++) this.word(value.charCodeAt(i));
    }

    toString(): string {
        return [this.a, this.b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
    }
}

/** How deep in a part the things it is a list of may lie; one met further in is a link to it, and counts by its number. */
const OWN_DEPTH = 2;

function add(hash: Hash, value: unknown, depth: number, met: Map<object, number>): void {
    if (typeof value === "number") return hash.number(value);
    if (typeof value === "string") return hash.text(value);
    if (typeof value === "boolean") return hash.word(value ? 1 : 2);
    if (value === null || value === undefined) return hash.word(3);
    // A kind of machine or building on order; other functions have the same name in every run too.
    if (typeof value === "function") return hash.text(value.name);
    if (typeof value !== "object") return;
    const { id } = value as { id?: unknown };
    if (depth > OWN_DEPTH && typeof id === "number" && id > 0) return hash.text(`${value.constructor.name} ${id}`);
    // Two that look at each other: the number of the first meeting will do.
    const known = met.get(value);
    if (known !== undefined) return hash.word(known);
    met.set(value, met.size);
    if (ArrayBuffer.isView(value)) {
        hash.word(value.byteLength);
        for (const n of value as unknown as Iterable<number>) hash.number(n);
        return;
    }
    if (Array.isArray(value) || value instanceof Set) {
        const all = [...(value as Iterable<unknown>)];
        hash.word(all.length);
        for (const item of all) add(hash, item, depth + 1, met);
        return;
    }
    if (value instanceof Map) {
        hash.word(value.size);
        for (const [key, item] of value as Map<unknown, unknown>) {
            add(hash, key, depth + 1, met);
            add(hash, item, depth + 1, met);
        }
        return;
    }
    for (const key of Object.keys(value).sort()) {
        if (LEFT_OUT.has(key)) continue;
        hash.text(key);
        add(hash, (value as Record<string, unknown>)[key], depth + 1, met);
    }
}

/** A hash of each part of the game, so that where two runs differ also says where to look. */
export function hashSim(world: World): Record<Part, string> {
    return Object.fromEntries(
        Object.entries(PARTS).map(([part, read]) => {
            const hash = new Hash();
            add(hash, read(world), 0, new Map());
            return [part, hash.toString()];
        }),
    ) as Record<Part, string>;
}
