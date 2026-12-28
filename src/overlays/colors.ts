import { RESOLUTION } from "../terrain";

/** Colors laid over the ground, one for each sample of the heightmap: sRGB, with alpha 255 where there is one and all 0 where not. */
export class OverlayColors {
    readonly data = new Uint8Array(RESOLUTION * RESOLUTION * 4);
    /** whether any changed since the last upload */
    dirty = false;

    clear(): void {
        this.data.fill(0);
        this.dirty = true;
    }

    /** Color the sample `k`, e.g. 0xff8800. */
    set(k: number, color: number): void {
        this.data[k * 4] = color >> 16;
        this.data[k * 4 + 1] = (color >> 8) & 255;
        this.data[k * 4 + 2] = color & 255;
        this.data[k * 4 + 3] = 255;
        this.dirty = true;
    }
}

/** Soil types or how well a crop would do; written by the Overlay plugin. */
export const Overlaid = { create: () => new OverlayColors() };
