import { Harvester, Support, Tractor, Truck } from "./categories";

/**
 * Concrete vehicle models. A new vehicle is a class here that extends its category and overrides only
 * the values that differ from the category's standard ones; add it to VEHICLE_MODELS to list it.
 */

export class CombineHarvester extends Harvester {
    readonly model = "Combine harvester";
}

/** A smaller, older combine: narrower header, smaller tank. */
export class CompactCombine extends Harvester {
    readonly model = "Compact combine";
    override readonly harvestWidth = 4.5;
    override readonly grainTankCapacity = 5500;
    override readonly workingSpeed = 3.2;
    override readonly length = 7;
    override readonly color: [number, number, number] = [0.2, 0.45, 0.2];
}

export class UtilityTractor extends Tractor {
    readonly model = "Utility tractor";
}

export class GrainTruck extends Truck {
    readonly model = "Grain truck";
}

/** Brings diesel to machines working in the field. */
export class FuelBowser extends Support {
    readonly model = "Fuel bowser";
    override readonly color: [number, number, number] = [0.9, 0.62, 0.1];
}

/** Every vehicle model, for menus and lookups. */
export const VEHICLE_MODELS = [CombineHarvester, CompactCombine, UtilityTractor, GrainTruck, FuelBowser] as const;
