import type { World } from "@dylanebert/shallot";
import { AnimalClock } from "../animals";
import { Areas } from "../areas";
import { Bales } from "../bales";
import { Barriers } from "../barriers";
import { Contracts } from "../contracts/state";
import { Countryside } from "../countryside";
import { Auctions } from "../countryside/auction";
import { Land } from "../countryside/land";
import { Neighbours } from "../countryside/neighbours";
import { Clock } from "../economy/clock";
import { Difficulty } from "../economy/difficulty";
import { Loans } from "../economy/loans";
import { Trade } from "../economy/market";
import { Money } from "../economy/money";
import { Fields } from "../fields";
import { Automation } from "../fields/automation";
import { Baling } from "../fields/baling";
import { Harvest } from "../fields/harvest";
import { HeaderTrips } from "../fields/header-trip";
import { Irrigating } from "../fields/irrigation";
import { Mowing } from "../fields/mowing";
import { Rotations } from "../fields/rotation";
import { Sowing } from "../fields/sowing";
import { Sprinkling } from "../fields/sprinkling";
import { Tilling } from "../fields/tillage";
import { Treating } from "../fields/treatment";
import { Haul } from "../haul";
import { BaleHaul } from "../haul/bales";
import { GoodsHaul } from "../haul/goods-jobs";
import { Loading } from "../haul/loading";
import { Planning } from "../planning";
import { Intake } from "../planning/intake";
import { Moves } from "../relocate";
import { Roads } from "../roads";
import { RoadGraph } from "../roads/graph";
import { Compartment, LoadingPlace, STRUCTURE_TYPES, Structures } from "../structures";
import { GoodTrade } from "../structures/market";
import { Terrain } from "../terrain";
import { Vegetation } from "../vegetation";
import { Planted } from "../vegetation/planted";
import { Bucket, Driving, Flow, Hold, TippingBed, VEHICLE_MODELS, Vehicles } from "../vehicles";
import { Weather } from "../weather";
import { Moisture } from "../weather/moisture";
import { Workers } from "../workers";
import { Chance } from "./chance";

/**
 * What a saved farm is made of. ./save writes it down and puts it back. Whatever the rules keep has to be here, in one
 * list or the other: ./save.test.ts fails when something is in neither.
 */

/**
 * Goes up by one whenever a farm that was saved before would go wrong: a key or a class that is gone or means something
 * else, or a job that has another shape. Those farms can't be opened any more. What is new needs no other number: it is
 * then as in a new game, or a new machine.
 */
export const SAVE_FORMAT = 1;

type Resource = { create(): object };
const part = <T extends object>(resource: { create(): T }, ...without: (keyof T & string)[]) => ({ resource: resource as Resource, without: without as readonly string[] });

/**
 * What is saved, by the name it is declared by, and which keys of it are not: those that are worked out again, belong to
 * the page or this computer, or that the rules fill in as they start. What is a function is left out anyway.
 *
 * In this order: buildings and machines first, as nearly all else points to them.
 */
export const SAVED = {
    Structures: part(Structures),
    Vehicles: part(Vehicles),
    Fields: part(Fields, "places", "stats", "noise", "noiseSeed"),
    Clock: part(Clock, "skip", "delta", "running", "budget", "stepCost", "pace"),
    Chance: part(Chance),
    Difficulty: part(Difficulty),
    Money: part(Money),
    Loans: part(Loans),
    Trade: part(Trade),
    Weather: part(Weather),
    Moisture: part(Moisture),
    // The ground itself goes apart (see `Ground` in ./save), and the plan is closed when a farm is opened.
    Terrain: part(Terrain, "map", "pendingAt", "generateMs", "touched", "moved", "worker", "inFlight", "nextId", "ready", "base", "offsets", "shown", "planned"),
    // Drawn on the ground again.
    Roads: part(Roads, "drawn", "drawnFor"),
    Areas: part(Areas, "stale", "terrainVersion"),
    Barriers: part(Barriers),
    Countryside: part(Countryside, "pending", "worker", "ready"),
    Land: part(Land),
    Neighbours: part(Neighbours),
    Auctions: part(Auctions, "live", "held", "looked"),
    Contracts: part(Contracts),
    Rotations: part(Rotations),
    Automation: part(Automation, "round"),
    Harvest: part(Harvest),
    HeaderTrips: part(HeaderTrips),
    Sowing: part(Sowing),
    Tilling: part(Tilling),
    Treating: part(Treating),
    Irrigating: part(Irrigating),
    Sprinkling: part(Sprinkling),
    Mowing: part(Mowing),
    Baling: part(Baling),
    Bales: part(Bales),
    Haul: part(Haul),
    GoodsHaul: part(GoodsHaul),
    BaleHaul: part(BaleHaul),
    Loading: part(Loading),
    Moves: part(Moves),
    AnimalClock: part(AnimalClock),
    Workers: part(Workers),
    Planning: part(Planning, "active", "remaining", "draft", "jobsFor", "jobs", "jobsAt", "pricedJobs", "checkedFor", "roadsFor", "shape"),
    // What is in the plan is told to the tools again.
    Intake: part(Intake, "take", "structures", "fields", "areas", "barriers", "gates", "roads", "cleared"),
    Vegetation: part(Vegetation, "mask", "maskFor", "obstacles", "obstaclesFor", "builtFor"),
    Planted: part(Planted, "planned"),
    Driving: part(Driving, "on"),
};
export type SavedPart = keyof typeof SAVED;

/** What the rules keep and no save has, by the name it is declared by, and why. */
export const NOT_SAVED: Readonly<Record<string, string>> = {
    Ground: "its cover is saved with the heights, and the rest is drawn again",
    // What each part of the rules adds as it starts.
    VehicleJobs: "what goes on with each kind of work",
    TakingUp: "what takes up each kind of work",
    FieldWorks: "how each kind of work is shared",
    KeptGoods: "who keeps some of a good",
    GoodsRequests: "who asks for goods",
    Loads: "who asks for a loader",
    DockUsers: "who stands at a dock",
    // Looked up again when it is asked for.
    Kept: "finished buildings of a kind",
    FloorGrid: "buildings by where they are",
    Floors: "the floors machines drive on",
    LastTick: "where machines were a tick ago, to draw them in between",
    Refills: "those of the jobs, which are saved",
    Counting: "sums of goods while they are being asked for",
    Surveys: "what the soil of a plot is like",
    Samples: "how many plots had their soil sampled at the last look",
    Measured: "the shape of the field a panel is about",
    Reached: "the fields sprinklers reach",
    // Over in a moment.
    Shaping: "a stroke of a terrain tool, during which nothing is saved",
    Replies: "answers to who looks for a mistake",
};

export const savedPart = (world: World, name: SavedPart): object => world.resource(SAVED[name].resource);

type Class = new (...args: never[]) => object;

/** The classes in what is saved, by a name that stays the same: that of a class itself is another once the game is built. */
export const CLASS_NAMES: readonly (readonly [name: string, type: Class])[] = [
    ...VEHICLE_MODELS.map((Model) => [new Model().model, Model] as const),
    ...STRUCTURE_TYPES.map((Type) => [new Type().kind, Type] as const),
    ["compartment", Compartment],
    ["loading-place", LoadingPlace],
    ["bucket", Bucket],
    ["bed", TippingBed],
    ["hold", Hold],
    ["flow", Flow],
    ["trade", GoodTrade],
    ["road-network", RoadGraph],
];

/** Those that need what they are part of, and are only ever made with it. */
export const PARTS_OF_OTHERS: ReadonlySet<unknown> = new Set([TippingBed, Hold, GoodTrade]);
