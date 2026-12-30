import type { World } from "@dylanebert/shallot";
import { earthReach } from "../countryside/land";
import { type Brush, brushRadii, deformTerrain, heightAt, settleTerrain, shownMap, startStroke, type Stroke, type TerrainTool } from "../terrain";
import { keepStroke } from ".";

/** The stroke of a terrain tool that is going on, from pressing the button to letting go. */
export const Shaping = { create: () => ({ stroke: null as Stroke | null }) };

/** Shape the ground on show under `at` for `seconds` with a terrain tool; `lower` turns raise into lower. The first begins a stroke. */
export function shapeGround(world: World, { tool, at, brush, lower, seconds }: { tool: TerrainTool; at: readonly [number, number]; brush: Brush; lower: boolean; seconds: number }): void {
    const state = world.resource(Shaping);
    const map = shownMap(world);
    if (!map) return;
    // Flatten levels to the ground height where the stroke began.
    state.stroke ??= startStroke(map.heights, tool, heightAt(map, at[0], at[1]));
    Object.assign(state.stroke, { tool, lower });
    const [low, high] = brushRadii(map.settings.size);
    const within = { radius: Math.max(low, Math.min(high, brush.radius)), strength: Math.max(0, Math.min(1, brush.strength)) };
    deformTerrain(world, at, within, state.stroke, seconds, earthReach(world));
}

/** End the stroke, if any: it goes into the plan, or the rest of the game catches up with the new ground. */
export function endShaping(world: World): void {
    const state = world.resource(Shaping);
    if (!state.stroke) return;
    state.stroke = null;
    keepStroke(world);
    settleTerrain(world);
}
