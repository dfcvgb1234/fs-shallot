import type { Vehicle } from "../vehicles";
import { Structure } from "./structure";

/** Permanent workers stay until they are dismissed; seasonal ones for a term, at a higher wage. */
export type WorkerKind = "permanent" | "seasonal";

/** Somebody who drives machines for a wage, and lives in one of the farm's houses (see `src/workers`). */
export interface FarmWorker {
    id: number;
    name: string;
    kind: WorkerKind;
    /** seconds of game time at which a seasonal worker's term is over; null for permanent ones */
    until: number | null;
    /** seconds of game time up to which wages are reckoned, and the euros of them not paid yet */
    reckoned: number;
    owed: number;
    /** since when there wasn't enough money to pay, or null */
    unpaidSince: number | null;
    /** goes as soon as the machine is parked and the wage paid */
    leaving: boolean;
    /** the machine out with this worker, or null */
    vehicle: Vehicle | null;
}

/** Work that a cabin hires seasonal workers for. */
export type SeasonalStep = "cultivating" | "sowing" | "treating" | "harvesting";

/** A building that workers live in. */
export abstract class Housing extends Structure {
    /** how many workers it has room for */
    abstract readonly beds: number;
    /** whether permanent workers won't live in it */
    readonly seasonalOnly: boolean = false;
    readonly residents: FarmWorker[] = [];
    /** how many workers to have in it while there is work of each kind; only a cabin hires by itself */
    readonly wanted: Record<SeasonalStep, number> | null = null;
}
