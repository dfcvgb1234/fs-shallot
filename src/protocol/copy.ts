import type { World } from "@dylanebert/shallot";
import { CLASSES, rootsOf } from "../sim/copied";
import { type Cells, type Changes, GRIDS, type GridChanges, MOVES, type Sent } from "../sim/copy";
import { around, Ground, type PagedGrid, RESOLUTION, type SampleRect, Terrain } from "../terrain";
import { Vehicles } from "../vehicles";
import { LastTick } from "../vehicles/last-tick";
import { layFloors } from "../structures";
import { survey } from "../vegetation";

/** What the page works out for itself from the copy, as the rules do from the original. */
function catchUp(world: World): void {
    const { map } = world.resource(Terrain);
    if (map) survey(world, map);
}

/**
 * The page's copy of what it draws, in a world of its own (see ../sim/copied). `apply` makes it what the rules had when
 * they last looked. What is looked at here is never written back: only orders change anything.
 */
export class Copy {
    private readonly world: World;
    private readonly objects = new Map<number, object>();
    private readonly numbers = new WeakMap<object, number>();

    constructor(world: World) {
        this.world = world;
        for (const [id, root] of rootsOf(world).entries()) this.bind(id, root);
        layFloors(world);
    }

    apply({ made, put, drop, gone, ground, grids, looks, moves }: Changes): void {
        const types = new Map(made);
        const { objects } = this;
        const read = (sent: Sent, there?: unknown): unknown => {
            if (typeof sent !== "object" || sent === null) return sent;
            if ("value" in sent) return sent.value;
            if ("type" in sent) return CLASSES[sent.type];
            return objects.get(sent.ref) ?? this.bind(sent.ref, this.make(CLASSES[types.get(sent.ref)!]!, there));
        };
        for (const change of put) {
            const object = objects.get(change[0])!;
            if (change.length === 2) {
                const list = object as unknown[];
                list.splice(0, list.length, ...change[1].map((item, i) => read(item, list[i])));
                continue;
            }
            const [, key, value] = change;
            if (object instanceof Map) {
                const at = read(key);
                object.set(at, read(value, object.get(at)));
                continue;
            }
            const there = (object as Record<string, unknown>)[key as string];
            const next = read(value, there);
            if (!Object.is(next, there) || !Object.hasOwn(object, key as string)) (object as Record<string, unknown>)[key as string] = next;
        }
        for (const [id, key] of drop) {
            const object = objects.get(id)!;
            if (object instanceof Map) object.delete(read(key));
            else delete (object as Record<string, unknown>)[key as string];
        }
        for (const id of gone) objects.delete(id);
        if (ground) this.applyGround(ground);
        const cover = this.world.resource(Ground);
        for (const name of GRIDS) if (grids[name]) applyGrid(cover[name] as PagedGrid<Cells>, grids[name]);
        if (looks)
            for (const [i, id] of looks.ids.entries()) {
                cover.looks.data.set(looks.data.subarray(i * 4, i * 4 + 4), id * 4);
                cover.looks.dirty.add(id);
            }
        if (moves) this.applyMoves(moves);
        catchUp(this.world);
    }

    private applyMoves({ ids, numbers }: NonNullable<Changes["moves"]>): void {
        const { before } = this.world.resource(LastTick);
        const vehicles = new Map(this.world.resource(Vehicles).list.map((vehicle) => [vehicle.id, vehicle]));
        before.clear();
        for (const [i, id] of ids.entries()) {
            const vehicle = vehicles.get(id);
            if (!vehicle) continue;
            const [x, z, heading, shownHeading, tip, ...parts] = numbers.subarray(i * MOVES, (i + 1) * MOVES);
            before.set(vehicle, { position: [x!, z!], heading: heading!, shownHeading: shownHeading!, tip: tip!, parts: parts.map((part) => (Number.isNaN(part) ? undefined : part)), left: vehicle.position });
        }
    }

    private bind<T extends object>(id: number, object: T): T {
        this.objects.set(id, object);
        this.numbers.set(object, id);
        return object;
    }

    /** A new object of a class, or the one that is there already because what holds it made it. */
    private make(type: new (...args: never[]) => object, there: unknown): object {
        if (typeof there === "object" && there && there.constructor === type && !this.numbers.has(there)) return there;
        return new type();
    }

    private applyGround({ rect, map, shown, other, waterDistance }: NonNullable<Changes["ground"]>): void {
        const terrain = this.world.resource(Terrain);
        const size = RESOLUTION * RESOLUTION;
        if (other || !terrain.map) terrain.map = { settings: other ?? { ...terrain.settings }, heights: new Float32Array(size), waterDistance: waterDistance!, min: 0, max: 0 };
        if (waterDistance) terrain.map.waterDistance = waterDistance;
        write(terrain.map, rect, map);
        if (shown) {
            if (!terrain.shown || other) terrain.shown = { ...terrain.map, heights: new Float32Array(size) };
            terrain.shown.waterDistance = terrain.map.waterDistance;
            write(terrain.shown, rect, shown);
        } else terrain.shown = null;
        if (rect[2] >= rect[0]) terrain.touched = around(terrain.touched, rect);
    }
}

function write(map: { heights: Float32Array; min: number; max: number }, [i0, j0, i1, j1]: SampleRect, { min, max, heights }: { heights: Float32Array; min: number; max: number }): void {
    const width = i1 - i0 + 1;
    for (let j = j0; j <= j1; j++) map.heights.set(heights.subarray((j - j0) * width, (j - j0 + 1) * width), j * RESOLUTION + i0);
    map.min = min;
    map.max = max;
}

function applyGrid(grid: PagedGrid<Cells>, { size, pages, gone }: GridChanges): void {
    if (grid.size !== size) grid.reset(size);
    for (const { px, pz } of gone) {
        const page = grid.pageAt(px, pz);
        if (page) grid.remove(page);
    }
    for (const { px, pz, data } of pages) {
        const page = grid.ensure(px, pz);
        page.data.set(data);
        grid.touch(page);
    }
}
