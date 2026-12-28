import {
    DirectionalLight,
    GlobalAmbientLight,
    type MeshHandle,
    Meshes,
    MeshInstance,
    MeshMaterial,
    NotShadowCaster,
    type Plugin,
    Transform,
    type World,
} from "@dylanebert/shallot";
import { Sky } from "@dylanebert/shallot/extras";
import { AlphaMode, engineLayout, type MaterialHandle, materialLayout, MaterialPlugin, materialType } from "@dylanebert/shallot/standard/rendering";
import * as d from "typegpu/data";
import * as std from "typegpu/std";
import { lightDrawing } from "../light-drawing";
import { look } from "../protocol";
import { RtsCamera } from "../rts-camera";
import { Scenery } from "../seasons";
import { mulberry32 } from "../terrain/noise";
import type { WeatherKind } from "./spells";

/** What is seen of the weather: the sky and the light, which ease from one spell to the next, and rain and snow around the camera. */

/** The entities the weather changes, made by the game; 0 before. */
export const Lights = { create: () => ({ sun: 0, fill: 0, sky: 0 }) };

type Rgb = readonly [number, number, number];
interface Look {
    /** share of the sky with clouds in it, how thick they are, and how hazy it is */
    clouds: number;
    thick: number;
    haze: number;
    /** what sun and sky give of their light on a clear day, 1 for all of it */
    sun: number;
    sky: number;
    /** colors, sRGB 0 to 255 */
    zenith: Rgb;
    horizon: Rgb;
    cloud: Rgb;
    /** how hard rain and snow fall, 0 to 1, and how far the wind slants them */
    rain: number;
    snow: number;
    wind: number;
}

const CLEAR: Look = { clouds: 0.25, thick: 0.4, haze: 0.35, sun: 1, sky: 1, zenith: [137, 182, 233], horizon: [196, 205, 218], cloud: [255, 255, 255], rain: 0, snow: 0, wind: 0.1 };
export const WEATHER_LOOKS: Record<WeatherKind, Look> = {
    clear: CLEAR,
    cloudy: { ...CLEAR, clouds: 0.72, thick: 0.8, haze: 0.5, sun: 0.6, sky: 1.1, zenith: [140, 168, 200], cloud: [236, 239, 243] },
    rain: { clouds: 0.95, thick: 0.95, haze: 0.8, sun: 0.3, sky: 1.05, zenith: [122, 136, 152], horizon: [158, 167, 176], cloud: [172, 180, 189], rain: 0.6, snow: 0, wind: 0.12 },
    storm: { clouds: 1, thick: 1, haze: 0.9, sun: 0.16, sky: 0.85, zenith: [84, 95, 110], horizon: [128, 137, 147], cloud: [120, 128, 139], rain: 1, snow: 0, wind: 0.45 },
    snow: { clouds: 0.95, thick: 0.9, haze: 0.9, sun: 0.35, sky: 1.2, zenith: [176, 186, 198], horizon: [206, 212, 219], cloud: [214, 219, 226], rain: 0, snow: 1, wind: 0.3 },
    frost: { ...CLEAR, clouds: 0.12, haze: 0.6, sun: 0.9, zenith: [150, 190, 236], horizon: [214, 222, 233] },
};
/** The light of a clear day. */
const SUNLIGHT = 7000;
const SKYLIGHT = 1600;
const AMBIENT = 260;
/** Seconds of game time in which most of a change of weather has come. */
const EASE = 4;

/** Meters along a side of the block of rain around the camera, and streaks in it. */
const BLOCK = 60;
const STREAKS = 5000;
/** Meters from what the camera looks at at which rain begins to thin out, and from which none is seen. */
const SEEN = 260;
const UNSEEN = 480;
/** m/s that rain and snow fall. */
const RAIN_SPEED = 13;
const SNOW_SPEED = 1.7;

export const WeatherLook = {
    create: () => ({
        /** what is shown now, or null before the first frame */
        now: null as Look | null,
        /** the game's time at the last frame */
        at: 0,
        /** what was last sent to the sky and lights */
        sent: "",
        material: null as MaterialHandle | null,
        mesh: null as MeshHandle | null,
        /** the block of rain; 0 when none is drawn */
        entity: 0,
        /** how far what falls has come, in blocks: across, down */
        across: 0,
        down: 0,
    }),
};

/** Blend two looks, all their numbers and colors. */
export function blend(a: Look, b: Look, t: number): Look {
    const mix = (x: number, y: number) => (t >= 1 ? y : x + (y - x) * t);
    const out = {} as Record<keyof Look, number | Rgb>;
    for (const key of Object.keys(b) as (keyof Look)[]) {
        const [x, y] = [a[key], b[key]];
        out[key] = typeof x === "number" ? mix(x, y as number) : (x.map((v, i) => mix(v, (y as Rgb)[i]!)) as unknown as Rgb);
    }
    return out as unknown as Look;
}

const hex = ([r, g, b]: Rgb) => (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);

/**
 * Rain or snow: thin cards at random places in a block, which goes with the camera while each streak wraps round in it,
 * so that they seem to fall through the world. A vertex's place is its streak's, from -0.5 to 0.5; uv says which corner it is.
 */
const fallLayout = materialLayout(
    d.struct({
        /** the camera, and what has fallen so far, in blocks */
        eye: d.vec3f,
        across: d.f32,
        down: d.f32,
        /** 0 for rain, 1 for snow, and how much of it there is */
        snow: d.f32,
        amount: d.f32,
        /** meters it goes sideways for each it falls */
        slant: d.f32,
        /** how light the sky behind it is */
        light: d.f32,
    }),
    /** one number to each streak, 0 to 1, that sets it apart from the others */
    { own: { type: "attribute", element: d.f32 } },
);

export const FallMaterial = materialType({
    name: "Fall",
    layout: fallLayout,
    defaults: { eye: d.vec3f(0), across: 0, down: 0, snow: 0, amount: 0, slant: 0, light: 1 },
    fragmentInputs: { uv: true },
    varyings: { seen: d.f32 },
    vertex: (input) => {
        "use gpu";
        const p = input.parameters;
        const own = fallLayout.$.own[input.vidx];
        const time = p.down * 40;
        // Flakes drift about as they come down.
        const sway = d.vec3f(std.sin(own * 91 + time), 0, std.cos(own * 57 + time * 0.8)).mul(0.012 * p.snow);
        const fallen = input.localPos.add(d.vec3f(p.across, -p.down * (0.85 + 0.3 * own), 0)).add(sway);
        const at = std.fract(fallen.sub(p.eye.div(BLOCK))).sub(d.vec3f(0.5));
        const from = at.mul(BLOCK);
        const distance = std.length(from);
        // Along the way it falls, and as wide as it is seen from the camera.
        const fall = std.normalize(d.vec3f(p.slant, -1, 0));
        const look = from.div(std.max(distance, 0.01));
        const side = std.normalize(std.cross(fall, look).add(d.vec3f(0.0001, 0, 0.0001)));
        const upright = std.normalize(std.cross(look, side));
        // Meters to a pixel at this distance. A card thinner than two of them would miss most pixel centers, and show as dots.
        const pixel = (2 * distance) / (engineLayout.$.view.clipFromView.columns[1].y * engineLayout.$.view.resolution.y);
        const width = std.max(std.mix(0.014, 0.1, p.snow), pixel * std.mix(2.2, 3, p.snow));
        const along = std.mix(fall.mul(0.9 + own * 0.7), upright.mul(width), p.snow);
        // The last of them only fall when it is at its hardest; near the eye and at the edge of the block they fade.
        const seen = std.smoothstep(1.5, 5, distance) * (1 - std.smoothstep(BLOCK * 0.36, BLOCK * 0.5, distance));
        // Those that can't be seen shrink to nothing, so that no pixels are spent on them.
        const falls = std.step(own, p.amount) * std.step(0.004, seen);
        const place = p.eye.add(from).add(side.mul((input.uv.x - 0.5) * width * falls)).add(along.mul((input.uv.y - 0.5) * falls));
        return { world: d.vec4f(place, 1), worldNormal: input.worldNormal, seen };
    },
    fragment: (ctx) => {
        "use gpu";
        const p = ctx.parameters;
        const x = ctx.uv.x * 2 - 1;
        const y = ctx.uv.y * 2 - 1;
        const flake = 1 - std.smoothstep(0.35, 1, x * x + y * y);
        // Nothing beyond the card's edge: with several samples to a pixel, the center it is shaded at can lie outside the card.
        // There x and y are more than 1, by far on a thin one, and without the limit the streak would take light away.
        const streak = std.max(1 - x * x, 0) * std.max(1 - y * y, 0);
        const color = std.mix(d.vec3f(0.62, 0.68, 0.75), d.vec3f(0.93, 0.95, 0.98), p.snow).mul(p.light);
        return d.vec4f(color, std.mix(streak * 0.4, flake * 0.9, p.snow) * ctx.seen);
    },
});

/** The mesh of streaks, four vertices each. */
export function streakMesh(count: number): { vertices: Float32Array; indices: Uint32Array; own: Float32Array } {
    const random = mulberry32(0x5a17);
    const vertices = new Float32Array(count * 4 * 8);
    const indices = new Uint32Array(count * 6);
    const own = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
        const at = [random() - 0.5, random() - 0.5, random() - 0.5] as const;
        const luck = random();
        for (const [k, [u, v]] of ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).entries()) {
            vertices.set([...at, u, 0, 1, 0, v], (i * 4 + k) * 8);
            own[i * 4 + k] = luck;
        }
        indices.set([0, 1, 2, 0, 2, 3].map((k) => i * 4 + k), i * 6);
    }
    return { vertices, indices, own };
}

/** What the weather looks like now: over the main menu, and without weather, a clear day. */
const lookOf = (world: World, weather: WeatherKind | null): Look => (weather && world.resource(Scenery).month === null ? WEATHER_LOOKS[weather] : CLEAR);

/** Give sun, sky and clouds the look of the weather, when it has changed. */
function lightUp(world: World, look: Look): void {
    const state = world.resource(WeatherLook);
    const { sun, fill, sky } = world.resource(Lights);
    if (!sky) return;
    const [zenith, horizon, cloud] = [hex(look.zenith), hex(look.horizon), hex(look.cloud)];
    const round = (v: number) => Math.round(v * 200) / 200;
    const values = [look.clouds, look.thick, look.haze, look.sun, look.sky].map(round);
    const key = [...values, zenith, horizon, cloud].join();
    if (key === state.sent) return;
    state.sent = key;
    const [clouds, thick, haze, sunny, light] = values as [number, number, number, number, number];
    const skies = world.storage(Sky);
    skies.cloudCoverage.set(sky, clouds);
    skies.cloudDensity.set(sky, thick);
    skies.hazeDensity.set(sky, haze);
    skies.zenith.set(sky, zenith);
    skies.horizon.set(sky, horizon);
    skies.cloudColor.set(sky, cloud);
    const lights = world.storage(DirectionalLight);
    lights.illuminance.set(sun, SUNLIGHT * sunny);
    lights.illuminance.set(fill, SKYLIGHT * light);
    world.resource(GlobalAmbientLight).brightness = AMBIENT * light;
}

/** Let rain and snow fall around the camera, where it is close enough to the ground to see them. */
function letFall(world: World, look: Look, running: boolean): void {
    const state = world.resource(WeatherLook);
    if (!state.entity || !state.material) return;
    const camera = world.resource(RtsCamera);
    const near = Math.max(0, Math.min(1, (UNSEEN - camera.shownDistance) / (UNSEEN - SEEN)));
    const snow = look.snow > look.rain;
    const amount = Math.max(look.snow, look.rain) * near;
    const at = world.storage(Transform).translation;
    if (amount < 0.01) {
        // Out of every view, where it costs nothing.
        at.set(state.entity, 0, -10_000, 0);
        return;
    }
    // On real time, as the wind is, but it stands still with the game.
    const time = running ? Math.min(world.time.deltaTime, 0.1) : 0;
    const fell = (time * (snow ? SNOW_SPEED : RAIN_SPEED)) / BLOCK;
    state.down += fell;
    state.across += fell * look.wind;
    const eye: [number, number, number] = [at.x.get(camera.camera), at.y.get(camera.camera), at.z.get(camera.camera)];
    at.set(state.entity, ...eye);
    world.resource(FallMaterial).update(state.material, { eye: d.vec3f(...eye), across: state.across, down: state.down, snow: snow ? 1 : 0, amount, slant: look.wind, light: 0.45 + 0.5 * look.sky });
}

export const WeatherLookPlugin: Plugin = {
    name: "WeatherLook",
    dependencies: [MaterialPlugin(FallMaterial)],
    initialize(world) {
        // Checks that only look at the panels do without.
        if (lightDrawing()) return;
        const state = world.resource(WeatherLook);
        // Made at the start, so that its pipelines compile with the rest rather than when the first drop falls.
        state.material = world.resource(FallMaterial).add({ eye: d.vec3f(0), across: 0, down: 0, snow: 0, amount: 0, slant: 0, light: 1 }, { alphaMode: AlphaMode.Blend, cullMode: "none" });
        const { own, ...mesh } = streakMesh(STREAKS);
        state.mesh = world.resource(Meshes).add({ name: "rain", ...mesh, attributes: { own: { element: d.f32, data: own } } });
        state.entity = world.create();
        world.add(state.entity, Transform, { translation: [0, -10_000, 0], scale: [BLOCK, BLOCK, BLOCK] });
        world.add(state.entity, MeshInstance, { mesh: state.mesh });
        world.add(state.entity, MeshMaterial, state.material);
        world.add(state.entity, NotShadowCaster);
    },
    systems: [
        {
            name: "WeatherLook/Update",
            update(world) {
                const state = world.resource(WeatherLook);
                const { time, running, weather } = look(world, "moment")!;
                const wanted = lookOf(world, weather);
                const passed = time - state.at;
                state.at = time;
                // A new look at once at the start, and after a jump in time.
                const t = state.now === null || passed > 10 * EASE || weather === null ? 1 : 1 - Math.exp(-passed / EASE);
                if (t > 0) state.now = t >= 0.999 ? wanted : blend(state.now!, wanted, t);
                lightUp(world, state.now!);
                letFall(world, state.now!, running);
            },
        },
    ],
};
