import type { Plugin, World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import type { Vec3 } from "../picking";
import { planned } from "../planning/intake";
import { landProblem, ontoLand } from "../countryside/land";
import { confirmRemoval } from "../removal";
import { RtsCamera } from "../rts-camera";
import { Ground, type Heightmap, shownMap, Terrain, TerrainPlugin } from "../terrain";
import { TerrainMaterial } from "../terrain/material";
import { TerrainView } from "../terrain/view";
import type { Perlin } from "../terrain/noise";
import { soilNoise } from "../terrain/soil";
import type { TillageCategory, Treatment } from "../vehicles/categories";
import { type Calendar, ClockPlugin, today } from "../economy/clock";
import { type Crop, CROP_TYPES, CROPS, type Growth, lookAt, nextCut, seasonEnd, shareLeft, standingRipe } from "./crop-types";
import { coverField, regrowField, uncoverField } from "./cover";
import { bounds, type Point2, pointInPolygon, polygonArea } from "./geometry";
import {
    addOutlineCorner,
    drapedLine,
    drawDraft,
    outlineArea,
    outlineClick,
    outlineProblem,
    pickAt,
    post,
    postSize,
} from "./outline";
import type { Lane } from "./field-work";
import { goToStep, nextStep } from "./rotation";
import { type FieldStats, fieldStats } from "./stats";
import { weedCover } from "./weeds";

export * from "./crop-types";
export * from "./geometry";
export * from "./outline";
export * from "./stats";

/** The straw a harvest left on a field, in rows, or what a mower cut on grass (see `lyingOn`). */
export interface Straw {
    /** kg still lying there, and how many cells of the ground it lies on */
    kg: number;
    cells: number;
    /** the rows: the combines' or mowers' lanes, as far as the field goes */
    rows: Lane[];
}

export interface Field {
    id: number;
    name: string;
    /** the neighbour whose it is (see ../countryside/land), or 0 for the player */
    owner: number;
    /** corners on the ground plane, in order */
    points: Point2[];
    /** hex sRGB outline color */
    color: number;
    /** what grows on the field, or null for bare tilled soil */
    crop: Crop | null;
    /** how the crop grows, or null when there is none */
    growth: Growth | null;
    /** bumped each time the crop changes, so a new sowing discards the old harvest */
    sown: number;
    /** what became of the last crop, when it was lost */
    note: string;
    /** the last crop that was harvested or lost, and when the field was left bare; null while a crop stands */
    previous: Crop | null;
    bareSince: Calendar | null;
    /** a bare field's ground: still meadow, left by a harvest, ready to be sown, or leveled for it too (see ./tillage) */
    soil: "unbroken" | "stubble" | "worked" | "fine";
    /** what the stubble was worked with, until the next crop is sown */
    workedBy: Exclude<TillageCategory, "seedbed"> | null;
    /** what this crop, or on a bare field the next, was fertilized with (see ./treatment) */
    fertilized: Exclude<Treatment, "herbicide"> | null;
    /** what lies on the stubble to be baled, until it is, or worked into the soil */
    straw: Straw | null;
    /** id of the rotation it follows (see ./rotation), or 0 when it is worked by hand, and the step that comes next */
    rotation: number;
    step: number;
    /** when the next crop's sowing months are over, once it waits for them, and how long it is to wait in any case */
    sowBy: Calendar | null;
    notBefore: Calendar | null;
}

/** Smallest field that can be created, in m². */
export const MIN_FIELD_AREA = 50;
const COLORS = [0xf2c14e, 0x5fb3e0, 0xe0785f, 0x9be37a, 0xc792ea, 0x4ecdc4, 0xff9f68, 0xe8e86b];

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
        /** where each field was in the list when it was last looked up, by id */
        places: new Map<number, number>(),
        /** stats cache keyed by field id; cleared when the terrain or a field changes */
        stats: new Map<number, FieldStats>(),
        lastClick: { time: -1, x: 0, y: 0 },
        /** Terrain.version the id texture was last rasterized for */
        terrainVersion: -1,
        terrainSettled: -1,
        rasterDirty: true,
        /** fields as last written to the ground's cover grid, by id */
        covered: new Map<number, { points: Point2[]; sown: number; broken: boolean }>(),
        /** what the cards last showed of each crop's growth, by field id */
        stages: new Map<number, string>(),
        noise: null as Perlin | null,
        noiseSeed: -1,
        /** selectedField value last sent to the shader */
        shaderSelected: -1,
    }),
};

/** A field by its id. Every step of the work on it asks, so this looks where it was before first. */
export function fieldById(world: World, id: number): Field | undefined {
    const { list, places } = world.resource(Fields);
    const at = places.get(id);
    if (at !== undefined && list[at]?.id === id) return list[at];
    const place = list.findIndex((f) => f.id === id);
    if (place >= 0) places.set(id, place);
    return list[place];
}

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

/** Add a corner while drawing. Refuses one that would make the outline cross itself, or off the player's land. */
export function addCorner(world: World, x: number, z: number): boolean {
    const state = world.resource(Fields);
    if (state.mode !== "drawing") return false;
    const problem = landProblem(world, [...state.draft.slice(-1), [x, z]]);
    const added = !problem && addOutlineCorner(state, x, z);
    if (problem) state.message = problem;
    changed(state);
    return added;
}

export function undoCorner(world: World): void {
    const state = world.resource(Fields);
    if (state.mode !== "drawing" || state.draft.length === 0) return;
    state.draft.pop();
    state.message = "";
    changed(state);
}

/** Make a field of an outline: the player's, or that of a neighbour with an id of its own. It can be sown, unless its `soil` is still unbroken. */
export function createField(world: World, points: readonly Point2[], { id = 0, owner = 0, soil = "worked" }: Partial<Pick<Field, "id" | "owner" | "soil">> = {}): Field {
    const state = world.resource(Fields);
    id ||= state.nextId++;
    const field: Field = {
        id,
        name: `Field ${id}`,
        owner,
        points: points.map((p) => [p[0], p[1]] as Point2),
        color: COLORS[(id - 1) % COLORS.length]!,
        crop: null,
        growth: null,
        sown: 0,
        note: "",
        previous: null,
        bareSince: today(world),
        soil,
        workedBy: null,
        fertilized: null,
        straw: null,
        rotation: 0,
        step: 0,
        sowBy: null,
        notBefore: null,
    };
    state.list.push(field);
    changed(state, true);
    return field;
}

/**
 * Close the outline into a field. Returns the new field, or null with `message` saying why not; also null when
 * it went into the plan.
 */
export function finishField(world: World): Field | null {
    const state = world.resource(Fields);
    if (state.mode !== "drawing") return null;
    const points = state.draft;
    state.message = outlineProblem(points, "A field", MIN_FIELD_AREA) || landProblem(world, points, true);
    if (!state.message) {
        state.mode = "idle";
        state.draft = [];
        const field = planned(world, { kind: "field", points }) ? null : createField(world, points);
        if (field) state.selected = field.id;
        changed(state);
        return field;
    }
    changed(state);
    return null;
}

/** The fields the player farms. */
export const ownFields = (world: World): Field[] => world.resource(Fields).list.filter((f) => f.owner === 0);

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

/** Give a field a crop that grows from now on as `growth` says, replacing what is on it. */
export function plant(world: World, id: number, crop: Crop | null, growth: Growth | null): void {
    const state = world.resource(Fields);
    const field = state.list.find((f) => f.id === id);
    if (!field) return;
    // The fertilizer went to the crop that stood there; on bare ground it waits for the next.
    if (field.crop && field.bareSince === null) field.fertilized = null;
    Object.assign(field, { crop, growth, note: "", soil: "worked", workedBy: null, straw: null });
    if (crop) {
        // Its rotation goes on to what comes after this.
        if (nextStep(world, field) === crop) goToStep(world, field, field.step + 1);
        field.bareSince = null;
    } else field.bareSince ??= today(world);
    field.sown++;
    state.rasterDirty = true;
    changed(state);
}

/** Have a crop stand ripe all over a field at once, or clear it with null. Sowing is in ./sowing. */
export function setCrop(world: World, id: number, crop: Crop | null): void {
    const state = world.resource(Fields);
    const field = state.list.find((f) => f.id === id);
    if (!field || field.crop === crop) return;
    plant(world, id, crop, crop && standingRipe(crop, today(world)));
}

/** Have what grows on a field be ripe now, and stay so. */
export function ripenCrop(world: World, id: number): void {
    const state = world.resource(Fields);
    const growth = state.list.find((f) => f.id === id)?.growth;
    if (!growth) return;
    Object.assign(growth, { ripe: Math.min(growth.ripe, today(world)), spoils: Infinity });
    if (growth.sward) growth.sward.since = -Infinity;
    changed(state);
}

/** Note that a field's crop has been cut: only its stubble is left from now on. */
export function harvested(world: World, field: Field): void {
    field.previous = field.crop;
    field.bareSince = today(world);
    field.soil = "stubble";
    field.fertilized = null;
    changed(world.resource(Fields));
}

/** Leave a bare field as a soil tool that has been all over it does. */
export function workSoil(world: World, field: Field, category: TillageCategory): void {
    const { note, workedBy } = field;
    plant(world, field.id, null, null);
    Object.assign(field, category === "seedbed" ? { note, soil: "fine", workedBy } : { note, workedBy: category });
}

/** Bring what the crops look like up to the date, and clear those left standing too long. */
export function growCrops(world: World): void {
    const state = world.resource(Fields);
    const now = today(world);
    const { looks } = world.resource(Ground);
    for (const field of state.list) {
        const { crop, growth, id } = field;
        if (!crop || !growth) continue;
        if (shareLeft(growth, now) <= 0) {
            setCrop(world, id, null);
            field.previous = crop;
            field.note = `The ${CROP_TYPES[crop].grain} was left standing too long and is lost`;
            continue;
        }
        // Grass nobody cut in time lies down over winter, and what the weather did to it is over too.
        if (growth.sward && growth.kept === null && growth.sward.since !== -Infinity && now >= seasonEnd(growth.ripe)) Object.assign(growth, { ripe: nextCut(now), weather: undefined });
        const { height, ripeness, spoiled } = lookAt(growth, now);
        looks.set(id, [CROPS.indexOf(crop), height, ripeness, spoiled], weedCover(growth, now));
        const stage = `${id}:${Math.floor(now * 6)}`;
        if (stage === state.stages.get(id)) continue;
        state.stages.set(id, stage);
        if (field.owner === 0 || id === state.selected) state.version++;
    }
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

/**
 * Handle one left click at a canvas position: while drawing, place a corner or close the outline; else
 * select the field under it. The interaction plugin sends clicks here while the field tool is active.
 */
export function click(world: World, x: number, y: number): void {
    const state = world.resource(Fields);
    if (state.mode === "drawing") {
        const act = outlineClick(world, state, x, y);
        if (act === "close") finishField(world);
        else if (act) addCorner(world, ...ontoLand(world, ...act));
        return;
    }
    const hit = pickAt(world, x, y);
    selectField(world, hit ? (fieldAt(world, hit[0], hit[2])?.id ?? 0) : 0);
}

/** Bring the ground's cover grid up to date with the fields, touching only those that changed. */
export function syncCover(world: World, map: Heightmap): void {
    const state = world.resource(Fields);
    const cover = world.resource(Ground).cover;
    const current = new Map(state.list.map((f) => [f.id, f.points]));
    // Gone, or another field of the same number somewhere else.
    const gone = [...state.covered].filter(([id, was]) => current.get(id) !== was.points);
    for (const [id, was] of gone) {
        uncoverField(cover, id, was.points);
        state.covered.delete(id);
    }
    for (const [, was] of gone) {
        // Fields it lay over get their ground back, the latest first, as they were drawn.
        const [x0, z0, x1, z1] = bounds(was.points);
        for (const field of [...state.list].reverse()) {
            if (!state.covered.get(field.id)?.broken) continue;
            const [a0, b0, a1, b1] = bounds(field.points);
            if (a0 < x1 && a1 > x0 && b0 < z1 && b1 > z0) coverField(cover, field, map, "free");
        }
    }
    for (const field of state.list) {
        const was = state.covered.get(field.id);
        if (was?.sown === field.sown) continue;
        // New ground stays meadow but for what the plough has turned so far.
        const broken = field.soil !== "unbroken";
        // A drill sows its field itself, row by row.
        if (broken && (!was?.broken || !field.growth?.drilled)) coverField(cover, field, map, was?.broken ? "own" : "all");
        state.covered.set(field.id, { points: field.points, sown: field.sown, broken });
    }
    state.rasterDirty = false;
}

export const FieldsPlugin: Plugin = {
    name: "Fields",
    dependencies: [ClockPlugin, TerrainPlugin, LinesPlugin],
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
                    if (keys.pressed.has("Delete") && !state.list.find((f) => f.id === state.selected)?.owner) {
                        if (confirmRemoval(world, `field ${state.selected}`)) deleteField(world, state.selected);
                    }
                    if (keys.pressed.has("Escape")) selectField(world, 0);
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
                    // Another map: what was sown is gone.
                    for (const field of state.list) {
                        if (field.growth?.drilled) setCrop(world, field.id, null);
                        // The rest stands again, cut or not.
                        else if (field.crop) Object.assign(field, { bareSince: null, soil: "worked", workedBy: null, straw: null });
                    }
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
                            if (field.crop && field.bareSince === null && state.covered.has(field.id)) regrowField(cover, field, map, terrain.reshaped);
                        terrain.reshaped = null;
                    }
                    state.stats.clear();
                    state.version++;
                }
                if (state.rasterDirty) syncCover(world, map);
                const { material } = world.resource(TerrainView);
                if (material && state.shaderSelected !== state.selected) {
                    world.resource(TerrainMaterial).update(material, { selectedField: state.selected });
                    state.shaderSelected = state.selected;
                }
            },
        },
        { name: "Fields/Grow", update: growCrops },
        {
            name: "Fields/Draw",
            update(world) {
                const state = world.resource(Fields);
                const map = shownMap(world);
                if (!map) return;
                const postHeight = postSize(world);
                // From high up, thick outlines would hide small fields.
                const idleWidth = world.resource(RtsCamera).shownDistance > 1200 ? 1 : 2;
                for (const field of state.list) {
                    const active = field.id === state.selected || field.id === state.hovered;
                    // A neighbour's shows by its crop alone.
                    if (field.owner && !active) continue;
                    const width = field.id === state.selected ? 4 : active ? 3 : idleWidth;
                    const color = active ? field.color : 0xf0e6d6;
                    for (let i = 0; i < field.points.length; i++)
                        drapedLine(world, map, field.points[i]!, field.points[(i + 1) % field.points.length]!, color, width);
                    if (active) for (const p of field.points) post(world, map, p, field.color, postHeight, 2);
                }
                if (state.mode === "drawing") drawDraft(world, map, state.draft, state.cursor);
            },
        },
    ],
};

/** Area of the draft outline closed through the cursor, for the live readout. */
export function draftArea(world: World): number {
    const state = world.resource(Fields);
    return outlineArea(state.draft, state.cursor);
}
