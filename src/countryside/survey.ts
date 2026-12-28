import type { World } from "@dylanebert/shallot";
import { type Crop, CROP_TYPES, CROPS, soilYield } from "../fields/crop-types";
import { cellsInside } from "../fields/geometry";
import { type Heightmap, SEA_LEVEL, Terrain } from "../terrain";
import { fertility, slopeAt, SOIL_TYPES, soilAt, soilNoise, suitabilityOf, textureClass } from "../terrain/soil";
import type { Plot } from "./land";

/** What a sample told about a piece of land, at each heightmap sample of it that is dry. */
export interface Survey {
    cells: Uint32Array;
    /** place in SOIL_TYPES */
    types: Uint8Array;
    /** share of its best yield each crop gives there */
    yields: Record<Crop, Float32Array>;
}

/** Survey a piece of land. Yields go by the same reckoning as a field's harvest (see `groundYield`), but place by place. */
export function survey(plot: Pick<Plot, "points">, map: Heightmap): Survey {
    const noise = soilNoise(map.settings.seed);
    const cells = Uint32Array.from(cellsInside(plot.points, map).filter((k) => map.heights[k]! > SEA_LEVEL));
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

/** Surveys by piece of land, and the ground they are of. */
const Surveys = { create: () => ({ of: new Map<Plot, Survey>(), ground: "" }) };

/** The survey of a piece of land on the ground as it is, made when first asked for. */
export function surveyOf(world: World, plot: Plot, map: Heightmap): Survey {
    const { version, settled } = world.resource(Terrain);
    const state = world.resource(Surveys);
    const ground = `${version}.${settled}`;
    if (state.ground !== ground) {
        state.ground = ground;
        state.of.clear();
    }
    let found = state.of.get(plot);
    if (!found) state.of.set(plot, (found = survey(plot, map)));
    return found;
}
