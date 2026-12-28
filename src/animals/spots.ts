import type { Animal } from "../vehicles/cargo";

/** Where animals stand and walk in and around their barn, in its frame. Those inside keep to the footprint, so nothing has to keep clear of them; see ./outside for the others. */

/** Where one animal is: x to the building's left, z out of its front, and which way it faces. */
export interface Stand {
    x: number;
    z: number;
    heading: number;
}

/** A place of one animal: it stands there, or walks so many meters the way it faces, and back. */
export interface Spot extends Stand {
    walk?: number;
}

/** m/s they walk, seconds they stop at each end, and how many of those they take to turn round. */
const WALK = 0.35;
const STOP = 9;
const TURN = 2.5;
const LEFT = Math.PI / 2;

const row = (n: number, spot: (i: number) => Spot): Spot[] => Array.from({ length: n }, (_, i) => spot(i));
/** A number from 0 to 1 that is always the same for the same one. */
const chance = (i: number) => {
    const v = Math.sin(i * 127.1 + 31.7) * 43758.5453;
    return v - Math.floor(v);
};

/** So that a few animals are spread over all of the barn. */
const mixed = (spots: Spot[]): readonly Spot[] => spots.map((spot, i) => ({ spot, at: chance(i) })).sort((a, b) => a.at - b.at).map(({ spot }) => spot);

export const SPOTS: Record<Animal, readonly Spot[]> = {
    // With their heads through the feed fence, and walking behind those between the cubicles.
    cattle: mixed([
        ...row(18, (i) => ({ x: -11.9 + i * 1.4, z: 0.75 + 0.15 * chance(i + 50), heading: 0.14 * (chance(i + 70) - 0.5) })),
        // They turn between two posts, with their heads over the cubicles.
        { x: -11.2, z: -2.9, heading: LEFT, walk: 4.4 },
        { x: -2.3, z: -2.9, heading: LEFT, walk: 4.6 },
        { x: 6.8, z: -2.9, heading: LEFT, walk: 4.4 },
    ]),
    // At the hay racks, and about the rest of the barn.
    sheep: mixed([
        ...row(4, (i) => ({ x: -5.6 + i * 0.9, z: -0.45, heading: Math.PI + 0.3 * (chance(i) - 0.5) })),
        ...row(4, (i) => ({ x: 2.9 + i * 0.9, z: -0.45, heading: Math.PI + 0.3 * (chance(i + 9) - 0.5) })),
        ...row(5, (i) => ({ x: -7 + i * 3.3, z: 3.35, heading: 0.9 * (chance(i + 20) - 0.5) })),
        { x: -5.6, z: 2, heading: LEFT, walk: 4.4 },
        { x: 1.2, z: 2, heading: LEFT, walk: 2.1 },
        { x: -7.4, z: -3.05, heading: LEFT, walk: 14.6 },
    ]),
    // Two to each pen in front of the sty.
    pigs: mixed([-7.32, -3.58, 0.3, 4.18, 8.05].flatMap((x, i): Spot[] => [
        { x: x - 0.1, z: 2.55, heading: LEFT + 0.5 * (chance(i) - 0.5), walk: 0.45 },
        { x: x + 0.2, z: 4, heading: -LEFT + 0.6 * (chance(i + 5) - 0.5) },
    ])),
};

/** Where the animals of a barn are after so many seconds, for as many of them as are shown. */
export function standsAt(animal: Animal, count: number, time: number): Stand[] {
    return SPOTS[animal].slice(0, count).map((spot, i) => standAt(spot, i, time));
}

/** Where the animal of a place is after so many seconds; `i` has each start at another time. */
export function standAt({ x, z, heading, walk }: Spot, i: number, time: number): Stand {
    if (walk === undefined) return { x, z, heading };
    const way = walk / WALK;
    const round = 2 * (way + STOP);
    const at = (time + chance(i + 200) * round) % round;
    // There, a stop at the end, back, and a stop at the beginning.
    const [back, along] = at < way + STOP ? [false, at] : [true, at - way - STOP];
    const gone = Math.min(1, along / way);
    const turned = Math.min(1, Math.max(0, (along - way - STOP + TURN) / TURN));
    // Both ways their heads swing round the same side.
    const turn = turned * turned * (3 - 2 * turned);
    const far = walk * (back ? 1 - gone : gone);
    return { x: x + Math.sin(heading) * far, z: z + Math.cos(heading) * far, heading: heading + Math.PI * (back ? 1 - turn : turn) };
}
