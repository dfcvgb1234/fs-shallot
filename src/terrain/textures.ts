import type { World } from "@dylanebert/shallot";
import { RESOLUTION } from "./generate";
import { type OverlayColors, Overlaid } from "../overlays/colors";
import { ATLAS_PAGES, type FieldLooks, Ground, LOOKS, PAGE, type PagedGrid, TABLE } from "./ground";

/** What `./ground` knows of the ground's cover, as textures for the materials that draw it. */

/** Atlas rows of pages to start with; the atlas doubles as pages fill it. */
const INITIAL_ROWS = 4;

type Grid = PagedGrid<Uint8Array<ArrayBuffer>> | PagedGrid<Uint16Array<ArrayBuffer>>;

/** The pages of a grid side by side in an atlas, and the table that says where each is. */
export class GridTexture {
    readonly table: GPUTexture;
    atlas: GPUTexture;
    private readonly grid: Grid;
    private rows = INITIAL_ROWS;
    /** version last sent */
    private uploaded = -1;

    constructor(world: World, grid: Grid) {
        this.grid = grid;
        const { device } = world.gpu;
        this.table = device.createTexture({
            label: `${grid.label} pages`,
            size: [TABLE, TABLE],
            format: "r32uint",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        this.atlas = this.createAtlas(device);
        world.own({
            destroy: () => {
                this.table.destroy();
                this.atlas.destroy();
            },
        });
    }

    private createAtlas(device: GPUDevice): GPUTexture {
        return device.createTexture({
            label: `${this.grid.label} atlas`,
            size: [ATLAS_PAGES * PAGE, this.rows * PAGE],
            format: this.grid.format,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
    }

    /** Send changed cells to the GPU; call once a frame, before drawing. */
    upload(world: World): void {
        const { grid } = this;
        if (this.uploaded === grid.version) return;
        this.uploaded = grid.version;
        const { device } = world.gpu;
        const needed = Math.ceil(grid.slots / ATLAS_PAGES);
        if (needed > this.rows) {
            // Materials look their textures up at every draw, so a bigger atlas can take this one's place.
            while (this.rows < needed) this.rows *= 2;
            world.retireGpuResource(this.atlas);
            this.atlas = this.createAtlas(device);
            for (const page of grid.pages.values()) page.dirty = [0, 0, PAGE - 1, PAGE - 1];
        }
        const stride = grid.channels * grid.Cells.BYTES_PER_ELEMENT;
        for (const page of grid.pages.values()) {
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
        if (grid.tableDirty) {
            const table = new Uint32Array(TABLE * TABLE);
            for (const [key, page] of grid.pages) table[key] = page.slot + 1;
            device.queue.writeTexture({ texture: this.table }, table, { bytesPerRow: TABLE * 4 }, [TABLE, TABLE]);
            grid.tableDirty = false;
        }
    }
}

function createTexture(world: World, label: string, side: number, format: GPUTextureFormat): GPUTexture {
    const texture = world.gpu.device.createTexture({ label, size: [side, side], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    world.own(texture);
    return texture;
}

function uploadLooks(world: World, texture: GPUTexture, looks: FieldLooks): void {
    for (const id of looks.dirty)
        world.gpu.device.queue.writeTexture(
            { texture, origin: [id % LOOKS, Math.floor(id / LOOKS)] },
            looks.data,
            { offset: id * 4, bytesPerRow: LOOKS * 4 },
            [1, 1],
        );
    looks.dirty.clear();
}

function uploadOverlay(world: World, texture: GPUTexture, overlay: OverlayColors): void {
    if (!overlay.dirty) return;
    overlay.dirty = false;
    world.gpu.device.queue.writeTexture({ texture }, overlay.data, { bytesPerRow: RESOLUTION * 4 }, [RESOLUTION, RESOLUTION]);
}

function makeTextures(world: World) {
    const ground = world.resource(Ground);
    return {
        heights: createTexture(world, "terrain heights", RESOLUTION, "r32float"),
        cover: new GridTexture(world, ground.cover),
        looks: createTexture(world, "field looks", LOOKS, "rgba8unorm"),
        roads: new GridTexture(world, ground.roads),
        areas: new GridTexture(world, ground.areas),
        overlay: createTexture(world, "ground overlay", RESOLUTION, "rgba8unorm-srgb"),
    };
}

/** The textures of the ground, once the terrain's view has made them. */
export const GroundTextures = { create: () => ({ made: null as ReturnType<typeof makeTextures> | null }) };

/** The textures of the ground, made now if there are none yet. */
export function groundTextures(world: World): ReturnType<typeof makeTextures> {
    const state = world.resource(GroundTextures);
    return (state.made ??= makeTextures(world));
}

/** Send what changed of the ground's cover to the GPU. */
export function uploadGround(world: World): void {
    const ground = world.resource(Ground);
    const textures = groundTextures(world);
    textures.cover.upload(world);
    uploadLooks(world, textures.looks, ground.looks);
    textures.roads.upload(world);
    textures.areas.upload(world);
    uploadOverlay(world, textures.overlay, world.resource(Overlaid));
}
