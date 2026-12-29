import type { World } from "@dylanebert/shallot";

/**
 * How large land is said to be. The rules reckon in square meters, and what they say themselves is in hectares:
 * `inUnits` puts that into the player's own.
 */

export const LAND_UNITS = ["ha", "ac"] as const;
export type LandUnit = (typeof LAND_UNITS)[number];

/** Square meters in each. */
const SIZE: Record<LandUnit, number> = { ha: 10_000, ac: 4046.86 };

export const Units = { create: () => ({ land: "ha" as LandUnit }) };

export const landUnit = (world: World): LandUnit => world.resource(Units).land;

/** Square meters in the player's unit of land. */
export const landSize = (world: World): number => SIZE[landUnit(world)];

/** "1.24 ha" for large areas, "830 m²" for small ones. */
export function formatArea(world: World, m2: number): string {
    return m2 >= landSize(world) ? `${(m2 / landSize(world)).toFixed(2)} ${landUnit(world)}` : `${Math.round(m2)} m²`;
}

/** So much from a square meter as "7,400 L/ha" or "2,990 L/ac". */
export function perLand(world: World, perMeter: number, measure = "L"): string {
    const step = landUnit(world) === "ha" ? 100 : 10;
    return `${(Math.round((perMeter * landSize(world)) / step) * step).toLocaleString("en")} ${measure}/${landUnit(world)}`;
}

/** What the rules say, with "8.2 ha" in it as the player has it. */
export function inUnits(world: World, text: string): string {
    if (landUnit(world) === "ha") return text;
    return text.replace(/(\d+(?:\.(\d+))?) ha\b/g, (_, hectares: string, digits = "") => `${((Number(hectares) * SIZE.ha) / landSize(world)).toFixed(digits.length)} ${landUnit(world)}`);
}
