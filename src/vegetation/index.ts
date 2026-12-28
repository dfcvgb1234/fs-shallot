import type { Plugin, World } from "@dylanebert/shallot";
import { Areas, AreasPlugin } from "../areas";
import { Barriers, BarriersPlugin } from "../barriers";
import { mayChange } from "../countryside/land";
import { Fields, FieldsPlugin } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Intake, planned } from "../planning/intake";
import { Roads, RoadsPlugin } from "../roads";
import { Structures, StructuresPlugin } from "../structures";
import { type Heightmap, Terrain, TerrainPlugin } from "../terrain";
import { Obstacles } from "./obstacles";
import { cellsAcross, DEFAULT_VEGETATION, type ForestMask, forestMask, placePlants, PLANT_CELL, spotsWithin, type VegetationSettings } from "./placement";
import { coverPlanted, Planted, uprootPlanted } from "./planted";

export * from "./placement";
export * from "./planted";

export const Vegetation = {
    create: () => ({
        /** what the sliders edit, through `setVegetation` */
        settings: { ...DEFAULT_VEGETATION } as VegetationSettings,
        /** where forests grow, and what it was made for */
        mask: null as ForestMask | null,
        maskFor: "",
        /** what is built that keeps plants from growing, and what it was put together from */
        obstacles: null as Obstacles | null,
        obstaclesFor: "",
        /** the versions of what is built that `obstaclesFor` was put together from */
        builtFor: "",
        /** keys of the plants cleared by hand, in the order they were, and the map (seed and size) they were cleared on */
        cleared: new Set<number>(),
        clearedOn: "",
        /** bumped when all that was cleared may grow back */
        restored: 0,
    }),
};

/** Change how much grows. */
export function setVegetation(world: World, settings: Partial<VegetationSettings>): void {
    const state = world.resource(Vegetation);
    for (const [key, value] of Object.entries(settings) as [keyof VegetationSettings, number][])
        state.settings[key] = Math.max(0, Math.min(1, value));
}

/**
 * Remove every tree and bush within `radius` of a ground point, planted or grown. Nothing grows there again until
 * `restorePlants`, a new seed or another map size.
 */
export function clearPlants(world: World, at: readonly [number, number], radius: number): void {
    const map = world.resource(Terrain).map;
    if (!map) return;
    if (world.resource(Intake).take) {
        // Only what stands and isn't in the plan yet.
        const { cleared } = world.resource(Intake);
        const plants = new Map(plantsWithin(world, map, at, radius).filter(([key, at]) => !cleared.has(key) && mayChange(world, ...at)));
        if (plants.size > 0) planned(world, { kind: "clear", plants });
        return;
    }
    uprootPlanted(world, (p) => Math.hypot(p.x - at[0], p.z - at[1]) <= radius);
    clearSpots(world, map, spotsWithin(map.settings.seed, map.settings.size, at, radius));
}

/** Remove exactly these plants, by the keys a "clear" spec has them under. */
export function clearPlanned(world: World, plants: Iterable<string>): void {
    const { map } = world.resource(Terrain);
    if (!map) return;
    const wild: number[] = [];
    const planted = new Set<number>();
    for (const key of plants) {
        const [kind, id] = key.split(" ");
        if (kind === "wild") wild.push(Number(id));
        else planted.add(Number(id));
    }
    uprootPlanted(world, (p) => planted.has(p.id));
    clearSpots(world, map, wild);
}

function clearSpots(world: World, map: Heightmap, keys: readonly number[]): void {
    resetCleared(world, map);
    const { cleared } = world.resource(Vegetation);
    for (const key of keys) cleared.add(key);
}

/** Every tree and bush that stands within `radius` of a ground point, however few of them are drawn from here. */
function plantsWithin(world: World, map: Heightmap, [x, z]: readonly [number, number], radius: number): [string, Point2][] {
    const state = world.resource(Vegetation);
    const near = (p: { x: number; z: number }) => Math.hypot(p.x - x, p.z - z) <= radius;
    const cells = cellsAcross(map.settings.size);
    const cell = (v: number) => Math.max(0, Math.min(cells, Math.floor(v / PLANT_CELL + cells / 2)));
    const range = { i0: cell(x - radius), j0: cell(z - radius), i1: cell(x + radius) + 1, j1: cell(z + radius) + 1 };
    range.i1 = Math.min(cells, range.i1);
    range.j1 = Math.min(cells, range.j1);
    const blocked = state.obstacles?.within([x - radius, z - radius, x + radius, z + radius]);
    const wild = state.mask ? placePlants(map, state.settings, state.mask, range) : [];
    return [
        ...wild
            .filter((p) => near(p) && !state.cleared.has(p.key) && !blocked?.(p.x, p.z, p.kind))
            .map((p): [string, Point2] => [`wild ${p.key}`, [p.x, p.z]]),
        ...world.resource(Planted).list.filter((p) => near(p) && !p.covered).map((p): [string, Point2] => [`planted ${p.id}`, [p.x, p.z]]),
    ];
}

/** Let everything cleared by hand grow back; what was planted by hand and cleared is gone. */
export function restorePlants(world: World): void {
    const state = world.resource(Vegetation);
    if (state.cleared.size === 0) return;
    state.cleared.clear();
    state.restored++;
}

/** Forget what was cleared on another map. */
export function resetCleared(world: World, map: Heightmap): void {
    const state = world.resource(Vegetation);
    const on = [map.settings.seed, map.settings.size].join();
    if (on === state.clearedOn) return;
    state.clearedOn = on;
    state.cleared.clear();
    state.restored++;
}

/** Work out where forests grow, and what is built that keeps plants away, when either changed. */
export function survey(world: World, map: Heightmap): void {
    const state = world.resource(Vegetation);
    resetCleared(world, map);
    const { seed, size } = map.settings;
    const { trees } = state.settings;
    const maskFor = [seed, size, trees].join();
    if (maskFor !== state.maskFor) {
        state.maskFor = maskFor;
        state.mask = forestMask(seed, size, trees);
    }
    const structures = world.resource(Structures).list;
    const fields = world.resource(Fields).list;
    const graph = world.resource(Roads).graph;
    const [fieldsNow, structuresNow, areas, barriers] = [world.resource(Fields), world.resource(Structures), world.resource(Areas), world.resource(Barriers)];
    const builtFor = `${fieldsNow.version} ${fields.length} ${structuresNow.version} ${structures.length} ${graph.version} ${areas.version} ${areas.list.length} ${barriers.version} ${barriers.list.length}`;
    // Versions go up for many things that move nothing: whether anything did is only worked out then.
    const obstaclesFor = builtFor === state.builtFor ? state.obstaclesFor : [
        fields.map((f) => `${f.id}@${f.points[0]}`).join(";"),
        structures.map((s) => `${s.id}@${s.position}/${s.heading}`).join(";"),
        graph.version,
        world.resource(Areas).list.map((a) => a.id).join(),
        world.resource(Barriers).list.map((b) => b.id).join(),
    ].join("|");
    state.builtFor = builtFor;
    if (obstaclesFor !== state.obstaclesFor || !state.obstacles) {
        state.obstaclesFor = obstaclesFor;
        state.obstacles = new Obstacles(fields, graph, structures, world.resource(Areas).list, world.resource(Barriers).list);
    }
}

export const VegetationPlugin: Plugin = {
    name: "Vegetation",
    dependencies: [TerrainPlugin, FieldsPlugin, AreasPlugin, BarriersPlugin, RoadsPlugin, StructuresPlugin],
    systems: [
        {
            name: "Vegetation/Survey",
            update(world) {
                const { map } = world.resource(Terrain);
                if (!map) return;
                survey(world, map);
                coverPlanted(world, world.resource(Vegetation).obstaclesFor);
            },
        },
    ],
};
