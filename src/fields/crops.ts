import {
    type MeshHandle,
    MeshInstance,
    MeshMaterial,
    Meshes,
    NotShadowCaster,
    type Plugin,
    Transform,
    type World,
} from "@dylanebert/shallot";
import { AlphaMode, type MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import * as d from "typegpu/data";
import { Picture } from "../picture";
import { RtsCamera } from "../rts-camera";
import { CROP, CUT, Ground, heightAt, type Page, PAGE, shownMap, Terrain } from "../terrain";
import { mulberry32 } from "../terrain/noise";
import { CROP_WIND, GrainMaterial, GrainMaterialPlugin } from "./grain-material";
import { ConnectPlugin } from "../protocol/local";

/**
 * Crops are drawn from a few shared square tiles of tufts, laid over the planted ground near the camera. The
 * grain shader stands each tuft on the terrain and drops those whose spot has no standing crop, so a field
 * costs no geometry of its own, however large it is and however many there are. Tiles further off are bigger
 * and sparser; past the player's crop distance the terrain shader colors the ground like the crop.
 */

/** Tile side in meters per level; the largest is one page of the cover grid. */
export const TILE_SIZES = [16, 32, 64] as const;
/** Tufts along a side of every tile, so spacing grows with the tile. */
export const TILE_TUFTS = 32;
/** Meters from the camera within which each finer level is used. */
const LEVEL_DISTANCE = [72, 144] as const;
/**
 * The graphics card skips a pixel that something nearer already covers, so crops are quickest to draw from near to far.
 * It draws one mesh after the other, but the tiles of one mesh in any order: finest tiles take a mesh by how many meters
 * off they are, in steps up to these, and one more past the last.
 */
const RINGS = [12, 28, 48] as const;
/** Meshes a tile can have by its level and distance, from the nearest on. */
const RANKS = [...RINGS, Infinity].map(() => 0).concat(1, 2);
/** Orders a tile's tufts come in, each from near to far for a camera on another side of it. */
export const SIDES = 8;

/** Which mesh a tile takes so many meters from the camera. */
export function tileRank(level: number, distance: number): number {
    if (level > 0) return RINGS.length + level;
    const ring = RINGS.findIndex((far) => distance < far);
    return ring < 0 ? RINGS.length : ring;
}

/** On which side of a tile the camera is, with the way from the camera to the tile. */
export function tileSide(dx: number, dz: number): number {
    return (Math.round((Math.atan2(dz, dx) / (2 * Math.PI)) * SIDES) + SIDES) % SIDES;
}

/** The same triangles of a tile, with the tufts nearest to a camera on that side first. */
export function nearFirst(tile: { vertices: Float32Array; indices: Uint32Array; root: Float32Array }, side: number): Uint32Array {
    const angle = (side / SIDES) * 2 * Math.PI;
    const [ax, az] = [Math.cos(angle), Math.sin(angle)];
    const tufts = Array.from({ length: TILE_TUFTS * TILE_TUFTS }, (_, tuft) => {
        const v = tuft * 8;
        return { tuft, along: (tile.vertices[v * 8]! + tile.root[v * 2]!) * ax + (tile.vertices[v * 8 + 2]! + tile.root[v * 2 + 1]!) * az };
    }).sort((a, b) => a.along - b.along);
    const indices = new Uint32Array(tile.indices.length);
    for (const [i, { tuft }] of tufts.entries()) indices.set(tile.indices.subarray(tuft * 12, tuft * 12 + 12), i * 12);
    return indices;
}

/** How far above and below its center a tile's culling bounds reach: farmable slopes across the largest tile. */
const TILE_RELIEF = 12;

/** Width of one tuft card for a tuft spacing. */
export function cardWidth(spacing: number): number {
    return 1.55 * spacing;
}

/**
 * A tile of jittered tufts, centered on the origin: two crossed vertical cards each, in the 8-float vertex
 * layout (px py pz u nx ny nz v). y is the height above the ground at the tuft's root, for a
 * crop 1 m tall, and `root` leads from a
 * vertex to that root on the ground plane. v runs up the card and uv1.x carries the tuft's seed.
 */
export function tuftTile(level: number): {
    vertices: Float32Array;
    indices: Uint32Array;
    uv1: Float32Array;
    root: Float32Array;
} {
    const size = TILE_SIZES[level]!;
    const spacing = size / TILE_TUFTS;
    const width = cardWidth(spacing);
    const random = mulberry32(0x3ea7 + level);
    const count = TILE_TUFTS * TILE_TUFTS;
    // Two more vertices, in no triangle, give the culling bounds their height.
    const vertexCount = count * 8 + 2;
    const vertices = new Float32Array(vertexCount * 8);
    const uv1 = new Float32Array(vertexCount * 2);
    const root = new Float32Array(vertexCount * 2);
    const indices = new Uint32Array(count * 12);
    const sink = 0.05;
    let v = 0;
    let at = 0;
    for (let j = 0; j < TILE_TUFTS; j++)
        for (let i = 0; i < TILE_TUFTS; i++) {
            const x = (i + 0.5 + (random() - 0.5) * 0.8) * spacing - size / 2;
            const z = (j + 0.5 + (random() - 0.5) * 0.8) * spacing - size / 2;
            const angle = random() * Math.PI;
            const height = 0.85 + random() * 0.2;
            const seed = Math.floor(random() * 256);
            for (let card = 0; card < 2; card++) {
                const a = angle + (card * Math.PI) / 2;
                const dx = (Math.cos(a) * width) / 2;
                const dz = (Math.sin(a) * width) / 2;
                indices.set([v, v + 1, v + 2, v, v + 2, v + 3], at);
                at += 6;
                for (const [side, up] of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const) {
                    vertices.set(
                        [x + side * dx, up ? height : -sink, z + side * dz, (side + 1) / 2, 0, 1, 0, up],
                        v * 8,
                    );
                    uv1[v * 2] = seed;
                    root.set([-side * dx, -side * dz], v * 2);
                    v++;
                }
            }
        }
    vertices.set([0, TILE_RELIEF, 0, 0, 0, 1, 0, 0, 0, -TILE_RELIEF, 0, 0, 0, 1, 0, 0], v * 8);
    return { vertices, indices, uv1, root };
}

export interface Tile {
    level: number;
    /** center on the ground plane */
    x: number;
    z: number;
}

/** Squares along a side of a page that are told apart by whether crop stands on them: as wide as the finest tiles. */
const PARTS = PAGE / TILE_SIZES[0];
const EVERYWHERE = 0xffff;

const stood = new WeakMap<Page<Uint16Array>, { version: number; parts: number }>();

/** On which of the 4 × 4 squares of a page of the cover grid crop still stands, a bit for each. Kept until the page changes. */
export function standing(page: Page<Uint16Array>): number {
    const known = stood.get(page);
    if (known?.version === page.version) return known.parts;
    let parts = 0;
    for (let j = 0; j < PAGE && parts !== EVERYWHERE; j++)
        for (let i = 0; i < PAGE; i++) if ((page.data[j * PAGE + i]! & (CROP | CUT)) === CROP) parts |= 1 << (Math.floor(j / (PAGE / PARTS)) * PARTS + Math.floor(i / (PAGE / PARTS)));
    stood.set(page, { version: page.version, parts });
    return parts;
}

/** The bits of `standing` for `across` × `across` squares from square (i, j) on. */
function partsOf(i: number, j: number, across: number): number {
    let bits = 0;
    for (let b = j; b < j + across; b++) for (let a = i; a < i + across; a++) bits |= 1 << (b * PARTS + a);
    return bits;
}

/** The crop tiles to draw for a camera at `eye`: fine ones near it, coarser ones out to `reach` meters. */
export function cropTiles(world: World, eye: readonly [number, number, number], reach = world.resource(Picture).cropDistance): Tile[] {
    const map = shownMap(world);
    const cover = world.resource(Ground).cover;
    const tiles: Tile[] = [];
    if (!map || cover.pages.size === 0) return tiles;
    const distance = (x: number, z: number, side: number) =>
        Math.hypot(
            Math.max(0, Math.abs(eye[0] - x) - side / 2),
            Math.max(0, eye[1] - heightAt(map, x, z)),
            Math.max(0, Math.abs(eye[2] - z) - side / 2),
        );
    const page = TILE_SIZES[2];
    const index = (v: number) => Math.max(0, Math.min(cover.size - 1, cover.cell(v))) >> 6;
    /** Add a tile, or finer ones in its place, from square (i, j) of a page on; not where nothing of `parts` stands. */
    const add = (level: number, x: number, z: number, parts: number, i = 0, j = 0) => {
        const side = TILE_SIZES[level]!;
        const across = side / TILE_SIZES[0];
        if (!(parts & partsOf(i, j, across))) return;
        if (level > 0 && distance(x, z, side) < LEVEL_DISTANCE[level - 1]!) {
            for (const dx of [0, 1]) for (const dz of [0, 1]) add(level - 1, x + ((dx - 0.5) * side) / 2, z + ((dz - 0.5) * side) / 2, parts, i + (dx * across) / 2, j + (dz * across) / 2);
        } else tiles.push({ level, x, z });
    };
    for (let pz = index(eye[2] - reach); pz <= index(eye[2] + reach); pz++)
        for (let px = index(eye[0] - reach); px <= index(eye[0] + reach); px++) {
            const found = cover.pageAt(px, pz);
            if (!found) continue;
            const x = (px + 0.5) * page - cover.size / 2;
            const z = (pz + 0.5) * page - cover.size / 2;
            if (distance(x, z, page) < reach) add(2, x, z, standing(found));
        }
    return tiles;
}

export const Crops = {
    create: () => ({
        material: null as MaterialHandle | null,
        /** by rank, and by the side the camera is on */
        meshes: [] as MeshHandle[][],
        /** tile entities per level, reused as the camera moves */
        pool: TILE_SIZES.map(() => [] as number[]),
        /** how many of each pool are placed */
        used: TILE_SIZES.map(() => 0),
        /** where each tile's entity was last put, and with which mesh */
        placed: new Map<number, { x: number; y: number; z: number; mesh: MeshHandle }>(),
        /** what the tiles were last laid for */
        eye: [Infinity, 0, 0] as [number, number, number],
        coverVersion: -1,
        terrainVersion: -1,
        terrainSettled: -1,
        planned: false,
        reach: 0,
        /** draw none, to measure what they cost */
        hidden: false,
        shown: true,
    }),
};

/** Where tiles not in use wait, out of every view. */
const PARKED = -10_000;

function tileEntity(world: World, level: number): number {
    const crops = world.resource(Crops);
    const entity = world.create();
    world.add(entity, Transform, { translation: [0, PARKED, 0] });
    world.add(entity, MeshInstance, { mesh: crops.meshes[tileRank(level, 0)]![0]! });
    world.add(entity, MeshMaterial, crops.material!);
    // Stalks this far off cast shadows finer than the shadow map.
    if (level > 0) world.add(entity, NotShadowCaster);
    crops.pool[level]!.push(entity);
    return entity;
}

/** Lay the tiles again when the camera has moved or the crops have changed. */
function layTiles(world: World): void {
    const crops = world.resource(Crops);
    const terrain = world.resource(Terrain);
    const cover = world.resource(Ground).cover;
    const map = shownMap(world);
    if (!map) return;
    const at = world.storage(Transform).translation;
    const shape = world.storage(MeshInstance).mesh;
    const camera = world.resource(RtsCamera).camera;
    const reach = world.resource(Picture).cropDistance;
    const eye: [number, number, number] = [at.x.get(camera), at.y.get(camera), at.z.get(camera)];
    const moved = Math.hypot(eye[0] - crops.eye[0], eye[1] - crops.eye[1], eye[2] - crops.eye[2]);
    if (
        moved < 4 &&
        crops.shown === !crops.hidden &&
        crops.coverVersion === cover.version &&
        crops.terrainVersion === terrain.version &&
        crops.terrainSettled === terrain.settled &&
        crops.planned === (terrain.shown !== null) &&
        crops.reach === reach
    )
        return;
    if (crops.terrainVersion !== terrain.version)
        world.resource(GrainMaterial).update(crops.material!, { mapSize: map.settings.size });
    crops.eye = eye;
    crops.shown = !crops.hidden;
    crops.coverVersion = cover.version;
    crops.terrainVersion = terrain.version;
    crops.terrainSettled = terrain.settled;
    crops.planned = terrain.shown !== null;
    crops.reach = reach;

    const before = crops.used;
    crops.used = TILE_SIZES.map(() => 0);
    for (const { level, x, z } of crops.hidden ? [] : cropTiles(world, eye)) {
        const entity = crops.pool[level]![crops.used[level]!++] ?? tileEntity(world, level);
        const y = heightAt(map, x, z);
        const mesh = crops.meshes[tileRank(level, Math.hypot(x - eye[0], y - eye[1], z - eye[2]))]![tileSide(x - eye[0], z - eye[2])]!;
        const placed = crops.placed.get(entity);
        if (placed?.mesh !== mesh) shape.set(entity, mesh);
        if (!placed || placed.x !== x || placed.y !== y || placed.z !== z) at.set(entity, x, y, z);
        crops.placed.set(entity, { x, y, z, mesh });
    }
    for (let level = 0; level < TILE_SIZES.length; level++)
        for (let i = crops.used[level]!; i < before[level]!; i++) {
            crops.placed.delete(crops.pool[level]![i]!);
            at.set(crops.pool[level]![i]!, 0, PARKED, 0);
        }
}

export const CropsPlugin: Plugin = {
    name: "Crops",
    dependencies: [ConnectPlugin, GrainMaterialPlugin],
    initialize(world) {
        const crops = world.resource(Crops);
        // Added before the renderer warms up, with one tile each, so its masked, double-sided pipelines compile
        // with the rest rather than with a hitch when the first field is planted.
        crops.material = world.resource(GrainMaterial).add(
            { time: 0, wind: CROP_WIND, mapSize: 4096 },
            { alphaMode: AlphaMode.Mask(0.5), cullMode: "none" },
        );
        // In the order they are to be drawn.
        const tiles = TILE_SIZES.map((_, level) => tuftTile(level));
        for (const [rank, level] of RANKS.entries()) {
            const { root, ...mesh } = tiles[level]!;
            crops.meshes.push(
                Array.from({ length: SIDES }, (_, side) =>
                    world.resource(Meshes).add({
                        name: `crop ${TILE_SIZES[level]} m ${rank}.${side}`,
                        ...mesh,
                        indices: nearFirst(tiles[level]!, side),
                        attributes: { root: { element: d.vec2f, data: root } },
                    }),
                ),
            );
        }
        for (let level = 0; level < TILE_SIZES.length; level++) tileEntity(world, level);
    },
    systems: [
        { name: "Crops/Tiles", update: layTiles },
        {
            name: "Crops/Wind",
            update(world) {
                const material = world.resource(Crops).material;
                if (material) world.resource(GrainMaterial).update(material, { time: world.time.elapsed });
            },
        },
    ],
};
