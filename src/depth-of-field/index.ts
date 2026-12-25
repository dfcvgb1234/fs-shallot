import { Camera, type Plugin, Transform, type World } from "@dylanebert/shallot";
import {
    CorePipelinePlugin,
    DepthPrepassRequests,
    type EffectPass,
    EffectPasses,
    fullscreenVertex,
    PrepassSystem,
    TonemappingSystem,
    type View,
    Views,
} from "@dylanebert/shallot/rendering";
import {
    beginRenderPass,
    draw,
    endRenderPass,
    precompile,
    setRenderBindGroup,
    setRenderPipeline,
} from "@dylanebert/shallot/runtime";
import { RtsCamera, RtsCameraPlugin } from "../rts-camera";
import { MAX_BLUR, zoomFade } from "./focus";
import {
    blurFragment,
    blurLayout,
    compositeFragment,
    compositeLayout,
    compositeLayoutMultisampled,
    prefilterFragment,
    prefilterLayout,
    prefilterLayoutMultisampled,
    Settings,
} from "./shaders";

/** Depth of field on the RTS camera: its focus point stays sharp, and nearer and further things blur. */
export const DepthOfField = {
    create: () => ({
        enabled: true,
        /** 0–1; scales the largest blur radius */
        strength: 0.5,
    }),
};

/** The largest blur radius right now, as a fraction of the screen height. 0 when off or zoomed out,
 *  and then the effect records no passes and asks for no depth. */
export function blurAmount(world: World): number {
    const { enabled, strength } = world.resource(DepthOfField);
    return enabled ? strength * MAX_BLUR * zoomFade(world.resource(RtsCamera).shownDistance) : 0;
}

const FORMAT = "rgba16float";

/** The passes that read depth, for one sample count. */
interface DepthPasses {
    prefilterLayout: GPUBindGroupLayout;
    prefilter: GPURenderPipeline;
    compositeLayout: GPUBindGroupLayout;
    composite: GPURenderPipeline;
}

interface Images {
    width: number;
    height: number;
    textures: GPUTexture[];
    prefiltered: GPUTextureView;
    blurred: GPUTextureView;
    blurGroup: GPUBindGroup;
}

interface Pipelines {
    single: DepthPasses;
    multisampled: DepthPasses;
    blur: GPURenderPipeline;
    blurLayout: GPUBindGroupLayout;
    sampler: GPUSampler;
    settings: GPUBuffer;
}

const State = {
    create: () => ({
        pipelines: null as Pipelines | null,
        images: null as Images | null,
        /** bind groups for the scene image and depth they were made from */
        groups: null as {
            input: GPUTextureView;
            depth: GPUTextureView;
            images: Images;
            prefilter: GPUBindGroup;
            composite: GPUBindGroup;
        } | null,
        bytes: new Float32Array(6),
    }),
};

function destroyImages(world: World): void {
    const state = world.resource(State);
    for (const texture of state.images?.textures ?? []) texture.destroy();
    state.images = null;
    state.groups = null;
}

/** The two half-resolution images, remade when the view's size changes. */
function imagesFor(world: World, pipelines: Pipelines, view: View): Images {
    const state = world.resource(State);
    const width = Math.ceil(view.width / 2);
    const height = Math.ceil(view.height / 2);
    if (state.images?.width === width && state.images.height === height) return state.images;
    destroyImages(world);
    const { device } = world.gpu;
    const textures = ["prefiltered", "blurred"].map((name) =>
        device.createTexture({
            label: `depth-of-field-${name}`,
            size: [width, height],
            format: FORMAT,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        }),
    );
    const prefiltered = textures[0]!.createView();
    state.images = {
        width,
        height,
        textures,
        prefiltered,
        blurred: textures[1]!.createView(),
        blurGroup: device.createBindGroup({
            layout: pipelines.blurLayout,
            entries: [
                { binding: 0, resource: prefiltered },
                { binding: 1, resource: { buffer: pipelines.settings } },
                { binding: 2, resource: pipelines.sampler },
            ],
        }),
    };
    return state.images;
}

function fullscreen(world: World, label: string, output: GPUTextureView, pipeline: GPURenderPipeline, group: GPUBindGroup) {
    const pass = beginRenderPass(world.frameEncoder()!, {
        label,
        colorAttachments: [{ view: output, loadOp: "clear", storeOp: "store" }],
    });
    setRenderPipeline(pass, pipeline);
    setRenderBindGroup(pass, 0, group);
    draw(pass, 3);
    endRenderPass(pass);
}

const effect: EffectPass = (world, eid, view, input, output) => {
    const state = world.resource(State);
    const pipelines = state.pipelines!;
    const passes = world.storage(Camera).antialias.get(eid) !== 0 ? pipelines.multisampled : pipelines.single;
    const images = imagesFor(world, pipelines, view);
    const depth = view.depth!;
    let groups = state.groups;
    if (!groups || groups.input !== input || groups.depth !== depth || groups.images !== images) {
        const { device } = world.gpu;
        const scene = [
            { binding: 0, resource: input },
            { binding: 1, resource: { buffer: pipelines.settings } },
            { binding: 2, resource: depth },
        ];
        groups = state.groups = {
            input,
            depth,
            images,
            prefilter: device.createBindGroup({ layout: passes.prefilterLayout, entries: scene }),
            composite: device.createBindGroup({
                layout: passes.compositeLayout,
                entries: [
                    ...scene,
                    { binding: 3, resource: images.blurred },
                    { binding: 4, resource: pipelines.sampler },
                ],
            }),
        };
    }

    // The camera looks straight at its shown focus point, so the distance to it is the depth in focus.
    const camera = world.resource(RtsCamera);
    const { translation } = world.storage(Transform);
    const { bytes } = state;
    bytes[0] = world.storage(Camera).near.get(eid);
    bytes[1] = Math.hypot(
        translation.x.get(eid) - camera.shownX,
        translation.y.get(eid) - camera.shownY,
        translation.z.get(eid) - camera.shownZ,
    );
    bytes[2] = blurAmount(world);
    bytes[3] = view.width / view.height;
    bytes[4] = 1 / images.width;
    bytes[5] = 1 / images.height;
    world.gpu.device.queue.writeBuffer(pipelines.settings, 0, bytes);

    fullscreen(world, "depth-of-field-prefilter", images.prefiltered, passes.prefilter, groups.prefilter);
    fullscreen(world, "depth-of-field-blur", images.blurred, pipelines.blur, images.blurGroup);
    fullscreen(world, "depth-of-field-composite", output, passes.composite, groups.composite);
};

export const DepthOfFieldPlugin: Plugin = {
    name: "DepthOfField",
    gpu: {},
    dependencies: [CorePipelinePlugin, RtsCameraPlugin],
    initialize(world) {
        world
            .resource(DepthPrepassRequests)
            .push((w, eid) => eid === w.resource(RtsCamera).camera && blurAmount(w) > 0);
    },
    async warm(world) {
        const { root, device } = world.gpu;
        const pipeline = (fragment: ReturnType<typeof prefilterFragment> | ReturnType<typeof compositeFragment>) =>
            root.unwrap(root.createRenderPipeline({ vertex: fullscreenVertex, fragment, targets: { format: FORMAT } }));
        const single: DepthPasses = {
            prefilterLayout: root.unwrap(prefilterLayout),
            prefilter: pipeline(prefilterFragment(prefilterLayout)),
            compositeLayout: root.unwrap(compositeLayout),
            composite: pipeline(compositeFragment(compositeLayout)),
        };
        const multisampled: DepthPasses = {
            prefilterLayout: root.unwrap(prefilterLayoutMultisampled),
            prefilter: pipeline(prefilterFragment(prefilterLayoutMultisampled)),
            compositeLayout: root.unwrap(compositeLayoutMultisampled),
            composite: pipeline(compositeFragment(compositeLayoutMultisampled)),
        };
        const blur = pipeline(blurFragment);
        world.resource(State).pipelines = {
            single,
            multisampled,
            blur,
            blurLayout: root.unwrap(blurLayout),
            sampler: device.createSampler({ minFilter: "linear", magFilter: "linear" }),
            settings: root.unwrap(root.createBuffer(Settings).$usage("uniform")),
        };
        precompile(world, "depth-of-field", () => [
            single.prefilter,
            single.composite,
            multisampled.prefilter,
            multisampled.composite,
            blur,
        ]);
    },
    systems: [
        {
            name: "DepthOfField/Register",
            group: "draw",
            after: [PrepassSystem],
            before: [TonemappingSystem],
            update(world) {
                const { camera } = world.resource(RtsCamera);
                const effects = world.resource(EffectPasses);
                const active = blurAmount(world) > 0 && !!world.resource(Views).get(camera)?.depth;
                let passes = effects.get(camera);
                const index = passes?.before.indexOf(effect) ?? -1;
                if (active && index < 0) {
                    if (!passes) effects.set(camera, (passes = { before: [], after: [] }));
                    passes.before.push(effect);
                } else if (!active && index >= 0) passes!.before.splice(index, 1);
            },
        },
    ],
    dispose(world) {
        destroyImages(world);
        const state = world.resource(State);
        state.pipelines?.settings.destroy();
        state.pipelines = null;
    },
};
