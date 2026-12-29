import type { World } from "@dylanebert/shallot";
import { landMade } from "../countryside";
import { Auctions } from "../countryside/auction";
import { Clock, dateText } from "../economy/clock";
import { Money } from "../economy/money";
import { ownFields } from "../fields";
import { Shaping } from "../planning/shaping";
import { type Structure, Structures } from "../structures";
import { Ground, heightRange, type Heightmap, Terrain, waterDistanceField } from "../terrain";
import { HeaderWagon, TakingUp, type Vehicle, Vehicles } from "../vehicles";
import { CLASS_NAMES, PARTS_OF_OTHERS, SAVED, SAVE_FORMAT, savedPart, type SavedPart } from "./saved";

/**
 * A farm written down, and put back in a world of its own. What is saved is listed in ./saved, and ./save-file makes a
 * file of it. Each part is text that can be read: plain objects are as they are, and what JSON has no way to say is an
 * object with a key that begins with `$`:
 *
 *     {"$": "Infinity"}                         a number that JSON hasn't, or undefined
 *     {"$is": "Grain truck", "$id": "machine 4", ...}   an object of a class, with what is not as it is in a new one
 *     {"$ref": "machine 4"}                     the same object again
 *     {"$list": [...], "$id": 12}               a list that something else holds too
 *     {"$map": [[key, value], ...]}, {"$set": [...]}, {"$numbers": "Float32Array", "of": "<base64>"}
 *     {"$class": "Grain truck"}                 the class itself, as of a machine on order
 */

/** The ground, as the bytes of its cells. */
export interface SavedGround {
    /** the heights as they were made, and with what was changed since if anything was */
    base: Uint8Array<ArrayBuffer>;
    heights: Uint8Array<ArrayBuffer> | null;
    offsets: Uint8Array<ArrayBuffer> | null;
    /** what covers it: where each page of the grid is, two numbers each, and the cells of all of them in a row */
    pages: Uint8Array<ArrayBuffer>;
    cover: Uint8Array<ArrayBuffer>;
}

export interface Save {
    format: number;
    /** each part as JSON, by its name in `SAVED` */
    parts: Record<string, string>;
    ground: SavedGround;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Node = { [key: string]: Json };
type Holder = Node | Json[];
type Fields = Record<string, unknown>;
type Class = new (...args: never[]) => object;

const typeOf = new Map<string, Class>(CLASS_NAMES);
const nameOf = new Map<unknown, string>(CLASS_NAMES.map(([name, type]) => [type, name]));

const ARRAYS = { Uint8Array, Uint16Array, Uint32Array, Int32Array, Float32Array, Float64Array } as const;

/** A set of more numbers than this isn't meant to be read by anyone. */
const MANY = 200;

export function toBase64(bytes: Uint8Array): string {
    let text = "";
    // As arguments of a call, so not all at once.
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

const bytesOf = ({ buffer, byteOffset, byteLength }: ArrayBufferView): Uint8Array<ArrayBuffer> => new Uint8Array(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer);

const isPlain = (value: object): boolean => value.constructor === Object || Object.getPrototypeOf(value) === null;

/** Whether two values are the same, down to what is in them. Objects of a class never are. */
function same(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
    if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => same(item, b[i]));
    if (a instanceof Set) return b instanceof Set && a.size === b.size && [...a].every((item) => b.has(item));
    if (!isPlain(a) || !isPlain(b)) return false;
    const [keys, others] = [Object.keys(a), Object.keys(b)];
    return keys.length === others.length && keys.every((key) => Object.hasOwn(b, key) && same((a as Fields)[key], (b as Fields)[key]));
}

/** An object that was written, and where. */
interface Written {
    holder: Holder;
    key: string;
    id: number;
    /** left out for being as in a new one */
    left: boolean;
}

/** Writes objects down, each once. */
class Writer {
    private readonly names = new Map<object, string>();
    private readonly written = new Map<object, Written>();
    private readonly fresh = new Map<Class, Fields>();
    private nextId = 1;

    /** Have an object be known by a name wherever it turns up. It is written with `define`. */
    name(object: object, name: string): void {
        this.names.set(object, name);
    }

    define(object: object, path: string): Json {
        const node = this.instance(object, undefined, path);
        node.$id = this.names.get(object)!;
        return node;
    }

    /** Write a value at a key. With `base`, the value it has in a new object, it is left out when it is the same. */
    put(holder: Holder, key: string, value: unknown, base: { value: unknown } | null, path: string): void {
        const set = (node: Json) => ((holder as Node)[key] = node);
        if (base && Object.is(value, base.value)) return;
        if (value === null || typeof value === "string" || typeof value === "boolean") return void set(value);
        if (value === undefined) return void set({ $: "undefined" });
        if (typeof value === "number") return void set(Number.isFinite(value) && !Object.is(value, -0) ? value : { $: Object.is(value, -0) ? "-0" : String(value) });
        if (typeof value === "function") {
            const name = nameOf.get(value);
            if (!name) throw new Error(`${path} is a function, which can't be saved`);
            return void set({ $class: name });
        }
        if (typeof value !== "object") throw new Error(`${path} is a ${typeof value}, which can't be saved`);
        const name = this.names.get(value);
        if (name) return void set({ $ref: name });
        const known = this.written.get(value);
        if (known) return void set({ $ref: this.share(value, known, path) });
        const written: Written = { holder, key, id: 0, left: base !== null && same(value, base.value) };
        this.written.set(value, written);
        if (!written.left) this.write(value, written, base?.value, path);
    }

    /** Give an object that is met again a number, where it was written. */
    private share(value: object, known: Written, path: string): number {
        const { holder, key } = known as { holder: Node; key: string };
        if (known.left) {
            known.left = false;
            this.write(value, known, undefined, path);
        }
        if (known.id) return known.id;
        known.id = this.nextId++;
        const node = holder[key]!;
        if (Array.isArray(node)) holder[key] = { $id: known.id, $list: node };
        else (node as Node).$id = known.id;
        return known.id;
    }

    private write(value: object, { holder, key }: Written, base: unknown, path: string): void {
        // In place before what is in it is written, as that may point back to it.
        const set = <T extends Json>(node: T): T => {
            (holder as Node)[key] = node;
            return node;
        };
        if (Array.isArray(value)) {
            const out = set([] as Json[]);
            for (const [i, item] of value.entries()) this.item(out, item, Array.isArray(base) ? base[i] : undefined, `${path}[${i}]`);
            return;
        }
        if (value instanceof Map) {
            const $map: Json[] = [];
            set({ $map });
            for (const [k, item] of value) {
                const pair: Json[] = [];
                $map.push(pair);
                this.item(pair, k, undefined, `${path} key`);
                this.item(pair, item, undefined, `${path}[${typeof k === "object" ? "…" : String(k)}]`);
            }
            return;
        }
        if (value instanceof Set) {
            if (value.size > MANY && [...value].every(Number.isFinite)) return void set({ $numbers: "Set", of: toBase64(bytesOf(Float64Array.from(value as Set<number>))) });
            const $set: Json[] = [];
            set({ $set });
            for (const item of value) this.item($set, item, undefined, `${path} item`);
            return;
        }
        if (ArrayBuffer.isView(value)) {
            const kind = Object.entries(ARRAYS).find(([, type]) => value instanceof type)?.[0];
            if (!kind) throw new Error(`${path} is a kind of list that can't be saved`);
            return void set({ $numbers: kind, of: toBase64(bytesOf(value)) });
        }
        if (!isPlain(value)) return void this.instance(value, base, path, set);
        const node = set({} as Node);
        for (const k of Object.keys(value)) {
            if (k.startsWith("$")) throw new Error(`${path}.${k}: such a key can't be saved`);
            // What is in it is written in full, but an object of a class still only by what differs.
            this.item(node, (value as Fields)[k], (base as Fields | undefined)?.[k], `${path}.${k}`, k);
        }
    }

    /** Write something in a list or a plain object. `base` is what stands there in a new one, for what is of a class. */
    private item(holder: Holder, value: unknown, base: unknown, path: string, key = String((holder as Json[]).length)): void {
        // Kept in place meanwhile.
        if (Array.isArray(holder)) holder.push(null);
        if (typeof value !== "object" || !value || this.names.has(value) || this.written.has(value)) return this.put(holder, key, value, null, path);
        const written: Written = { holder, key, id: 0, left: false };
        this.written.set(value, written);
        this.write(value, written, base, path);
    }

    private instance(value: object, base: unknown, path: string, place: (node: Node) => void = () => {}): Node {
        const type = value.constructor as Class;
        const name = nameOf.get(type);
        if (!name) throw new Error(`${path} is a ${type?.name}, which can't be saved: give it a name in src/sim/saved.ts`);
        const own = typeof base === "object" && base?.constructor === type;
        if (!own && PARTS_OF_OTHERS.has(type)) throw new Error(`${path} is met before what it is a part of, and couldn't be made again without that`);
        if (!own && !this.fresh.has(type)) this.fresh.set(type, new type() as Fields);
        const from = own ? (base as Fields) : this.fresh.get(type)!;
        const node: Node = { $is: name };
        place(node);
        for (const [key, item] of Object.entries(value)) {
            // Made with it, or taken up again (see `TakingUp`).
            if (typeof item === "function" && !nameOf.has(item)) continue;
            this.put(node, key, item, Object.hasOwn(from, key) ? { value: from[key] } : null, `${path}.${key}`);
        }
        return node;
    }
}

/** Makes the objects again that a `Writer` wrote, in the same order. */
class Reader {
    private readonly known = new Map<string | number, object>();
    /** those that were made with another and are taken: each is one thing only */
    private readonly taken = new Set<object>();

    /** Make an object that others may point to before it is read. */
    announce({ $is, $id }: Node): void {
        const type = typeOf.get($is as string);
        if (!type) throw new Error(`there is no ${$is} in this version of the game`);
        this.known.set($id as string, new type());
    }

    read(node: Json, there?: unknown): unknown {
        if (typeof node !== "object" || node === null) return node;
        if (Array.isArray(node)) return this.fill([], node, there);
        if ("$" in node) return node.$ === "undefined" ? undefined : Number(node.$);
        if ("$ref" in node) {
            const object = this.known.get(node.$ref as string | number);
            if (!object) throw new Error(`${node.$ref} is missing`);
            return object;
        }
        if ("$class" in node) {
            const type = typeOf.get(node.$class as string);
            if (!type) throw new Error(`there is no ${node.$class} in this version of the game`);
            return type;
        }
        if ("$is" in node) return this.instance(node, there);
        const bind = <T extends object>(object: T): T => {
            if (node.$id !== undefined) this.known.set(node.$id as number, object);
            return object;
        };
        if ("$list" in node) return this.fill(bind([]), node.$list as Json[], there);
        if ("$map" in node) {
            const map = bind(new Map<unknown, unknown>());
            for (const [key, value] of node.$map as [Json, Json][]) map.set(this.read(key), this.read(value));
            return map;
        }
        if ("$set" in node) {
            const set = bind(new Set<unknown>());
            for (const item of node.$set as Json[]) set.add(this.read(item));
            return set;
        }
        if ("$numbers" in node) {
            const { buffer } = fromBase64(node.of as string);
            if (node.$numbers === "Set") return bind(new Set(new Float64Array(buffer)));
            return bind(new ARRAYS[node.$numbers as keyof typeof ARRAYS](buffer));
        }
        const object = bind({} as Fields);
        for (const [key, value] of Object.entries(node)) if (key !== "$id") object[key] = this.read(value, (there as Fields | undefined)?.[key]);
        return object;
    }

    private fill(list: unknown[], items: Json[], there: unknown): unknown[] {
        for (const [i, item] of items.entries()) list.push(this.read(item, Array.isArray(there) ? there[i] : undefined));
        return list;
    }

    private instance(node: Node, there: unknown): object {
        const { $is, $id, ...rest } = node;
        const type = typeOf.get($is as string);
        if (!type) throw new Error(`there is no ${$is} in this version of the game`);
        const announced = $id === undefined ? undefined : this.known.get($id as string | number);
        const own = typeof there === "object" && there?.constructor === type && !this.taken.has(there) ? there : null;
        const object = (announced ?? own ?? new type()) as Fields;
        this.taken.add(object);
        if ($id !== undefined) this.known.set($id as string | number, object);
        for (const [key, value] of Object.entries(rest)) object[key] = this.read(value, object[key]);
        return object;
    }
}

const machineName = ({ id }: Vehicle) => `machine ${id}`;
const buildingName = ({ id }: Structure) => `building ${id}`;

/** Why the farm can't be saved at the moment, for the player, or null. */
export function saveProblem(world: World): string | null {
    if (world.resource(Auctions).live) return "Wait until the auction is over";
    if (world.resource(Shaping).stroke) return "Let go of the ground first";
    return world.resource(Terrain).map && landMade(world) ? null : "The land is still being made";
}

/** The farm to be saved, or why it can't be, and what there is to say of it in a list. */
export function save(world: World) {
    let saved: Save;
    try {
        saved = writeSave(world);
    } catch (error) {
        const problem = saveProblem(world);
        // Something is in it that nobody thought of: that has to be found out about.
        if (!problem) console.error("the farm can't be saved:", error);
        return { problem: problem ?? `This farm can't be saved: ${(error as Error).message}`, save: null, about: null };
    }
    const { elapsed } = world.resource(Clock);
    const { seed, size } = world.resource(Terrain).map!.settings;
    const about = {
        date: dateText(elapsed),
        elapsed,
        money: world.resource(Money).balance,
        fields: ownFields(world).length,
        machines: world.resource(Vehicles).list.filter((v) => !(v instanceof HeaderWagon)).length,
        buildings: world.resource(Structures).list.filter((s) => !s.public).length,
        seed,
        size,
    };
    return { problem: null, save: saved, about };
}

/** Write the farm down. It changes nothing, and goes between two ticks only. */
export function writeSave(world: World): Save {
    const problem = saveProblem(world);
    if (problem) throw new Error(problem);
    const writer = new Writer();
    for (const building of world.resource(Structures).list) writer.name(building, buildingName(building));
    for (const machine of world.resource(Vehicles).list) writer.name(machine, machineName(machine));
    const parts: Record<string, string> = {};
    // Text only once all is written: a list gets its number when it is met again.
    const nodes: Node = {};
    for (const name of Object.keys(SAVED) as SavedPart[]) {
        const state = savedPart(world, name) as Fields;
        if (state instanceof Map || Array.isArray(state)) {
            writer.put(nodes, name, state, null, name);
            continue;
        }
        const node: Node = {};
        nodes[name] = node;
        const without = new Set(SAVED[name].without);
        for (const [key, value] of Object.entries(state)) {
            if (without.has(key) || (typeof value === "function" && !nameOf.has(value))) continue;
            if (key === "list" && (name === "Structures" || name === "Vehicles")) node[key] = (value as object[]).map((object, i) => writer.define(object, `${name}.list[${i}]`));
            else writer.put(node, key, value, null, `${name}.${key}`);
        }
    }
    for (const [name, node] of Object.entries(nodes)) parts[name] = JSON.stringify(node);
    return { format: SAVE_FORMAT, parts, ground: writeGround(world) };
}

function writeGround(world: World): SavedGround {
    const { map, base, offsets, edited } = world.resource(Terrain);
    const pages = [...world.resource(Ground).cover.pages.values()];
    const cells = pages[0]?.data.length ?? 0;
    const cover = new Uint16Array(pages.length * cells);
    for (const [i, { data }] of pages.entries()) cover.set(data, i * cells);
    return {
        base: bytesOf(base ?? map!.heights),
        heights: edited ? bytesOf(map!.heights) : null,
        offsets: edited ? bytesOf(offsets) : null,
        pages: bytesOf(Uint16Array.from(pages.flatMap(({ px, pz }) => [px, pz]))),
        cover: bytesOf(cover),
    };
}

/** Lay the ground of a saved farm. It has to come before the rules start, or they would make a map of their own. */
export function readGround(world: World, { parts, ground }: Save): void {
    const { settings } = JSON.parse(parts.Terrain!) as { settings: Heightmap["settings"] };
    const heights = new Float32Array((ground.heights ?? ground.base).slice().buffer);
    const [min, max] = heightRange(heights);
    const state = world.resource(Terrain);
    Object.assign(state, {
        settings: { ...settings },
        base: new Float32Array(ground.base.slice().buffer),
        map: { settings: { ...settings }, heights, waterDistance: waterDistanceField(heights, settings.size), min, max },
    });
    if (ground.offsets) state.offsets.set(new Float32Array(ground.offsets.slice().buffer));
    const { cover } = world.resource(Ground);
    cover.reset(settings.size);
    const pages = new Uint16Array(ground.pages.slice().buffer);
    const all = new Uint16Array(ground.cover.slice().buffer);
    for (let i = 0; i < pages.length / 2; i++) {
        const { data } = cover.ensure(pages[i * 2]!, pages[i * 2 + 1]!);
        data.set(all.subarray(i * data.length, (i + 1) * data.length));
    }
}

/** Put a saved farm in a world whose rules have started on its ground. */
export function readSave(world: World, { format, parts }: Save): void {
    if (format !== SAVE_FORMAT) throw new Error("it is from another version of the game");
    const reader = new Reader();
    // A part that came after it was saved is as in a new game.
    const nodes = (Object.keys(SAVED) as SavedPart[]).filter((name) => parts[name] !== undefined).map((name) => [name, JSON.parse(parts[name]!) as Node] as const);
    for (const [name, { list }] of nodes) if (name === "Structures" || name === "Vehicles") for (const node of list as Node[]) reader.announce(node);
    for (const [name, node] of nodes) {
        const state = savedPart(world, name);
        if (state instanceof Map) {
            state.clear();
            for (const [key, value] of reader.read(node) as Map<unknown, unknown>) state.set(key, value);
        } else for (const [key, value] of Object.entries(node)) (state as Fields)[key] = reader.read(value);
    }
    for (const takeUp of world.resource(TakingUp)) takeUp(world);
}
