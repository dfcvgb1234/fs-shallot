/// <reference lib="webworker" />
import type { Heightmap } from "../terrain/generate";
import { layOut } from "./layout";

/** Lays out the countryside off the main thread. */
self.onmessage = ({ data }: MessageEvent<{ key: string; map: Heightmap }>) => {
    (self as unknown as Worker).postMessage({ key: data.key, layout: layOut(data.map) });
};
