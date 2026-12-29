import type { World } from "@dylanebert/shallot";
import { berthOf } from "../hitching";
import { parkVehicle } from "../structures";
import type { Harvester, Header } from "../vehicles";
import { type Departure, leaving, wayHome } from "./field-work";
import type { Point2 } from "./geometry";
import type { Field } from ".";
import { backToWagon, leaveWagon, pullAway, roundToHeader, roundToHitch, towTo, type WagonStand } from "./wagon-stand";

/**
 * A combine out with its header: along the roads with that on the wagon behind it. At the field it leaves the wagon,
 * takes the header off it, and after the harvest lays it back on and tows it home. What is harvested, and when it
 * is over, is for ./harvest to say.
 */

/**
 * "towing" the wagon to the field; "taking" is the way round to the header, "fitting" it going onto the feeder;
 * "cutting" lasts until the combine is back beside the wagon; "laying" the header goes back, "hitching" is the way
 * round to the wagon's front, and then it goes "home".
 */
export type TripPhase = "towing" | "taking" | "fitting" | "cutting" | "laying" | "hitching" | "home";

export interface HeaderTrip {
    stand: WagonStand;
    phase: TripPhase;
    /** whether there is nothing to cut any more: it takes the header no further than it has to */
    off: boolean;
}

export const HeaderTrips = { create: () => ({ list: [] as HeaderTrip[] }) };

/** The trip a combine is on, or null. */
export const tripOf = (world: World, combine: Harvester): HeaderTrip | null => world.resource(HeaderTrips).list.find((trip) => trip.stand.combine === combine) ?? null;

/** Where the wagons of other combines stand, or are to. */
export const otherStands = (world: World, combine: Harvester): Point2[] =>
    world.resource(HeaderTrips).list.filter((trip) => trip.stand.combine !== combine && trip.phase !== "home").map((trip) => trip.stand.at);

/** Send a combine to a field with its header: from its bay, or on from where it is with the wagon behind it. */
export function beginTrip(world: World, stand: WagonStand, field: Field): HeaderTrip {
    const trips = world.resource(HeaderTrips);
    const { combine, header, wagon } = stand;
    const passing = combine.implement === wagon;
    if (!passing) combine.couple(wagon);
    combine.engaged = header.engaged = true;
    combine.task = header.task = `Harvesting ${field.name}`;
    const departure: Departure = passing ? { from: combine.position, exit: [] } : leaving(combine, berthOf(world, combine)!);
    combine.drive(towTo(world, stand, departure, field));
    const trip: HeaderTrip = { stand, phase: "towing", off: false };
    trips.list = [...trips.list.filter((other) => other.stand.combine !== combine), trip];
    return trip;
}

/** Tow the header home, from the wagon's place or from anywhere on the way. */
function goHome(world: World, trip: HeaderTrip, { from, exit }: Departure): void {
    const { combine } = trip.stand;
    trip.phase = "home";
    combine.task = "Returning to its space";
    const berth = berthOf(world, combine);
    combine.drive(berth ? [...exit, ...wayHome(world, combine, from, berth)] : []);
}

/** Put a combine and its header in their bay at once. */
export function endTrip(world: World, { stand: { combine, header } }: HeaderTrip): void {
    const trips = world.resource(HeaderTrips);
    trips.list = trips.list.filter((trip) => trip.stand.combine !== combine);
    parkPair(world, combine, header);
}

/** Leave a header on its wagon behind its combine, both in their places. */
export function parkPair(world: World, combine: Harvester, header: Header): void {
    if (combine.implement) combine.uncouple();
    parkVehicle(world, header);
    parkVehicle(world, combine);
}

/** There is nothing to cut any more: whatever it is at, the header goes on the wagon and home. */
export function callOff(world: World, trip: HeaderTrip): void {
    const { stand, phase } = trip;
    const { combine } = stand;
    trip.off = true;
    if (combine.task) combine.task = "Returning to its space";
    if (phase === "towing") goHome(world, trip, { from: combine.position, exit: [] });
    // It goes round the wagon, or takes the header, to the end: that is soon over.
    if (phase === "cutting") combine.drive(backToWagon(world, stand, combine.position));
}

/**
 * Do what comes next once a combine has done what it was at. Returns "ready" when it has its header on and is to
 * set out over the field, "parked" when both are back, or else null.
 */
export function stepTrip(world: World, trip: HeaderTrip): "ready" | "parked" | null {
    const { stand, phase } = trip;
    const { combine, header, wagon } = stand;
    if (phase === "cutting") {
        if (combine.moving) return null;
        combine.feederUp = true;
        header.laying = true;
        trip.phase = "laying";
        return null;
    }
    if (!combine.settled) return null;
    switch (phase) {
        case "towing":
            combine.uncouple();
            // It stands where it came to stand.
            stand.at = [...wagon.position];
            stand.heading = wagon.shownHeading;
            combine.feederUp = true;
            combine.drive(roundToHeader(stand));
            trip.phase = "taking";
            return null;
        case "taking":
            if (trip.off) return hitchUp(trip);
            combine.couple(header);
            trip.phase = "fitting";
            return null;
        case "fitting":
            if (trip.off) {
                header.laying = true;
                trip.phase = "laying";
                return null;
            }
            combine.feederUp = false;
            trip.phase = "cutting";
            return "ready";
        case "laying":
            combine.uncouple();
            return hitchUp(trip);
        case "hitching":
            combine.couple(wagon);
            goHome(world, trip, pullAway(stand));
            return null;
        case "home":
            endTrip(world, trip);
            return "parked";
    }
}

/** Without the header, round to the front of the wagon. */
function hitchUp(trip: HeaderTrip): null {
    const { combine } = trip.stand;
    combine.feederUp = false;
    combine.drive(roundToHitch(trip.stand));
    trip.phase = "hitching";
    return null;
}

/** Setting off over the field with the header on, for a lane that starts at `toward`. */
export const fromWagon = ({ stand }: HeaderTrip, toward: Point2): Departure => leaveWagon(stand, toward);
