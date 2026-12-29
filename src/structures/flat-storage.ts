import type { Color } from "../boxes";
import { type Grain, GRAINS } from "../fields/crop-types";
import type { Good } from "../goods";
import { Tractor } from "../vehicles/categories";
import { isLoader } from "../vehicles/loaders";
import { SHOP } from "../vehicles/models";
import type { Vehicle } from "../vehicles/vehicle";
import { Dock, GrainDock } from "./dock";
import { DREGS } from "./farm";
import { Parking } from "./parking";
import type { Store } from "./store";
import { gableRoof, type Structure, type StructurePart } from "./structure";

const CONCRETE: Color = [0.5, 0.48, 0.44];
const PANEL: Color = [0.6, 0.58, 0.54];
const SHEET: Color = [0.4, 0.46, 0.42];
const POST: Color = [0.33, 0.36, 0.39];
const ROOF: Color = [0.24, 0.26, 0.28];
const LINE: Color = [0.92, 0.9, 0.84];

/** Meters across the hall under the roof, and across the part of it that is a parking space. */
const HALL = 30;
const SPACE = 6;
/** Meters across what is left for grain, and from the hall's middle to that part's. */
const FLOOR = HALL - SPACE;
const FLOOR_X = -SPACE / 2;
/** Meters of paving at either end of the hall, where a vehicle is loaded in front of it. */
const PAVING = 3.5;
/** Meters up to the eaves, and to the top of the concrete the grain lies against. */
const EAVES = 6.5;
const CONCRETE_TOP = 3;

/** The machines that can load what lies in it: names of the models. */
const LOADERS = SHOP.map((Model) => new Model()).filter(isLoader).map((v) => v.model);

/** How many compartments it can be divided in, at most. */
export const MOST_COMPARTMENTS = 4;

/**
 * One compartment of a flat grain storage. It keeps to one grain as a silo does, and each has a place of its own to
 * back up to, but there is no grate: what is tipped lies on its floor at once.
 */
export class Compartment extends GrainDock implements Store {
    readonly kind = "flat-storage" as const;
    readonly label: string = "Flat grain storage";
    readonly goods: readonly Good[] = GRAINS;
    readonly depth: number = 16;
    width: number = FLOOR;
    /** the building it is part of */
    building = null as unknown as FlatStorage;

    /** liters it holds */
    capacity = 0;
    /** liters in it, and of which crop */
    grain = 0;
    crop: Grain = "wheat";
    /** liters of it that a loader has in its bucket: they still belong here, and come back if nobody takes them */
    lifted = 0;
    /** the only grain that may be brought, or null for the first that arrives */
    reserved: Grain | null = null;

    get room(): number {
        return Math.max(0, this.capacity - this.grain - this.lifted);
    }

    /** The crop it holds, or null while it is empty. */
    get holds(): Grain | null {
        return this.grain + this.lifted > DREGS ? this.crop : null;
    }

    accepts(crop: Grain): boolean {
        return this.holds ? this.holds === crop : this.reserved === null || this.reserved === crop;
    }

    protected take(liters: number, crop: Grain): void {
        this.grain += liters;
        this.crop = crop;
    }

    override receive(liters: number, crop: Grain): void {
        this.take(liters, crop);
    }

    stockOf(good: Good): number {
        return this.crop === good ? this.grain : 0;
    }

    totalOf(good: Good): number {
        return this.crop === good ? this.grain + this.lifted : 0;
    }

    capacityOf(good: Good): number {
        return this.accepts(good as Grain) ? this.capacity : 0;
    }

    spaceFor(good: Good): number {
        return this.accepts(good as Grain) ? this.room : 0;
    }

    putIn(good: Good, amount: number): number {
        const fits = Math.min(amount, this.spaceFor(good));
        if (fits > 0) this.take(fits, good as Grain);
        return fits;
    }

    takeOut(good: Good, amount: number): number {
        const there = Math.min(amount, this.stockOf(good));
        this.grain -= there;
        return there;
    }

    /** Take up to so much of what is in it up in a bucket. Returns how much that is. */
    lift(liters: number): number {
        const there = this.takeOut(this.crop, liters);
        this.lifted += there;
        return there;
    }

    /** Put back what is still in the bucket. */
    putBack(liters: number): void {
        this.lifted = Math.max(0, this.lifted - liters);
        this.grain += liters;
    }

    /** z where the heap begins: it lies against the back wall, and the more there is the further out it comes. */
    get face(): number {
        return -this.depth / 2 + 2 + (this.depth - 4) * Math.sqrt(Math.min(1, this.grain / this.capacity));
    }

    /** With its back over the floor, just inside the open front. */
    protected override get stopZ(): number {
        return this.depth / 2 - 1;
    }

    override get spot(): string {
        return "the compartment";
    }

    protected override clearX(side: number): number {
        return this.building.beside(side) - this.building.toLocal(...this.position)[0];
    }

    /** Its building draws it. */
    parts(): StructurePart[] {
        return [];
    }
}

/** Where a vehicle stands to be loaded, in front of one end of a flat grain storage. */
export class LoadingPlace extends Dock {
    readonly kind = "flat-storage" as const;
    readonly label: string = "Flat grain storage";
    readonly width = PAVING;
    readonly depth: number = 16;
    /** the building it is part of */
    building = null as unknown as FlatStorage;
    /** which end it is at: 1 to the building's left, −1 to its right */
    side = 1;

    protected get stopZ(): number {
        return this.depth / 2 + 0.6;
    }

    get spot(): string {
        return "the loading place";
    }

    protected override clearX(side: number): number {
        return this.building.beside(side) - this.building.toLocal(...this.position)[0];
    }

    parts(): StructurePart[] {
        return [];
    }
}

/**
 * A hall with a concrete floor that grain lies on, divided in one to four compartments of the same size, each for a
 * grain of its own. Vehicles tip straight onto the floor. To get it out again takes a wheel loader, or a tractor with a
 * front loader, for which there is a parking space at one end.
 *
 * The compartments and the places where vehicles are loaded are docks and stores of their own (see `sections`): the
 * building is what is placed, clicked on and drawn, and what the loader is kept in.
 */
export class FlatStorage extends Parking {
    readonly kind = "flat-storage" as const;
    readonly label = "Flat grain storage";
    readonly width = HALL + 2 * PAVING;
    readonly depth = 16;
    override readonly yard: number = 24;
    override readonly maxSlope: number = 2;
    readonly bayCount = 1;
    readonly bayWidth = SPACE;
    readonly clearHeight = 5;
    /** liters all its compartments hold together */
    readonly capacity = 500_000;

    private halls: Compartment[] = [];
    private readonly places: LoadingPlace[] = [1, -1].map((side) => Object.assign(new LoadingPlace(), { building: this, side }));

    constructor() {
        super();
        this.empty();
        // Any other tractor goes there when it is told to.
        this.filters = [new Set(LOADERS)];
        this.lay([{ crop: "wheat", grain: 0, reserved: null }]);
    }

    /** The compartments, from its right end to its parking space. */
    get compartments(): readonly Compartment[] {
        this.align();
        return this.halls;
    }

    /** Where vehicles are loaded: at either end. */
    get loadingPlaces(): readonly LoadingPlace[] {
        this.align();
        return this.places;
    }

    override get sections(): readonly Structure[] {
        this.align();
        return [...this.halls, ...this.places];
    }

    override get look(): number {
        return this.halls.length;
    }

    /** How far to a side a vehicle has to go to pass it, in its frame. */
    beside(side: number): number {
        return side * (this.width / 2 + 6.5);
    }

    /** Have its compartments and loading places stand where it does. */
    private align(): void {
        const { heading, floor, construction, id } = this;
        const each = FLOOR / this.halls.length;
        for (const [i, hall] of this.halls.entries()) {
            const name = this.halls.length > 1 ? `${this.name}, compartment ${i + 1}` : this.name;
            Object.assign(hall, { heading, floor, construction, id, name, position: this.toWorld(FLOOR_X - FLOOR / 2 + (i + 0.5) * each, 0) });
        }
        for (const place of this.places) Object.assign(place, { heading, floor, construction, id, name: this.name, position: this.toWorld((place.side * (HALL + PAVING)) / 2, 0) });
    }

    /** Make new compartments with this in them: one that a vehicle was on its way to isn't there any more. */
    private lay(contents: readonly Pick<Compartment, "crop" | "grain" | "reserved">[]): void {
        const each = { width: FLOOR / contents.length, capacity: this.capacity / contents.length, building: this };
        this.halls = contents.map((content) => Object.assign(new Compartment(), each, content));
    }

    /** What each grain in it, or kept room for, would need were it divided in so many: how many compartments for its liters, and how many with those kept for it. */
    private needs(count: number): { crop: Grain; grain: number; filled: number; kept: number }[] {
        const size = this.capacity / count;
        const crops = new Set(this.halls.flatMap(({ holds, reserved }) => holds ?? reserved ?? []));
        return [...crops].map((crop) => {
            const grain = this.halls.reduce((sum, hall) => sum + (hall.holds === crop ? hall.grain : 0), 0);
            return { crop, grain, filled: Math.ceil(grain / size - 1e-9), kept: this.halls.filter((hall) => hall.reserved === crop).length };
        });
    }

    /** Why what is in it doesn't go in so many compartments, for the player, or null. */
    fitProblem(count: number): string | null {
        const needs = this.needs(count);
        const filled = needs.reduce((sum, need) => sum + need.filled, 0);
        const plural = (n: number) => `${n} compartment${n === 1 ? "" : "s"} of that size`;
        if (filled > count) return `The grain in it takes up ${plural(filled)}`;
        const all = needs.reduce((sum, need) => sum + Math.max(need.filled, need.kept), 0);
        return all > count ? `It takes ${plural(all)} for the grain in it and what is kept free` : null;
    }

    /** Move the walls, and what lies between them. Returns false when it doesn't fit (see `fitProblem`). */
    divide(count: number): boolean {
        if (count < 1 || count > MOST_COMPARTMENTS || !Number.isInteger(count) || this.fitProblem(count)) return false;
        if (count === this.halls.length) return true;
        const size = this.capacity / count;
        const contents = this.needs(count).flatMap(({ crop, grain, filled, kept }) => {
            let left = grain;
            return Array.from({ length: Math.max(filled, kept) }, (_, i) => {
                const there = Math.min(left, size);
                left -= there;
                return { crop, grain: there, reserved: i < kept ? crop : null };
            });
        });
        while (contents.length < count) contents.push({ crop: "wheat", grain: 0, reserved: null });
        this.lay(contents);
        return true;
    }

    override bayName(): string {
        return "Parking space";
    }

    /** Only for what can work in it: big or small, nothing else has any business there. */
    override holds(i: number, vehicle: Vehicle): boolean {
        return (vehicle instanceof Tractor || isLoader(vehicle)) && super.holds(i, vehicle);
    }

    protected override bayX(): number {
        return (HALL - SPACE) / 2;
    }

    override bayAt(x: number, z: number): number {
        return this.contains(x, z) && Math.abs(this.toLocal(x, z)[0] - this.bayX()) <= SPACE / 2 ? 0 : -1;
    }

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const back = -d / 2;
        const parts: StructurePart[] = [
            // The floor, with the paving at both ends.
            { offset: [0, -1, 0], size: [w, 2, d], color: CONCRETE },
            // Sheet walls on concrete that the grain can lie against.
            { offset: [0, CONCRETE_TOP / 2, back + 0.15], size: [HALL, CONCRETE_TOP, 0.3], color: PANEL },
            { offset: [0, (EAVES + CONCRETE_TOP) / 2, back + 0.1], size: [HALL, EAVES - CONCRETE_TOP, 0.12], color: SHEET },
            ...gableRoof({ width: HALL, depth: d, y: EAVES, rise: 2.8, wall: SHEET, roof: ROOF, eaves: 0.5 }, 0.12),
            // The beam over the open front.
            { offset: [0, EAVES - 0.35, d / 2 - 0.2], size: [HALL, 0.7, 0.24], color: POST },
        ];
        const edge = FLOOR_X + FLOOR / 2;
        for (const x of [-HALL / 2 + 0.15, edge, HALL / 2 - 0.15])
            parts.push(
                { offset: [x, CONCRETE_TOP / 2, 0], size: [0.3, CONCRETE_TOP, d], color: PANEL },
                { offset: [x, (EAVES + CONCRETE_TOP) / 2, 0], size: [0.12, EAVES - CONCRETE_TOP, d], color: SHEET },
                { offset: [x, EAVES / 2, d / 2 - 0.2], size: [0.36, EAVES, 0.4], color: POST },
            );
        // The walls between the compartments stop short of the front, and of the roof.
        const each = FLOOR / this.halls.length;
        for (let i = 1; i < this.halls.length; i++)
            parts.push({ offset: [FLOOR_X - FLOOR / 2 + i * each, CONCRETE_TOP / 2, -0.4], size: [0.3, CONCRETE_TOP, d - 0.8], color: PANEL });
        // The parking space.
        for (const side of [-1, 1]) parts.push({ offset: [this.bayX() + side * (SPACE / 2 - 0.45), 0.01, 0.3], size: [0.14, 0.03, d - 1.4], color: LINE });
        // Where vehicles stand to be loaded.
        for (const side of [-1, 1]) parts.push({ offset: [(side * (HALL + PAVING)) / 2, 0.01, d / 2 - 0.4], size: [PAVING - 0.6, 0.03, 0.18], color: LINE });
        return parts;
    }
}
