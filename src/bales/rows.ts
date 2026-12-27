import type { Point2 } from "../fields/geometry";
import type { Bale } from "./index";

/** Bales that lie in a line, and the way past them for a trailer that picks them up from beside it. */
export interface BaleRow {
    /** in the order they are come to */
    bales: Bale[];
    /** radians around the vertical that it is driven in */
    heading: number;
    /** what the tractor drives along, from well before the first bale to just past the last */
    start: Point2;
    end: Point2;
}

/** How a tractor and trailer pass a bale: where the arm takes it in the trailer's frame, and how far ahead of the trailer the tractor is. */
export interface Passing {
    reach: Point2;
    ahead: number;
}

/** Bales this far to the side of a row, in meters, or turned this much from it, in radians, are in another. */
const ASIDE = 1.2;
const TURNED = 0.4;
/** Meters the tractor drives straight before the arm is at a row's first bale, for the trailer to come into line. */
const LEAD = 27;
const PAST = 1.5;

const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** The rows that bales lie in, in the order they were dropped. */
export function baleRows(bales: readonly Bale[], { reach, ahead }: Passing): BaleRow[] {
    const groups: Bale[][] = [];
    for (const bale of bales) {
        const row = groups.at(-1);
        const first = row?.[0];
        if (first) {
            const [dx, dz] = [bale.at[0] - first.at[0], bale.at[1] - first.at[1]];
            const aside = Math.abs(dx * Math.cos(first.heading) - dz * Math.sin(first.heading));
            // Heading errs a little on the first bale after a turn, which counts for more the further off this one is.
            if (Math.abs(angle(bale.heading - first.heading)) < TURNED && aside < ASIDE + Math.hypot(dx, dz) * 0.1) {
                row!.push(bale);
                continue;
            }
        }
        groups.push([bale]);
    }
    return groups.map((group) => {
        const { heading: about } = group[0]!;
        const forward = (h: number, [x, z]: Point2) => x * Math.sin(h) + z * Math.cos(h);
        const list = [...group].sort((a, b) => forward(about, a.at) - forward(about, b.at));
        const [first, last] = [list[0]!.at, list.at(-1)!.at];
        // Along the line through them, where that is long enough to tell.
        const heading = Math.hypot(last[0] - first[0], last[1] - first[1]) > 6 ? Math.atan2(last[0] - first[0], last[1] - first[1]) : about;
        const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
        /** Where the tractor is when the arm is `by` meters past a bale. */
        const at = ([x, z]: Point2, by: number): Point2 => {
            const along = ahead - reach[1] + by;
            return [x - reach[0] * cos + along * sin, z + reach[0] * sin + along * cos];
        };
        return { bales: list, heading, start: at(first, -LEAD), end: at(last, PAST) };
    });
}
