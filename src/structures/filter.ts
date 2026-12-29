import { Harvester, Implement, SHOP, type Vehicle, type VehicleCategory } from "../vehicles";
import type { Parking } from "./parking";

/** What may be kept in a bay: names of models, or null for anything. */
export type BayFilter = ReadonlySet<string> | null;

/** A kind of vehicle or implement for sale. */
export type Model = new () => Vehicle;

/** One line of the choice of what a bay is for: a group, a category in it, or one of its models. */
export interface FilterNode {
    label: string;
    /** names of the models it stands for */
    models: string[];
    children: FilterNode[];
}

/** What the machines of a category are called together. */
export const PLURALS: Record<VehicleCategory, string> = {
    harvester: "Combines",
    tractor: "Tractors",
    truck: "Trucks",
    trailer: "Trailers",
    drill: "Seeders",
    header: "Headers",
    plough: "Ploughs",
    cultivator: "Stubble cultivators",
    "disc-harrow": "Disc harrows",
    seedbed: "Seedbed cultivators",
    spreader: "Fertilizer spreaders",
    sprayer: "Field sprayers",
    "self-propelled": "Self-propelled sprayers",
    mower: "Mowers",
    baler: "Balers",
    "bale-trailer": "Bale trailers",
    tanker: "Tankers",
    "livestock-trailer": "Livestock trailers",
    "water-tanker": "Water tankers",
    "feed-mixer": "Feed mixer wagons",
    "straw-blower": "Straw blowers",
    "manure-spreader": "Manure spreaders",
};

const FOR_SALE = SHOP.map((Type) => new Type());

/** The kind of machine that goes by a name. */
export function modelNamed(name: string): Model {
    const Type = SHOP[FOR_SALE.findIndex((v) => v.model === name)];
    if (!Type) throw new Error(`no machine is called "${name}"`);
    return Type;
}

/** Where each category goes in the tree, in its order there. */
const GROUPS: Record<VehicleCategory, "Vehicles" | "Implements"> = {
    harvester: "Vehicles",
    tractor: "Vehicles",
    truck: "Vehicles",
    "self-propelled": "Vehicles",
    trailer: "Implements",
    drill: "Implements",
    plough: "Implements",
    cultivator: "Implements",
    "disc-harrow": "Implements",
    seedbed: "Implements",
    spreader: "Implements",
    sprayer: "Implements",
    mower: "Implements",
    baler: "Implements",
    "water-tanker": "Implements",
    "bale-trailer": "Implements",
    tanker: "Implements",
    "livestock-trailer": "Implements",
    "feed-mixer": "Implements",
    "straw-blower": "Implements",
    "manure-spreader": "Implements",
    header: "Implements",
};

/** The categories with something for sale, each with its models from small to large. */
export const CATEGORIES = (Object.keys(GROUPS) as VehicleCategory[])
    .map((category) => ({
        category,
        label: PLURALS[category],
        group: GROUPS[category],
        Models: SHOP.filter((_, i) => FOR_SALE[i]!.category === category) as readonly Model[],
        /** the models' names */
        models: FOR_SALE.filter((v) => v.category === category).map((v) => v.model as string),
    }))
    .filter(({ models }) => models.length > 0);

function group(label: "Vehicles" | "Implements"): FilterNode {
    const children = CATEGORIES.filter((c) => c.group === label).map(
        // A category's models are told apart only where there are several.
        ({ label, models }): FilterNode => ({ label, models, children: models.length > 1 ? models.map((model) => ({ label: model, models: [model], children: [] })) : [] }),
    );
    return { label, models: children.flatMap((c) => c.models), children };
}

/** Everything a bay can be set to, from broad to narrow. */
export const FILTER_TREE: readonly FilterNode[] = [group("Vehicles"), group("Implements")];

/** Whether a filter lets a model in. */
export const accepts = (filter: BayFilter, model: string): boolean => filter === null || filter.has(model);

/** Whether a machine is small enough for a bay, drawbar and a header that stays on included. */
export function fitsIn(parking: Parking, vehicle: Vehicle): boolean {
    const width = vehicle instanceof Harvester && !vehicle.detachable ? Math.max(vehicle.width, vehicle.harvestWidth) : vehicle.width;
    const back = (vehicle instanceof Harvester && !vehicle.detachable ? vehicle.reach : vehicle.length) / 2;
    const front = vehicle instanceof Implement ? Math.max(back, vehicle.drawbar[2]) : back;
    return width + 0.5 <= parking.bayWidth && Math.max(back, front) + 0.1 <= parking.depth / 2 && vehicle.height + 0.2 <= parking.clearHeight;
}

/** Names of the models for sale that are small enough for a parking's bays. */
export const modelsFor = (parking: Parking): string[] => FOR_SALE.filter((v) => fitsIn(parking, v)).map((v) => v.model);

/** How many models a bay is open to: the fewer, the more it is meant for the ones it takes. */
export const breadth = (parking: Parking, bay: number): number =>
    modelsFor(parking).filter((model) => accepts(parking.filters[bay]!, model)).length;

/** A filter with every model of a node let in, or kept out. */
export function withNode(filter: BayFilter, node: FilterNode, on: boolean): BayFilter {
    const all = FOR_SALE.map((v) => v.model);
    const models = new Set(filter ?? all);
    for (const model of node.models) if (on) models.add(model);
    else models.delete(model);
    return all.every((model) => models.has(model)) ? null : models;
}

/** How much of a node a filter lets in. */
export function nodeState(filter: BayFilter, node: FilterNode): "all" | "some" | "none" {
    const count = node.models.filter((model) => accepts(filter, model)).length;
    return count === 0 ? "none" : count === node.models.length ? "all" : "some";
}

/** What a filter lets in, in as few words as say it: "Vehicles", "Tractors, Seeders". */
export function filterText(filter: BayFilter): string {
    if (filter === null) return "Anything";
    const name = (node: FilterNode): string[] => {
        const state = nodeState(filter, node);
        return state === "all" ? [node.label] : state === "none" ? [] : node.children.flatMap(name);
    };
    return FILTER_TREE.flatMap(name).join(", ") || "Nothing";
}
