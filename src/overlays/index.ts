import type { Plugin, World } from "@dylanebert/shallot";
import { plotAt, type Plot } from "../countryside/land";
import { sampledPlots } from "../countryside/samples";
import { type Crop, CROP_TYPES, CROPS, soilYield } from "../fields/crop-types";
import { cellsInside } from "../fields/geometry";
import { type Heightmap, RESOLUTION, SEA_LEVEL, Terrain } from "../terrain";
import { Ground } from "../terrain/ground";
import { TerrainMaterial } from "../terrain/material";
import { TerrainView } from "../terrain/view";
import { fertility, slopeAt, SOIL_TYPES, type SoilType, soilAt, soilNoise, suitabilityOf, textureClass } from "../terrain/soil";

/** What can be laid over the land: its soil types, or how well a crop would do. */
export type OverlayKind = "soil" | Crop;

/**
 * Sandy soils are yellow to brown, loam green, silty ones blue, clays pink to violet. The seven types that farmland
 * mostly has can be told apart in pairs with any color vision (at least 13 ΔE under protanopia and deuteranopia).
 */
export const SOIL_COLORS: Record<SoilType, number> = {
    Sand: 0xf3e2a0,
    "Loamy sand": 0xd8ae30,
    "Sandy loam": 0x813c13,
    "Sandy clay loam": 0xc7603a,
    "Sandy clay": 0x4d1f12,
    Loam: 0x2a9041,
    "Silt loam": 0x29b4fd,
    Silt: 0xa9dcf5,
    "Silty clay loam": 0x0754a0,
    "Clay loam": 0xfd689f,
    "Silty clay": 0x1d2f6b,
    Clay: 0x9c55fb,
};

/** From where a crop does worst to where it does best: one hue, ever lighter. */
export const CROP_RAMP = [0x4a2505, 0x7a470a, 0xab7310, 0xdba61f] as const;
/** The share of its best yield that a crop gives on the worst ground. */
export const LEAST_YIELD = soilYield(0, 0);

/** The ramp's color for a share of a crop's best yield. */
export function cropColor(share: number): number {
    const at = Math.max(0, Math.min(1, (share - LEAST_YIELD) / (1 - LEAST_YIELD))) * (CROP_RAMP.length - 1);
    const i = Math.min(CROP_RAMP.length - 2, Math.floor(at));
    const mix = (shift: number) => {
        const [a, b] = [(CROP_RAMP[i]! >> shift) & 255, (CROP_RAMP[i + 1]! >> shift) & 255];
        return Math.round(a + (b - a) * (at - i)) << shift;
    };
    return mix(16) | mix(8) | mix(0);
}

/** What a sample told about a piece of land, at each heightmap sample of it that is dry. */
interface Survey {
    cells: number[];
    /** place in SOIL_TYPES */
    types: Uint8Array;
    /** share of its best yield each crop gives there */
    yields: Record<Crop, Float32Array>;
}

export const Overlay = {
    create: () => ({
        shown: null as OverlayKind | null,
        /** surveys by piece of land, and the ground they are of */
        surveys: new Map<Plot, Survey>(),
        ground: "",
        /** what was last drawn */
        drawn: "",
    }),
};

/** Survey a piece of land. Yields go by the same reckoning as a field's harvest (see `groundYield`), but place by place. */
export function survey(plot: Pick<Plot, "points">, map: Heightmap): Survey {
    const noise = soilNoise(map.settings.seed);
    const cells = cellsInside(plot.points, map).filter((k) => map.heights[k]! > SEA_LEVEL);
    const types = new Uint8Array(cells.length);
    const yields = Object.fromEntries(CROPS.map((crop) => [crop, new Float32Array(cells.length)])) as Survey["yields"];
    cells.forEach((k, i) => {
        const soil = soilAt(map, noise, k);
        types[i] = SOIL_TYPES.indexOf(textureClass(soil));
        const slope = (Math.atan(slopeAt(map, k)) * 180) / Math.PI;
        const rich = fertility(soil);
        for (const crop of CROPS) yields[crop][i] = soilYield(suitabilityOf(CROP_TYPES[crop].soil, soil, slope), rich);
    });
    return { cells, types, yields };
}

/** The survey of a sampled piece of land on the ground as it is, made when first asked for. */
function surveyOf(world: World, plot: Plot): Survey | null {
    const { map, version, settled } = world.resource(Terrain);
    if (!map) return null;
    const state = world.resource(Overlay);
    const ground = `${version}.${settled}`;
    if (state.ground !== ground) {
        state.ground = ground;
        state.surveys.clear();
    }
    let found = state.surveys.get(plot);
    if (!found) state.surveys.set(plot, (found = survey(plot, map)));
    return found;
}

/** The soil types there are on the player's sampled land, from sandy to clay. */
export function soilTypesFound(world: World): SoilType[] {
    const found = new Set(sampledPlots(world).flatMap((plot) => [...new Set(surveyOf(world, plot)?.types)]));
    return SOIL_TYPES.filter((_, i) => found.has(i));
}

/** What the overlay shows at a ground point, in words, or null where it shows nothing. */
export function overlayText(world: World, x: number, z: number): string | null {
    const { shown } = world.resource(Overlay);
    const { map } = world.resource(Terrain);
    const plot = shown && plotAt(world, x, z);
    if (!map || !plot || !sampledPlots(world).includes(plot)) return null;
    const cell = (v: number) => Math.max(0, Math.min(RESOLUTION - 1, Math.round((v / map.settings.size + 0.5) * (RESOLUTION - 1))));
    const found = surveyOf(world, plot)!;
    const i = found.cells.indexOf(cell(z) * RESOLUTION + cell(x));
    if (i < 0) return null;
    return shown === "soil" ? SOIL_TYPES[found.types[i]!]! : `${Math.round(found.yields[shown][i]! * 100)}% of the best yield`;
}

export const OverlayPlugin: Plugin = {
    name: "Overlay",
    systems: [
        {
            name: "Overlay/Draw",
            update(world) {
                const state = world.resource(Overlay);
                const { map, version, settled } = world.resource(Terrain);
                const { material } = world.resource(TerrainView);
                const { shown } = state;
                if (!map || (!shown && !state.drawn)) return;
                const plots = shown ? sampledPlots(world) : [];
                const key = shown ? [shown, version, settled, ...plots.map((p) => p.id)].join() : "";
                if (key === state.drawn) return;
                state.drawn = key;
                if (material) world.resource(TerrainMaterial).update(material, { overlay: shown ? 1 : 0 });
                if (!shown) return;
                const { overlay } = world.resource(Ground);
                overlay.clear();
                for (const plot of plots) {
                    const { cells, types, yields } = surveyOf(world, plot)!;
                    cells.forEach((k, i) => overlay.set(k, shown === "soil" ? SOIL_COLORS[SOIL_TYPES[types[i]!]!] : cropColor(yields[shown][i]!)));
                }
            },
        },
    ],
};
