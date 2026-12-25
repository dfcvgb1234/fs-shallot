import { type Plugin, Transform, type World } from "@dylanebert/shallot";
import { drawLine, LinesPlugin } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import { pickTerrain, projectToScreen, screenRay, type Vec3 } from "../picking";
import { RtsCamera } from "../rts-camera";
import { Ground, heightAt, type Heightmap, RESOLUTION, Terrain, TerrainPlugin } from "../terrain";
import { TerrainMaterial } from "../terrain/material";
import type { Perlin } from "../terrain/noise";
import { soilNoise } from "../terrain/soil";
import { coverField, regrowField, uncoverField } from "./cover";
import { bounds, type Point2, pointInPolygon, polygonArea, selfIntersects } from "./geometry";
import { type FieldStats, fieldStats } from "./stats";

export * from "./geometry";
export * from "./stats";

export interface Field {
    id: number;
    name: string;
    /** corners on the ground plane, in order */
    points: Point2[];
    /** hex sRGB outline color */
    color: number;
    /** what grows on the field, or null for bare tilled soil */
    crop: Crop | null;
    /** bumped each time the crop changes, so a new sowing discards the old harvest */
    sown: number;
}

export type Crop = "wheat";

/** Smallest field that can be created, in m². */
export const MIN_FIELD_AREA = 50;
const COLORS = [0xf2c14e, 0x5fb3e0, 0xe0785f, 0x9be37a, 0xc792ea, 0x4ecdc4, 0xff9f68, 0xe8e86b];
/** Pixels: a click this close to the first corner closes the outline. */
const CLOSE_RADIUS = 14;
/** Seconds: two clicks this close together count as a double-click. */
const DOUBLE_CLICK = 0.35;

export const Fields = {
    create: () => ({
        list: [] as Field[],
        nextId: 1,
        /** id of the selected field, or 0 */
        selected: 0,
        /** id of the field under the cursor, or 0 */
        hovered: 0,
        mode: "idle" as "idle" | "drawing",
        /** corners placed so far while drawing */
        draft: [] as Point2[],
        /** terrain point under the cursor, or null */
        cursor: null as Vec3 | null,
        /** why the last attempt to close a field was refused; cleared on the next change */
        message: "",
        /** bumped on any change the UI should show */
        version: 0,
        /** stats cache keyed by field id; cleared when the terrain or a field changes */
        stats: new Map<number, FieldStats>(),
        lastClick: { time: -1, x: 0, y: 0 },
        /** Terrain.version the id texture was last rasterized for */
        terrainVersion: -1,
        terrainSettled: -1,
        rasterDirty: true,
        /** fields as last written to the ground's cover grid, by id */
        covered: new Map<number, { points: Point2[]; sown: number }>(),
        noise: null as Perlin | null,
        noiseSeed: -1,
        /** selectedField value last sent to the shader */
        shaderSelected: -1,
    }),
};

type FieldsState = ReturnType<typeof Fields.create>;

function changed(state: FieldsState, raster = false): void {
    state.version++;
    if (raster) {
        state.rasterDirty = true;
        state.stats.clear();
    }
}

export function startDrawing(world: World): void {
    const state = world.resource(Fields);
    state.mode = "drawing";
    state.draft = [];
    state.selected = 0;
    state.message = "";
    changed(state);
}

export function cancelDrawing(world: World): void {
    const state = world.resource(Fields);
    state.mode = "idle";
    state.draft = [];
    state.message = "";
    changed(state);
}

/** Add a corner while drawing. Refuses one that would make the outline cross itself. */
export function addCorner(world: World, x: number, z: number): boolean {
    const state = world.resource(Fields);
    if (state.mode !== "drawing") return false;
    const next = [...state.draft, [x, z] as Point2];
    if (selfIntersects(next, true)) {
        state.message = "That corner would make the outline cross itself";
        changed(state);
        return false;
    }
    state.draft = next;
    state.message = "";
    changed(state);
    return true;
}

export function undoCorner(world: World): void {
    const state = world.resource(Fields);
    if (state.mode !== "drawing" || state.draft.length === 0) return;
    state.draft.pop();
    state.message = "";
    changed(state);
}

/** Close the outline into a field. Returns the new field, or null with `message` saying why not. */
export function finishField(world: World): Field | null {
    const state = world.resource(Fields);
    if (state.mode !== "drawing") return null;
    const points = state.draft;
    if (points.length < 3) state.message = "A field needs at least 3 corners";
    else if (selfIntersects(points)) state.message = "The outline crosses itself; move or remove a corner";
    else if (polygonArea(points) < MIN_FIELD_AREA)
        state.message = `Too small: a field needs at least ${MIN_FIELD_AREA} m²`;
    else {
        const id = state.nextId++;
        const field: Field = {
            id,
            name: `Field ${id}`,
            points: points.map((p) => [p[0], p[1]] as Point2),
            color: COLORS[(id - 1) % COLORS.length]!,
            crop: null,
            sown: 0,
        };
        state.list.push(field);
        state.mode = "idle";
        state.draft = [];
        state.message = "";
        state.selected = id;
        changed(state, true);
        return field;
    }
    changed(state);
    return null;
}

export function selectField(world: World, id: number): void {
    const state = world.resource(Fields);
    state.selected = state.list.some((f) => f.id === id) ? id : 0;
    changed(state);
}

export function renameField(world: World, id: number, name: string): void {
    const state = world.resource(Fields);
    const field = state.list.find((f) => f.id === id);
    if (!field) return;
    field.name = name.trim() || `Field ${id}`;
    changed(state);
}

/** Plant a crop on a field, or clear it with null. */
export function setCrop(world: World, id: number, crop: Crop | null): void {
    const state = world.resource(Fields);
    const field = state.list.find((f) => f.id === id);
    if (!field || field.crop === crop) return;
    field.crop = crop;
    field.sown++;
    state.rasterDirty = true;
    changed(state);
}

export function deleteField(world: World, id: number): void {
    const state = world.resource(Fields);
    state.list = state.list.filter((f) => f.id !== id);
    if (state.selected === id) state.selected = 0;
    changed(state, true);
}

/** The field containing ground point (x, z); the smallest wins where fields overlap. */
export function fieldAt(world: World, x: number, z: number): Field | null {
    let best: Field | null = null;
    let bestArea = Infinity;
    for (const field of world.resource(Fields).list) {
        if (!pointInPolygon(x, z, field.points)) continue;
        const area = polygonArea(field.points);
        if (area < bestArea) {
            best = field;
            bestArea = area;
        }
    }
    return best;
}

/** Statistics for a field on the current terrain, cached until the terrain or the field changes. */
export function statsFor(world: World, id: number): FieldStats | null {
    const state = world.resource(Fields);
    const map = world.resource(Terrain).map;
    const field = state.list.find((f) => f.id === id);
    if (!map || !field) return null;
    let stats = state.stats.get(id);
    if (!stats) {
        if (!state.noise || state.noiseSeed !== map.settings.seed) {
            state.noise = soilNoise(map.settings.seed);
            state.noiseSeed = map.settings.seed;
        }
        stats = fieldStats(field.points, map, state.noise);
        state.stats.set(id, stats);
    }
    return stats;
}

/** The terrain point under a canvas position (CSS pixels), or null. */
export function pickAt(world: World, x: number, y: number): Vec3 | null {
    const map = world.resource(Terrain).map;
    const camera = world.resource(RtsCamera).camera;
    if (!map || !camera) return null;
    const ray = screenRay(world, camera, x, y);
    return ray ? pickTerrain(map, ray.origin, ray.direction) : null;
}

/**
 * Handle one left click at a canvas position: while drawing, place a corner or close the outline; else
 * select the field under it. The interaction plugin sends clicks here while the field tool is active.
 */
export function click(world: World, x: number, y: number): void {
    const state = world.resource(Fields);
    const now = world.time.realElapsed;
    const last = state.lastClick;
    const isDouble = now - last.time < DOUBLE_CLICK && Math.hypot(x - last.x, y - last.y) < 6;
    state.lastClick = { time: now, x, y };

    if (state.mode === "drawing") {
        if (isDouble && state.draft.length >= 3) {
            // The first click of the pair already added a corner on this spot.
            state.draft.pop();
            finishField(world);
            return;
        }
        if (state.draft.length >= 3 && nearFirstCorner(world, x, y)) {
            finishField(world);
            return;
        }
        const hit = pickAt(world, x, y);
        if (hit) addCorner(world, hit[0], hit[2]);
        return;
    }
    const hit = pickAt(world, x, y);
    selectField(world, hit ? (fieldAt(world, hit[0], hit[2])?.id ?? 0) : 0);
}

/** Whether a canvas position is within CLOSE_RADIUS pixels of the first draft corner on screen. */
function nearFirstCorner(world: World, x: number, y: number): boolean {
    const state = world.resource(Fields);
    const map = world.resource(Terrain).map;
    const first = state.draft[0];
    if (!first || !map) return false;
    const corner: Vec3 = [first[0], Math.max(heightAt(map, first[0], first[1]), 0), first[1]];
    const screen = projectToScreen(world, world.resource(RtsCamera).camera, corner);
    return screen !== null && Math.hypot(screen[0] - x, screen[1] - y) <= CLOSE_RADIUS;
}

/** Bring the ground's cover grid up to date with the fields, touching only those that changed. */
export function syncCover(world: World, map: Heightmap): void {
    const state = world.resource(Fields);
    const cover = world.resource(Ground).cover;
    const current = new Set(state.list.map((f) => f.id));
    for (const [id, was] of state.covered) {
        if (current.has(id)) continue;
        uncoverField(cover, id, was.points);
        state.covered.delete(id);
        // Fields it lay over get their ground back, the latest first, as they were drawn.
        const [x0, z0, x1, z1] = bounds(was.points);
        for (const field of [...state.list].reverse()) {
            const [a0, b0, a1, b1] = bounds(field.points);
            if (a0 < x1 && a1 > x0 && b0 < z1 && b1 > z0) coverField(cover, field, map, "free");
        }
    }
    for (const field of state.list) {
        const was = state.covered.get(field.id);
        if (was?.sown === field.sown) continue;
        coverField(cover, field, map, was ? "own" : "all");
        state.covered.set(field.id, { points: field.points, sown: field.sown });
    }
    state.rasterDirty = false;
}

/** Height of a marker post at a point, so it stays visible as the camera zooms out. */
export function postSize(world: World): number {
    return Math.max(1.2, world.resource(RtsCamera).shownDistance / 60);
}

/**
 * A line draped over the terrain, lifted slightly off it. Sampled about twice per heightmap cell close up, and
 * more coarsely further off, so that the outlines of hundreds of fields stay cheap.
 */
export function drapedLine(world: World, map: Heightmap, a: Point2, b: Point2, color: number, width: number): void {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const camera = world.resource(RtsCamera);
    const eye = world.storage(Transform).translation;
    const away = Math.hypot(
        eye.x.get(camera.camera) - (a[0] + b[0]) / 2,
        eye.y.get(camera.camera),
        eye.z.get(camera.camera) - (a[1] + b[1]) / 2,
    );
    const nearest = Math.max(0, away - length / 2);
    const step = Math.max(1, map.settings.size / (RESOLUTION - 1) / 2, nearest / 150);
    const steps = Math.max(1, Math.ceil(length / step));
    const lift = 0.15 + nearest * 0.0008;
    let px = a[0];
    let pz = a[1];
    let py = Math.max(heightAt(map, px, pz), 0) + lift;
    for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const x = a[0] + (b[0] - a[0]) * t;
        const z = a[1] + (b[1] - a[1]) * t;
        const y = Math.max(heightAt(map, x, z), 0) + lift;
        drawLine(world, [px, py, pz], [x, y, z], color, { width, depthBias: -0.02 });
        px = x;
        py = y;
        pz = z;
    }
}

export function post(world: World, map: Heightmap, p: Point2, color: number, height: number, width: number): void {
    const y = Math.max(heightAt(map, p[0], p[1]), 0);
    drawLine(world, [p[0], y, p[1]], [p[0], y + height, p[1]], color, { width, depthBias: -0.02 });
}

export const FieldsPlugin: Plugin = {
    name: "Fields",
    dependencies: [TerrainPlugin, LinesPlugin],
    systems: [
        {
            name: "Fields/Input",
            update(world) {
                const state = world.resource(Fields);
                const { keys, pointer } = world.resource(Devices);

                // F and clicks come through the build menu's input (src/interaction.ts).
                if (state.mode === "drawing") {
                    if (keys.pressed.has("Escape")) cancelDrawing(world);
                    if (keys.pressed.has("Backspace")) undoCorner(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishField(world);
                } else if (state.selected && (keys.pressed.has("Delete") || keys.pressed.has("Escape"))) {
                    if (keys.pressed.has("Delete")) deleteField(world, state.selected);
                    else selectField(world, 0);
                }

                // What is under the cursor, for the preview line and hover outline.
                state.cursor = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
                const hovered =
                    state.mode === "idle" && state.cursor
                        ? (fieldAt(world, state.cursor[0], state.cursor[2])?.id ?? 0)
                        : 0;
                if (hovered !== state.hovered) state.hovered = hovered;
            },
        },
        {
            name: "Fields/Sync",
            update(world) {
                const state = world.resource(Fields);
                const terrain = world.resource(Terrain);
                const map = terrain.map;
                if (!map) return;
                if (state.terrainVersion !== terrain.version) {
                    state.terrainVersion = terrain.version;
                    world.resource(Ground).cover.reset(map.settings.size);
                    state.covered.clear();
                    state.rasterDirty = true;
                    state.stats.clear();
                    state.version++;
                }
                if (state.terrainSettled !== terrain.settled) {
                    // Edited ground: the statistics change and crops grow where they now can; the outlines don't move.
                    state.terrainSettled = terrain.settled;
                    if (terrain.reshaped) {
                        const { cover } = world.resource(Ground);
                        for (const field of state.list)
                            if (field.crop && state.covered.has(field.id)) regrowField(cover, field, map, terrain.reshaped);
                        terrain.reshaped = null;
                    }
                    state.stats.clear();
                    state.version++;
                }
                if (state.rasterDirty) syncCover(world, map);
                const material = terrain.material;
                if (material && state.shaderSelected !== state.selected) {
                    world.resource(TerrainMaterial).update(material, { selectedField: state.selected });
                    state.shaderSelected = state.selected;
                }
            },
        },
        {
            name: "Fields/Draw",
            update(world) {
                const state = world.resource(Fields);
                const map = world.resource(Terrain).map;
                if (!map) return;
                const postHeight = postSize(world);
                // From high up, thick outlines would hide small fields.
                const idleWidth = world.resource(RtsCamera).shownDistance > 1200 ? 1 : 2;
                for (const field of state.list) {
                    const active = field.id === state.selected || field.id === state.hovered;
                    const width = field.id === state.selected ? 4 : active ? 3 : idleWidth;
                    const color = active ? field.color : 0xf0e6d6;
                    for (let i = 0; i < field.points.length; i++)
                        drapedLine(world, map, field.points[i]!, field.points[(i + 1) % field.points.length]!, color, width);
                    if (active) for (const p of field.points) post(world, map, p, field.color, postHeight, 2);
                }
                if (state.mode === "drawing") {
                    const draft = state.draft;
                    for (let i = 0; i + 1 < draft.length; i++)
                        drapedLine(world, map, draft[i]!, draft[i + 1]!, 0xffffff, 3);
                    for (const [i, p] of draft.entries()) post(world, map, p, i === 0 ? 0x9be37a : 0xffffff, postHeight, 3);
                    const cursor = state.cursor;
                    const last = draft[draft.length - 1];
                    if (cursor) {
                        post(world, map, [cursor[0], cursor[2]], 0xf2c14e, postHeight * 0.6, 2);
                        if (last) drapedLine(world, map, last, [cursor[0], cursor[2]], 0xf2c14e, 2);
                        if (draft.length >= 2) drapedLine(world, map, [cursor[0], cursor[2]], draft[0]!, 0x8a8170, 1);
                    }
                }
            },
        },
    ],
};

/** Area of the draft outline closed through the cursor, for the live readout. */
export function draftArea(world: World): number {
    const state = world.resource(Fields);
    const points = state.cursor ? [...state.draft, [state.cursor[0], state.cursor[2]] as Point2] : state.draft;
    return points.length >= 3 ? polygonArea(points) : 0;
}
