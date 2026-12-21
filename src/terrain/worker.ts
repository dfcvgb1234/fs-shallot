/// <reference lib="webworker" />
import { generateHeightmap, type TerrainSettings } from "./generate";

/** Builds heightmaps off the main thread so dragging a slider never stalls the frame loop. */
self.onmessage = (event: MessageEvent<{ id: number; settings: TerrainSettings }>) => {
    const { id, settings } = event.data;
    const start = performance.now();
    const map = generateHeightmap(settings);
    const ms = performance.now() - start;
    (self as unknown as Worker).postMessage({ id, map, ms }, [map.heights.buffer, map.waterDistance.buffer]);
};
