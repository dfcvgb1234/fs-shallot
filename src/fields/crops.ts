import { Roads, RoadsPlugin } from "../roads";
import {
    type MeshHandle,
    MeshInstance,
    MeshMaterial,
    Meshes,
    type Plugin,
    Transform,
    type World,
} from "@dylanebert/shallot";
import { AlphaMode, type MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import { heightAt, type Heightmap, SEA_LEVEL, Terrain } from "../terrain";
import { mulberry32 } from "../terrain/noise";
import { type Field, Fields, FieldsPlugin } from ".";
import { bounds, pointInPolygon, polygonArea } from "./geometry";
import { FARMABLE_SLOPE } from "./stats";
import { WHEAT_WIND, WheatMaterial, WheatMaterialPlugin } from "./wheat-material";

/** Meters between tufts on a field small enough to plant at full density. */
export const TUFT_SPACING = 0.45;
/** Most tufts on one field; bigger fields space them further apart. */
export const MAX_TUFTS = 40_000;

export interface Tuft {
    x: number;
    y: number;
    z: number;
    /** radians around the vertical */
    angle: number;
    height: number;
    /** 0–255, varies stalks between tufts */
    seed: number;
}

/** Width of one tuft card for a tuft spacing. */
export function cardWidth(spacing: number): number {
    return 0.7 * (spacing / TUFT_SPACING);
}

/** How far a field's wheat reaches past its outline: half a card plus the wind's sway. */
export function cropReach(area: number): number {
    return cardWidth(tuftSpacing(area)) / 2 + WHEAT_WIND * 1.5;
}

/** Spacing that keeps a field of this area under MAX_TUFTS. */
export function tuftSpacing(area: number): number {
    return Math.max(TUFT_SPACING, Math.sqrt(area / MAX_TUFTS));
}

/**
 * Where wheat grows on a field: a jittered grid inside the outline, skipping water, beach, rock and slopes
 * too steep to farm. Deterministic for a field id and terrain.
 */
export function placeTufts(
    field: Pick<Field, "id" | "points">,
    map: Heightmap,
    area: number,
    /** ground points where nothing grows, such as roads */
    skip: (x: number, z: number) => boolean = () => false,
): Tuft[] {
    const spacing = tuftSpacing(area);
    const random = mulberry32((field.id * 0x9e3779b1) >>> 0);
    const [minX, minZ, maxX, maxZ] = bounds(field.points);
    const sandTop = SEA_LEVEL + map.settings.beachHeight;
    const rockLine = SEA_LEVEL + map.settings.rockLine;
    const maxRise = Math.tan((FARMABLE_SLOPE * Math.PI) / 180);
    const probe = 0.5;
    const half = map.settings.size / 2;
    const tufts: Tuft[] = [];
    for (let z = minZ + spacing / 2; z < maxZ; z += spacing) {
        for (let x = minX + spacing / 2; x < maxX; x += spacing) {
            const px = x + (random() - 0.5) * spacing * 0.8;
            const pz = z + (random() - 0.5) * spacing * 0.8;
            const angle = random() * Math.PI;
            const height = 0.85 + random() * 0.2;
            const seed = Math.floor(random() * 256);
            if (Math.abs(px) > half || Math.abs(pz) > half || !pointInPolygon(px, pz, field.points)) continue;
            if (skip(px, pz)) continue;
            const y = heightAt(map, px, pz);
            if (y < sandTop || y > rockLine) continue;
            const dx = heightAt(map, px + probe, pz) - heightAt(map, px - probe, pz);
            const dz = heightAt(map, px, pz + probe) - heightAt(map, px, pz - probe);
            if (Math.hypot(dx, dz) / (2 * probe) > maxRise) continue;
            tufts.push({ x: px, y, z: pz, angle, height, seed });
        }
    }
    return tufts;
}

/**
 * Two crossed vertical cards per tuft, in the 8-float vertex layout (px py pz u nx ny nz v). Normals point
 * up so the crop is lit like the ground under it; v runs up the card and uv1.x carries the tuft's seed.
 */
export function tuftMesh(
    tufts: readonly Tuft[],
    spacing: number,
): { vertices: Float32Array; indices: Uint32Array; uv1: Float32Array } {
    const vertices = new Float32Array(tufts.length * 8 * 8);
    const uv1 = new Float32Array(tufts.length * 8 * 2);
    const indices = new Uint32Array(tufts.length * 12);
    const width = cardWidth(spacing);
    let v = 0;
    let i = 0;
    let base = 0;
    for (const tuft of tufts) {
        for (let card = 0; card < 2; card++) {
            const a = tuft.angle + (card * Math.PI) / 2;
            const dx = (Math.cos(a) * width) / 2;
            const dz = (Math.sin(a) * width) / 2;
            const sink = 0.05;
            const corners: [number, number, number, number, number][] = [
                [-dx, -sink, -dz, 0, 0],
                [dx, -sink, dz, 1, 0],
                [dx, tuft.height, dz, 1, 1],
                [-dx, tuft.height, -dz, 0, 1],
            ];
            for (const [cx, cy, cz, u, t] of corners) {
                vertices.set([tuft.x + cx, tuft.y + cy, tuft.z + cz, u, 0, 1, 0, t], v);
                uv1[v / 4] = tuft.seed;
                v += 8;
            }
            indices.set([base, base + 1, base + 2, base, base + 2, base + 3], i);
            i += 6;
            base += 4;
        }
    }
    return { vertices, indices, uv1 };
}

interface Planted {
    entity: number;
    mesh: MeshHandle;
    tufts: number;
    /** what the mesh was built for */
    key: string;
}

/** One crop entity per planted field. */
export const Crops = {
    create: () => ({
        planted: new Map<number, Planted>(),
        material: null as MaterialHandle | null,
        fieldsVersion: -1,
        terrainVersion: -1,
        terrainSettled: -1,
        roadsVersion: -1,
        /** tufts across all planted fields */
        tufts: 0,
    }),
};

function fieldKey(field: Field, terrainVersion: string, roadsVersion: number): string {
    return `${terrainVersion}:${roadsVersion}:${field.crop}:${field.points.map((p) => p.join(",")).join(";")}`;
}

function sync(world: World): void {
    const crops = world.resource(Crops);
    const fields = world.resource(Fields);
    const terrain = world.resource(Terrain);
    const map = terrain.map;
    if (!map) return;
    const roads = world.resource(Roads).graph;
    if (
        crops.fieldsVersion === fields.version &&
        crops.terrainVersion === terrain.version &&
        crops.terrainSettled === terrain.settled &&
        crops.roadsVersion === roads.version
    )
        return;
    crops.fieldsVersion = fields.version;
    crops.roadsVersion = roads.version;
    if (crops.terrainVersion !== terrain.version && crops.material)
        world.resource(WheatMaterial).update(crops.material, { mapSize: map.settings.size });
    crops.terrainVersion = terrain.version;
    crops.terrainSettled = terrain.settled;
    // Wheat stands on the ground: it is placed again after the ground is edited.
    const ground = `${terrain.version}.${terrain.settled}`;

    const meshes = world.resource(Meshes);
    const wanted = new Map(fields.list.filter((f) => f.crop).map((f) => [f.id, f]));
    for (const [id, planted] of crops.planted) {
        const field = wanted.get(id);
        if (field && fieldKey(field, ground, roads.version) === planted.key) continue;
        world.destroy(planted.entity);
        meshes.remove(planted.mesh);
        crops.planted.delete(id);
    }
    for (const field of wanted.values()) {
        if (crops.planted.has(field.id)) continue;
        const area = polygonArea(field.points);
        // Nothing grows on a road (a little past its edge, so stalks don't lean over it).
        const tufts = placeTufts(field, map, area, (x, z) => roads.surfaceDistance(x, z) < 0.3);
        if (tufts.length === 0) continue;
        const mesh = meshes.add({ name: `wheat ${field.id}`, ...tuftMesh(tufts, tuftSpacing(area)) });
        const entity = world.create();
        world.add(entity, Transform);
        world.add(entity, MeshInstance, { mesh });
        world.add(entity, MeshMaterial, crops.material!);
        crops.planted.set(field.id, { entity, mesh, tufts: tufts.length, key: fieldKey(field, ground, roads.version) });
    }
    crops.tufts = 0;
    for (const planted of crops.planted.values()) crops.tufts += planted.tufts;
}

export const CropsPlugin: Plugin = {
    name: "Crops",
    dependencies: [FieldsPlugin, RoadsPlugin, WheatMaterialPlugin],
    initialize(world) {
        // Added before the renderer warms up, so its masked, double-sided pipelines compile with the rest.
        world.resource(Crops).material = world.resource(WheatMaterial).add(
            { time: 0, wind: WHEAT_WIND, mapSize: 256 },
            { alphaMode: AlphaMode.Mask(0.5), cullMode: "none" },
        );
        // One tuft far below the map, so the pipeline for wheat meshes (with their uv1 stream) is
        // prepared at startup rather than with a hitch when the first field is planted.
        const warm = world.create();
        world.add(warm, Transform, { translation: [0, -1000, 0] });
        world.add(warm, MeshInstance, {
            mesh: world.resource(Meshes).add({
                name: "wheat warm-up",
                ...tuftMesh([{ x: 0, y: 0, z: 0, angle: 0, height: 0.01, seed: 0 }], TUFT_SPACING),
            }),
        });
        world.add(warm, MeshMaterial, world.resource(Crops).material!);
    },
    systems: [
        { name: "Crops/Sync", update: sync },
        {
            name: "Crops/Wind",
            update(world) {
                const material = world.resource(Crops).material;
                if (material) world.resource(WheatMaterial).update(material, { time: world.time.elapsed });
            },
        },
    ],
};
