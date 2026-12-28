import type { World } from "@dylanebert/shallot";
import { RESOLUTION } from "./generate";

/**
 * What covers the ground, at 1 m per cell whatever the map's size: fields and their crops, and roads. A map
 * holds up to 67 million such cells, nearly all of them bare, so they are stored in pages of 64 × 64 m that
 * exist only where something is. On the GPU a page table (one texel per page) points into an atlas of pages.
 */

/** Cells per side of a page, and its side in meters. */
export const PAGE = 64;
/** Page-table side: enough for the largest map (8192 m). */
export const TABLE = 128;
/** Pages side by side in the atlas; its width is the WebGPU default limit of 8192 texels. */
export const ATLAS_PAGES = 128;
/** Atlas rows of pages to start with; the atlas doubles as pages fill it. */
const INITIAL_ROWS = 4;

export interface Page<A> {
    /** page coordinates from the map's low corner */
    px: number;
    pz: number;
    slot: number;
    /** row-major cells, `channels` values each */
    data: A;
    /** cells changed since the last upload, inclusive: x0, z0, x1, z1 */
    dirty: [number, number, number, number] | null;
    /** the grid's version when a cell of it last changed */
    version: number;
}

export class PagedGrid<A extends Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>> {
    readonly pages = new Map<number, Page<A>>();
    /** map side in meters */
    size = 0;
    table: GPUTexture | null = null;
    atlas: GPUTexture | null = null;
    /** bumped when any cell changes */
    version = 0;
    private free: number[] = [];
    private slots = 0;
    private tableDirty = true;
    private rows = INITIAL_ROWS;
    /** version last sent to the GPU */
    private uploaded = -1;

    readonly label: string;
    /** values per cell */
    readonly channels: number;
    private readonly Cells: { new (length: number): A; readonly BYTES_PER_ELEMENT: number };
    private readonly format: GPUTextureFormat;
    /** value of every cell of a new page */
    private readonly empty: number;

    constructor(
        label: string,
        Cells: { new (length: number): A; readonly BYTES_PER_ELEMENT: number },
        format: GPUTextureFormat,
        channels: number,
        empty: number,
    ) {
        this.label = label;
        this.Cells = Cells;
        this.format = format;
        this.channels = channels;
        this.empty = empty;
    }

    /** Drop every page and cover a map of `size` meters. */
    reset(size: number): void {
        this.pages.clear();
        this.free = [];
        this.slots = 0;
        this.size = size;
        this.tableDirty = true;
        this.version++;
    }

    /** Cell index along an axis of a world coordinate. */
    cell(v: number): number {
        return Math.floor(v + this.size / 2);
    }

    /** World coordinate of a cell's center. */
    center(i: number): number {
        return i + 0.5 - this.size / 2;
    }

    private key(px: number, pz: number): number {
        return pz * TABLE + px;
    }

    pageAt(px: number, pz: number): Page<A> | undefined {
        return this.pages.get(this.key(px, pz));
    }

    /** The page at page coordinates, made if missing. */
    ensure(px: number, pz: number): Page<A> {
        const key = this.key(px, pz);
        let page = this.pages.get(key);
        if (page) return page;
        const data = new this.Cells(PAGE * PAGE * this.channels);
        if (this.empty !== 0) data.fill(this.empty);
        page = { px, pz, slot: this.free.pop() ?? this.slots++, data, dirty: [0, 0, PAGE - 1, PAGE - 1], version: ++this.version };
        this.pages.set(key, page);
        this.tableDirty = true;
        return page;
    }

    remove(page: Page<A>): void {
        this.pages.delete(this.key(page.px, page.pz));
        this.free.push(page.slot);
        this.tableDirty = true;
        this.version++;
    }

    /** Value of a cell by index; the empty value where there is no page or outside the map. */
    get(i: number, j: number, channel = 0): number {
        if (i < 0 || j < 0 || i >= this.size || j >= this.size) return this.empty;
        const page = this.pages.get(this.key(i >> 6, j >> 6));
        if (!page) return this.empty;
        return page.data[((j & 63) * PAGE + (i & 63)) * this.channels + channel]!;
    }

    /** Note that a page's cells (inclusive, within the page) changed. */
    touch(page: Page<A>, x0 = 0, z0 = 0, x1 = PAGE - 1, z1 = PAGE - 1): void {
        const d = page.dirty;
        page.dirty = d
            ? [Math.min(d[0], x0), Math.min(d[1], z0), Math.max(d[2], x1), Math.max(d[3], z1)]
            : [x0, z0, x1, z1];
        page.version = ++this.version;
    }

    /** Create the GPU textures. Without this (cheap tests) the grid works on the CPU alone. */
    initialize(world: World): void {
        const device = world.gpu.device;
        this.table = device.createTexture({
            label: `${this.label} pages`,
            size: [TABLE, TABLE],
            format: "r32uint",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        this.atlas = this.createAtlas(device);
        world.own({
            destroy: () => {
                this.table?.destroy();
                this.atlas?.destroy();
            },
        });
    }

    private createAtlas(device: GPUDevice): GPUTexture {
        return device.createTexture({
            label: `${this.label} atlas`,
            size: [ATLAS_PAGES * PAGE, this.rows * PAGE],
            format: this.format,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
    }

    /** Send changed cells to the GPU; call once a frame, before drawing. */
    upload(world: World): void {
        if (!this.table || !this.atlas || this.uploaded === this.version) return;
        this.uploaded = this.version;
        const { device } = world.gpu;
        const needed = Math.ceil(this.slots / ATLAS_PAGES);
        if (needed > this.rows) {
            // Materials look their textures up at every draw, so a bigger atlas can take this one's place.
            while (this.rows < needed) this.rows *= 2;
            world.retireGpuResource(this.atlas);
            this.atlas = this.createAtlas(device);
            for (const page of this.pages.values()) page.dirty = [0, 0, PAGE - 1, PAGE - 1];
        }
        const stride = this.channels * this.Cells.BYTES_PER_ELEMENT;
        for (const page of this.pages.values()) {
            const d = page.dirty;
            if (!d) continue;
            const [x0, z0, x1, z1] = d;
            const ox = (page.slot % ATLAS_PAGES) * PAGE;
            const oz = Math.floor(page.slot / ATLAS_PAGES) * PAGE;
            device.queue.writeTexture(
                { texture: this.atlas, origin: [ox + x0, oz + z0] },
                page.data,
                { offset: (z0 * PAGE + x0) * stride, bytesPerRow: PAGE * stride },
                [x1 - x0 + 1, z1 - z0 + 1],
            );
            page.dirty = null;
        }
        if (this.tableDirty) {
            const table = new Uint32Array(TABLE * TABLE);
            for (const [key, page] of this.pages) table[key] = page.slot + 1;
            device.queue.writeTexture({ texture: this.table }, table, { bytesPerRow: TABLE * 4 }, [TABLE, TABLE]);
            this.tableDirty = false;
        }
    }
}

/**
 * Bits of a cover cell: the id of the field on it (0 = none), whether a row of straw lies there, whether a crop was sown there, and
 * whether it is cut. CUT alone is a seedbed. Straw lies on cut ground only, but hay also on the grass that grows again under it.
 */
export const FIELD_ID = 0x1fff;
export const STRAW = 0x2000;
export const CROP = 0x4000;
export const CUT = 0x8000;

/** How far from the camera a crop is drawn as stalks, meters; past it the ground is colored like the crop. */
export const CROP_DISTANCE = 320;

/** Distance a road cell stores where no road is near, meters. */
export const ROAD_FAR = 8;
/** Deepest distance stored inside a road: a little over half the widest road. */
export const ROAD_DEEP = 4;

/** A signed road distance as stored in a byte, and back. */
export function encodeRoad(distance: number): number {
    const t = (distance + ROAD_DEEP) / (ROAD_FAR + ROAD_DEEP);
    return Math.round(Math.max(0, Math.min(1, t)) * 255);
}
export function decodeRoad(value: number): number {
    return (value / 255) * (ROAD_FAR + ROAD_DEEP) - ROAD_DEEP;
}

/** What a ground area can be surfaced with, in the order of the area grid's channels. */
export const SURFACES = ["asphalt", "gravel", "dirt", "grass"] as const;
export type Surface = (typeof SURFACES)[number];

/** Crops the field looks tell apart, and how finely they tell how weedy one is. */
export const CROP_SLOTS = 8;
export const WEED_STEPS = 31;

/** Texels along a side of the field looks: one for every field id. */
export const LOOKS = 128;

/** What grows on each field, for the shaders: the crop's number, its height, how golden it is and how far gone. */
export class FieldLooks {
    texture: GPUTexture | null = null;
    readonly data = new Uint8Array(LOOKS * LOOKS * 4);
    private dirty = new Set<number>();

    /** `weeds` is the share of the ground they cover. It goes in the crop's byte, in steps of `WEED_STEPS`. */
    set(id: number, look: readonly [crop: number, height: number, ripeness: number, spoiled: number], weeds = 0): void {
        const at = id * 4;
        const [crop, ...shares] = look;
        const bytes = [crop + CROP_SLOTS * Math.round(Math.max(0, Math.min(1, weeds)) * WEED_STEPS), ...shares.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255))];
        if (bytes.every((v, i) => this.data[at + i] === v)) return;
        this.data.set(bytes, at);
        this.dirty.add(id);
    }

    initialize(world: World): void {
        const texture = world.gpu.device.createTexture({
            label: "field looks",
            size: [LOOKS, LOOKS],
            format: "rgba8unorm",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        world.own(texture);
        this.texture = texture;
    }

    upload(world: World): void {
        if (!this.texture || !this.dirty.size) return;
        for (const id of this.dirty)
            world.gpu.device.queue.writeTexture(
                { texture: this.texture, origin: [id % LOOKS, Math.floor(id / LOOKS)] },
                this.data,
                { offset: id * 4, bytesPerRow: LOOKS * 4 },
                [1, 1],
            );
        this.dirty.clear();
    }
}

/** Colors laid over the ground, one for each sample of the heightmap: sRGB, with alpha 255 where there is one and all 0 where not. */
export class OverlayColors {
    texture: GPUTexture | null = null;
    readonly data = new Uint8Array(RESOLUTION * RESOLUTION * 4);
    private dirty = false;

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

    initialize(world: World): void {
        this.texture = world.gpu.device.createTexture({
            label: "ground overlay",
            size: [RESOLUTION, RESOLUTION],
            format: "rgba8unorm-srgb",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        world.own(this.texture);
    }

    upload(world: World): void {
        if (!this.texture || !this.dirty) return;
        this.dirty = false;
        world.gpu.device.queue.writeTexture({ texture: this.texture }, this.data, { bytesPerRow: RESOLUTION * 4 }, [RESOLUTION, RESOLUTION]);
    }
}

/** The ground's cover: fields and crops, surfaced areas, and distances to the nearest asphalt and dirt road edges. */
export const Ground = {
    create: () => ({
        /** FIELD_ID | STRAW | CROP | CUT per cell; written by the Fields and Harvest plugins */
        cover: new PagedGrid<Uint16Array<ArrayBuffer>>("ground cover", Uint16Array, "r16uint", 1, 0),
        /** what grows on each field; written by the Fields plugin */
        looks: new FieldLooks(),
        /** [asphalt, dirt] signed distances to a road's edge, see encodeRoad; written by the Roads plugin */
        roads: new PagedGrid<Uint8Array<ArrayBuffer>>("road distances", Uint8Array, "rg8unorm", 2, 255),
        /** signed distance to the edge of each of SURFACES, see encodeRoad; written by the Areas plugin */
        areas: new PagedGrid<Uint8Array<ArrayBuffer>>("area distances", Uint8Array, "rgba8unorm", 4, 255),
        /** soil types or how well a crop would do; written by the Overlay plugin */
        overlay: new OverlayColors(),
    }),
};
