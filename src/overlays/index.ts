import type { Plugin, World } from "@dylanebert/shallot";
import { type Crop, soilYield } from "../fields/crop-types";
import { latest } from "../protocol";
import { RESOLUTION } from "../terrain";
import { TerrainMaterial } from "../terrain/material";
import { SOIL_TYPES, type SoilType } from "../terrain/soil";
import { TerrainView } from "../terrain/view";
import { Overlaid } from "./colors";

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

export const Overlay = {
    create: () => ({
        shown: null as OverlayKind | null,
        /** what was last drawn */
        drawn: "",
    }),
};

/** The soil types there are on the player's sampled land, from sandy to clay. */
export function soilTypesFound(world: World): SoilType[] {
    const found = new Set(latest(world, "soil")?.plots.flatMap(({ types }) => [...new Set(types)]));
    return SOIL_TYPES.filter((_, i) => found.has(i));
}

/** What the overlay shows at a ground point, in words, or null where it shows nothing. */
export function overlayText(world: World, x: number, z: number): string | null {
    const { shown } = world.resource(Overlay);
    const soil = shown && latest(world, "soil");
    if (!soil) return null;
    const cell = (v: number) => Math.max(0, Math.min(RESOLUTION - 1, Math.round((v / soil.size + 0.5) * (RESOLUTION - 1))));
    const at = cell(z) * RESOLUTION + cell(x);
    for (const { cells, types, yields } of soil.plots) {
        const i = cells.indexOf(at);
        if (i >= 0) return shown === "soil" ? SOIL_TYPES[types[i]!]! : `${Math.round(yields[shown][i]! * 100)}% of the best yield`;
    }
    return null;
}

export const OverlayPlugin: Plugin = {
    name: "Overlay",
    systems: [
        {
            name: "Overlay/Draw",
            update(world) {
                const state = world.resource(Overlay);
                const { material } = world.resource(TerrainView);
                const { shown } = state;
                if (!shown && !state.drawn) return;
                const soil = shown && latest(world, "soil");
                const key = soil ? `${shown},${soil.version}` : "";
                if (key === state.drawn) return;
                state.drawn = key;
                if (material) world.resource(TerrainMaterial).update(material, { overlay: soil ? 1 : 0 });
                if (!soil) return;
                const colors = world.resource(Overlaid);
                colors.clear();
                for (const { cells, types, yields } of soil.plots)
                    cells.forEach((k, i) => colors.set(k, shown === "soil" ? SOIL_COLORS[SOIL_TYPES[types[i]!]!] : cropColor(yields[shown as Crop][i]!)));
            },
        },
    ],
};
