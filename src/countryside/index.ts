import type { Plugin, World } from "@dylanebert/shallot";
import { isBaleGood } from "../bales/stack";
import { isGrain } from "../fields/crop-types";
import { GOODS, MARKET_GOODS } from "../goods";
import { center, type Point2 } from "../fields/geometry";
import { STARTING_MONEY } from "../economy/prices";
import { Roads, RoadsPlugin } from "../roads";
import { addStructure, Market, Structures, StructuresPlugin } from "../structures";
import { type Heightmap, Terrain } from "../terrain";
import { mulberry32 } from "../terrain/noise";
import { Intake } from "../planning/intake";
import { type Layout, layOut } from "./layout";
import { dropContracts } from "../contracts/state";
import { Auctions } from "./auction";
import { firstPlot, Land, type Plot } from "./land";
import { dropNeighbours, NeighboursPlugin, plantNeighbours, settle } from "./neighbours";
import { buildRoads } from "./roads";

/** The roads and markets a map comes with. */
export const Countryside = {
    create: () => ({
        /** whether maps get any: the game turns it on, and a check that wants bare ground leaves it off */
        enabled: false,
        layout: null as Layout | null,
        /** the map `layout` is of */
        key: "",
        /** the map being laid out, or "" */
        pending: "",
        worker: null as Worker | null,
        /** a finished layout for the next frame to put on the map */
        ready: null as { key: string; layout: Layout } | null,
        /** bumped when a layout is put on the map */
        version: 0,
        /** where a new game starts, or null for the first gentle ground from the middle, and how often that was chosen */
        start: null as Point2 | null,
        starts: 0,
    }),
};

/** What comes with the map is numbered from here. */
const PUBLIC_IDS = 1_000_000;

/** Whether markets can be built: they come with the map, unless it is one without, or the sandbox. */
export function buildsMarkets(world: World): boolean {
    const { enabled, layout } = world.resource(Countryside);
    return world.resource(Intake).sandbox || !enabled || layout?.markets.length === 0;
}

/** Which land a map is: the surfaces' heights only color it. */
const keyOf = ({ settings }: Heightmap) => JSON.stringify({ ...settings, beachHeight: 0, rockLine: 0, snowLine: 0 });

/** Whether the map there is has its roads and markets, or gets none. */
export function settled(world: World): boolean {
    const { enabled, key } = world.resource(Countryside);
    const { map } = world.resource(Terrain);
    return !enabled || (map !== null && key === keyOf(map));
}

/** Whether nothing of the map is still being made, its roads and markets included. */
export function landMade(world: World): boolean {
    const { pendingAt, inFlight, ready } = world.resource(Terrain);
    return pendingAt < 0 && !inFlight && !ready && settled(world);
}

/** Take what came with the last map off it: none of it belongs on another. */
function clear(world: World): void {
    const { graph } = world.resource(Roads);
    for (const [id, road] of [...graph.roads]) if (road.public) graph.deleteRoad(id);
    const structures = world.resource(Structures);
    structures.list = structures.list.filter((s) => !s.public);
    dropNeighbours(world);
    dropContracts(world);
    const land = world.resource(Land);
    Object.assign(land, { plots: [], neighbours: [] });
    land.version++;
    Object.assign(world.resource(Auctions), { ...Auctions.create(), version: world.resource(Auctions).version + 1 });
}

/** Choose where the game starts: the camera goes there. */
export function startFrom(world: World, start: Point2 | null): void {
    const state = world.resource(Countryside);
    state.start = start;
    state.starts++;
}

/** Put a layout on the map in place of the last one. */
function apply(world: World, key: string, layout: Layout): void {
    clear(world);
    const state = world.resource(Countryside);
    const { graph } = world.resource(Roads);
    const structures = world.resource(Structures);
    buildRoads(graph, layout.roads);
    graph.version++;
    const random = mulberry32(world.resource(Terrain).map!.settings.seed + 11);
    for (const { name, position, heading, pays } of layout.markets) {
        const market = addStructure(world, "market", position, heading) as Market;
        // Their numbers are out of the way: the player's first silo is still Silo 1.
        structures.nextId--;
        market.id = PUBLIC_IDS + layout.markets.findIndex((site) => site.name === name);
        market.public = true;
        market.name = name;
        for (const good of MARKET_GOODS) {
            // Who pays well for the corn straw is cut from has a use for the straw, and for hay.
            const share = isGrain(good) ? pays[good] : isBaleGood(good) ? pays.wheat : 0.8 + random() * 0.4;
            market.trade[good].base = GOODS[good].price * share;
        }
    }
    Object.assign(state, { layout, key, pending: "", ready: null });
    state.version++;
    const land = world.resource(Land);
    // On a map too broken up for any roads there is no land to buy either: build where you like.
    const enforced = !world.resource(Intake).sandbox && layout.parcels.length > 0;
    const plots = layout.parcels.map((parcel): Plot => ({ ...parcel, owner: null }));
    const start: Point2 = layout.markets[0]?.drive[0] ?? [0, 0];
    const budget = STARTING_MONEY * 0.3;
    const neighbours = enforced ? settle(plots, start, budget, mulberry32(world.resource(Terrain).map!.settings.seed + 5)) : [];
    Object.assign(land, { plots, neighbours, enforced, fresh: enforced });
    land.version++;
    const first = firstPlot(plots, start, budget);
    const from = first ? center(first.points) : start;
    plantNeighbours(world, from);
    if (world.resource(Intake).sandbox) return;
    startFrom(world, layout.markets.length > 0 ? from : null);
}

function startWorker(world: World): Worker | null {
    if (typeof Worker === "undefined" || typeof window === "undefined") return null;
    const state = world.resource(Countryside);
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<{ key: string; layout: Layout }>) => {
        if (data.key === state.pending) state.ready = data;
    };
    worker.onerror = (event) => {
        console.error("countryside worker failed; laying out on the main thread from now on", event.message);
        state.worker = null;
        state.pending = "";
    };
    world.own({ destroy: () => worker.terminate() });
    return worker;
}

export const CountrysidePlugin: Plugin = {
    name: "Countryside",
    dependencies: [RoadsPlugin, StructuresPlugin, NeighboursPlugin],
    initialize(world) {
        world.resource(Countryside).worker = startWorker(world);
    },
    systems: [
        {
            name: "Countryside/LayOut",
            update(world) {
                const state = world.resource(Countryside);
                const { map } = world.resource(Terrain);
                if (!state.enabled || !map) return;
                const key = keyOf(map);
                if (key === state.key) return;
                if (state.ready?.key === key) return apply(world, key, state.ready.layout);
                if (state.pending === key) return;
                state.pending = key;
                clear(world);
                if (state.worker) state.worker.postMessage({ key, map });
                else apply(world, key, layOut(map));
            },
        },
    ],
};
