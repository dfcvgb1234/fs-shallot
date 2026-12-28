import type { World } from "@dylanebert/shallot";
import { around, Ground, type PagedGrid, RESOLUTION, type SampleRect, TABLE, Terrain, type TerrainSettings } from "../terrain";
import { Driving } from "../vehicles";
import { DRAWN_BY, LastTick } from "../vehicles/last-tick";
import { CLASSES, COPIED, FIXED, rootsOf } from "./copied";

/** A value as it is sent: a number, text and the like as it is, else one of the known objects, one of the known classes, or a list of values. */
export type Sent = null | undefined | number | string | boolean | { ref: number } | { type: number } | { value: object };

/** What a cell of the ground is kept in. */
export type Cells = Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>;
/** What changed of a grid of the ground's cover, in whole pages. */
export interface GridChanges {
    size: number;
    pages: { px: number; pz: number; data: Cells }[];
    gone: { px: number; pz: number }[];
}
/** Heights of a rectangle of samples, row by row. */
interface Heights {
    min: number;
    max: number;
    heights: Float32Array<ArrayBuffer>;
}
export const GRIDS = ["cover", "roads", "areas"] as const;

/** All that changed since the last time: plain data, to be put in place by ../protocol/copy. */
export interface Changes {
    /** objects not sent before, by number, and the place of their class in `CLASSES` */
    made: [id: number, type: number][];
    /** what a key of an object or a map holds now, or all that is in a list; what holds an object comes before what is in that */
    put: ([id: number, key: Sent, value: Sent] | [id: number, items: Sent[]])[];
    drop: [id: number, key: Sent][];
    /** objects that nothing holds any more */
    gone: number[];
    ground: { rect: SampleRect; map: Heights; shown: Heights | null; /** the settings of another map, or null for an edit of the one there was */ other: TerrainSettings | null; waterDistance: Float32Array | null } | null;
    grids: Partial<Record<(typeof GRIDS)[number], GridChanges>>;
    looks: { ids: number[]; data: Uint8Array<ArrayBuffer> } | null;
    /** the machines on their way, by id, and `MOVES` numbers of each: where the last tick found it. Null while nothing changed. */
    moves: { ids: number[]; numbers: Float64Array<ArrayBuffer> } | null;
}

/** Numbers of a machine in `Changes.moves`: its place, heading, shown heading and the tip of its bed, and then those in `DRAWN_BY`, NaN for one it has not. */
export const MOVES = 5 + DRAWN_BY.length;

/** An object that was sent, and what of it. */
interface Known {
    id: number;
    /** the last look at which something still held it */
    seen: number;
    object: object;
    /** its keys, and the values last sent for them: objects as they are, and lists of values as a copy */
    keys: unknown[];
    values: unknown[];
    items: unknown[] | null;
}

/** A list of values that was sent, and what was in it. */
class Copied {
    readonly of: object;
    readonly copy: object;
    constructor(of: object, copy: object) {
        this.of = of;
        this.copy = copy;
    }
}

const isPrimitive = (value: unknown) => value === null || (typeof value !== "object" && typeof value !== "function");
/** Whether a list holds nothing but values, itself or in lists of its own. It is sent whole then. */
const isValue = (value: unknown): boolean =>
    isPrimitive(value) || (Array.isArray(value) ? value.every(isValue) : value instanceof Set && [...value].every(isPrimitive));

const copyOf = (value: unknown): unknown => (Array.isArray(value) ? value.map(copyOf) : value instanceof Set ? new Set(value) : value);

function same(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a)) {
        if (!Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
        return true;
    }
    if (a instanceof Set) return b instanceof Set && a.size === b.size && [...a].every((v) => b.has(v));
    return false;
}

const types = new Map<unknown, number>(CLASSES.map((type, i) => [type, i]));

/** Finds what changed of a world since it last looked. One page's worth: each needs one of its own. */
export class Copier {
    private readonly world: World;
    private readonly known = new Map<object, Known>();
    private nextId = COPIED.length;
    private round = 0;
    private map: object | null = null;
    private settled = -1;
    private shown = false;
    private moved = "";
    private readonly grids = new Map<string, { version: number; size: number; pages: Set<number> }>();
    private changes!: Changes;

    constructor(world: World) {
        this.world = world;
        for (const [id, object] of rootsOf(world).entries()) this.known.set(object, { id, seen: 0, object, keys: [], values: [], items: null });
    }

    look(): Changes {
        this.round++;
        this.changes = { made: [], put: [], drop: [], gone: [], ground: null, grids: {}, looks: null, moves: null };
        for (const [i, root] of rootsOf(this.world).entries()) {
            const known = this.known.get(root)!;
            known.seen = this.round;
            for (const [at, key] of COPIED[i]!.keys.entries()) this.compare(known, at, key, root[key], key);
        }
        for (const [object, { id, seen }] of this.known) {
            if (seen === this.round) continue;
            this.known.delete(object);
            this.changes.gone.push(id);
        }
        this.lookAtGround();
        this.lookAtMoves();
        return this.changes;
    }

    /** Send what a key holds if that is another, and what changed in it. `guess` is where the key should be among those known. */
    private compare(known: Known, guess: number, key: unknown, value: unknown, name: string): void {
        const { keys, values } = known;
        // Nearly always they are in the same order as the last time.
        let at = keys[guess] === key ? guess : keys.indexOf(key);
        const fresh = at < 0;
        const was = fresh ? undefined : values[at];
        if (!fresh && Object.is(was, value) && isPrimitive(value)) return;
        if (was instanceof Copied && (FIXED.has(name) ? was.of === value : same(was.copy, value))) return;
        if (fresh) at = keys.push(key) - 1;
        if (isPrimitive(value)) {
            values[at] = value;
            this.changes.put.push([known.id, this.sent(key), value as Sent]);
            return;
        }
        if (FIXED.has(name) || isValue(value)) {
            const copied = new Copied(value as object, FIXED.has(name) ? (value as object) : (copyOf(value) as object));
            values[at] = copied;
            this.changes.put.push([known.id, this.sent(key), { value: copied.copy }]);
            return;
        }
        if (was !== value) {
            values[at] = value;
            this.changes.put.push([known.id, this.sent(key), this.sent(value)]);
        }
        if (typeof value === "object") this.visit(value!);
    }

    /** How a value is sent. An object is given a number here, but not looked into. */
    private sent(value: unknown): Sent {
        if (isPrimitive(value)) return value as Sent;
        if (typeof value === "function") return { type: types.get(value)! };
        const object = value as object;
        const known = this.known.get(object);
        if (known) return { ref: known.id };
        const type = types.get(object.constructor);
        if (type === undefined) throw new Error(`the page can't have a copy of a ${object.constructor?.name}: list it in src/sim/copied.ts`);
        const id = this.nextId++;
        this.known.set(object, { id, seen: 0, object, keys: [], values: [], items: null });
        this.changes.made.push([id, type]);
        return { ref: id };
    }

    /** Send what changed in an object, unless it was looked at already. */
    private visit(object: object): void {
        const known = this.known.get(object)!;
        if (known.seen === this.round) return;
        known.seen = this.round;
        if (Array.isArray(object)) {
            const { items } = known;
            if (!items || items.length !== object.length || object.some((item, i) => !Object.is(item, items[i]))) {
                known.items = [...object];
                this.changes.put.push([known.id, object.map((item) => (typeof item === "object" && item && isValue(item) ? { value: copyOf(item) as object } : this.sent(item)))]);
            }
            for (const item of object) if (typeof item === "object" && item && !isValue(item)) this.visit(item);
            return;
        }
        const { keys } = known;
        const isMap = object instanceof Map;
        let count = 0;
        if (isMap)
            for (const [key, value] of object) {
                this.compare(known, count++, key, value, "");
            }
        else
            for (const key in object) {
                const value = (object as Record<string, unknown>)[key];
                // What it calls, or has only looked up, is nothing to draw.
                if ((typeof value === "function" && !types.has(value)) || value instanceof WeakMap) continue;
                this.compare(known, count++, key, value, key);
            }
        if (keys.length === count) return;
        for (let i = keys.length - 1; i >= 0; i--) {
            const key = keys[i];
            if (isMap ? object.has(key) : Object.hasOwn(object, key as string)) continue;
            keys.splice(i, 1);
            known.values.splice(i, 1);
            this.changes.drop.push([known.id, this.sent(key)]);
        }
    }

    private lookAtGround(): void {
        const terrain = this.world.resource(Terrain);
        const { map, shown } = terrain;
        // Nobody draws in this world, so that this is where these are used up.
        const rects = [terrain.touched, terrain.moved].filter((rect) => rect !== null);
        terrain.touched = terrain.moved = null;
        const other = map !== this.map;
        if (map && (other || rects.length || this.settled !== terrain.settled || this.shown !== !!shown)) {
            const whole = other || this.shown !== !!shown;
            const rect: SampleRect = whole
                ? [0, 0, RESOLUTION - 1, RESOLUTION - 1]
                : rects.length ? rects.reduce(around) : [0, 0, -1, -1];
            const within = ({ heights, min, max }: { heights: Float32Array; min: number; max: number }): Heights => {
                const [i0, j0, i1, j1] = rect;
                const width = i1 - i0 + 1;
                const out = new Float32Array(width * (j1 - j0 + 1));
                for (let j = j0; j <= j1; j++) out.set(heights.subarray(j * RESOLUTION + i0, j * RESOLUTION + i1 + 1), (j - j0) * width);
                return { min, max, heights: out };
            };
            this.changes.ground = { rect, map: within(map), shown: shown && within(shown), other: other ? { ...map.settings } : null, waterDistance: other || this.settled !== terrain.settled ? map.waterDistance.slice() : null };
            Object.assign(this, { map, settled: terrain.settled, shown: !!shown });
        }
        const ground = this.world.resource(Ground);
        for (const name of GRIDS) {
            const changes = this.gridChanges(name, ground[name] as PagedGrid<Cells>);
            if (changes) this.changes.grids[name] = changes;
        }
        const { looks } = ground;
        if (!looks.dirty.size) return;
        this.changes.looks = { ids: [...looks.dirty], data: Uint8Array.from([...looks.dirty].flatMap((id) => [...looks.data.subarray(id * 4, id * 4 + 4)])) };
        looks.dirty.clear();
    }

    private lookAtMoves(): void {
        const { run } = this.world.resource(Driving);
        // What was put somewhere since the tick is there already.
        const moving = [...this.world.resource(LastTick).before].filter(([vehicle, { left }]) => left !== null && left === vehicle.position);
        const now = `${run} ${moving.length}`;
        if (now === this.moved) return;
        this.moved = now;
        const numbers = new Float64Array(moving.length * MOVES);
        for (const [i, [, { position, heading, shownHeading, tip, parts }]] of moving.entries()) {
            numbers.set([...position, heading, shownHeading, tip], i * MOVES);
            for (const [k, part] of parts.entries()) numbers[i * MOVES + 5 + k] = part ?? NaN;
        }
        this.changes.moves = { ids: moving.map(([vehicle]) => vehicle.id), numbers };
    }

    private gridChanges(name: string, grid: PagedGrid<Cells>): GridChanges | null {
        const was = this.grids.get(name) ?? { version: -1, size: -1, pages: new Set<number>() };
        if (was.version === grid.version && was.size === grid.size) return null;
        const pages = [...grid.pages.values()].filter((page) => page.version > was.version || grid.size !== was.size).map(({ px, pz, data }) => ({ px, pz, data: data.slice() }));
        const gone = grid.size !== was.size ? [] : [...was.pages].filter((key) => !grid.pages.has(key)).map((key) => ({ px: key % TABLE, pz: Math.floor(key / TABLE) }));
        this.grids.set(name, { version: grid.version, size: grid.size, pages: new Set(grid.pages.keys()) });
        return { size: grid.size, pages, gone };
    }
}
