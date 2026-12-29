import type { World } from "@dylanebert/shallot";
import { Areas } from "../areas";
import { Bales } from "../bales";
import { Barriers } from "../barriers";
import { Countryside } from "../countryside";
import { Land } from "../countryside/land";
import { Clock } from "../economy/clock";
import { Fields } from "../fields";
import { Irrigating } from "../fields/irrigation";
import { Treating } from "../fields/treatment";
import { Haul } from "../haul";
import { GoodsHaul } from "../haul/goods-jobs";
import { Intake } from "../planning/intake";
import { Roads } from "../roads";
import { RoadGraph } from "../roads/graph";
import { Compartment, LoadingPlace, STRUCTURE_TYPES, Structures } from "../structures";
import { GoodTrade } from "../structures/market";
import { Terrain } from "../terrain";
import { Vegetation } from "../vegetation";
import { Planted } from "../vegetation/planted";
import { Bucket, Driving, Flow, Hold, TippingBed, VEHICLE_MODELS, Vehicles } from "../vehicles";
import { Weather } from "../weather";

/**
 * What the page keeps a copy of, to draw it and to tell at once how something new would fit: the same objects of the
 * same classes, in a world of its own. ./copy finds what changed of them, and ../protocol/copy makes it so there. The
 * heights and the cover of the ground go apart from these, a piece at a time.
 */

type Resource<T extends object = object> = { create(): T };
const part = <T extends object>(resource: Resource<T>, ...keys: (keyof T & string)[]) => ({ resource, keys }) as { resource: Resource; keys: readonly string[] };

/** What is copied of each resource, and all that hangs from it. Lookups and how far the rules are with something are left out. */
export const COPIED = [
    part(Clock, "elapsed", "speed", "paused", "delta", "rest", "running", "stepCost"),
    part(Driving, "run"),
    part(Terrain, "settings", "version", "laid", "shape", "settled", "edited"),
    part(Vehicles, "list", "nextId"),
    part(Structures, "list", "nextId", "version"),
    part(Fields, "list", "nextId", "version"),
    part(Roads, "graph", "version"),
    part(Areas, "list", "nextId", "version"),
    part(Barriers, "list", "nextId", "version", "built"),
    part(Bales, "onFields", "version"),
    part(Land, "plots", "neighbours", "enforced", "version"),
    part(Countryside, "version", "start", "starts"),
    part(Planted, "list", "planned", "nextId", "version", "placed"),
    part(Vegetation, "settings", "cleared", "clearedOn", "restored"),
    part(Intake, "sandbox", "structures", "fields", "areas", "barriers", "gates", "roads", "cleared"),
    part(Weather, "on", "forced", "snow", "version"),
    part(Haul, "jobs"),
    part(GoodsHaul, "jobs"),
    part(Irrigating, "jobs"),
    part(Treating, "jobs"),
];

/** The classes of all that is copied, but for plain objects, arrays and maps. The two sides know them by their place here, as they may each call them something else. */
export const CLASSES: readonly (new (...args: never[]) => object)[] = [Object, Array, Map, ...VEHICLE_MODELS, ...STRUCTURE_TYPES, Compartment, LoadingPlace, Bucket, TippingBed, Hold, Flow, GoodTrade, RoadGraph] as never;

/** Lists that nobody adds to or changes once they are made, and large ones: another list takes their place. */
export const FIXED: ReadonlySet<string> = new Set(["path", "points"]);

export const rootsOf = (world: World): Record<string, unknown>[] => COPIED.map(({ resource }) => world.resource(resource) as Record<string, unknown>);
