import { closestOnSegment, deckHeight, type Road, ROAD_TYPES, type RoadGraph } from "./graph";

/** Meters of deck past each side of the road on it. */
export const KERB = 0.5;

export const ends = ({ points }: Road) => {
    const [a, b] = [points[0]!, points.at(-1)!];
    return { a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]) };
};

/** The deck's height over a ground point, or null where no bridge is. */
export function deckAt(graph: RoadGraph, x: number, z: number): number | null {
    for (const road of bridgesOf(graph)) {
        const { a, b, length } = ends(road);
        if (Math.abs(x - a[0]) > length + 5 || Math.abs(z - a[1]) > length + 5) continue;
        const { t, distance } = closestOnSegment(x, z, { x: a[0], z: a[1] }, { x: b[0], z: b[1] });
        // Past its ends the nearest point is the end itself: the ground takes over there.
        if (t <= 0 || t >= 1 || distance > ROAD_TYPES[road.type].width / 2 + KERB) continue;
        return deckHeight(road.bridge!, t);
    }
    return null;
}

const listed = new WeakMap<RoadGraph, { version: number; bridges: Road[] }>();
/** A network's bridges, looked up once for each version of it. */
export function bridgesOf(graph: RoadGraph): readonly Road[] {
    let known = listed.get(graph);
    if (known?.version !== graph.version) {
        known = { version: graph.version, bridges: [...graph.roads.values()].filter((road) => road.bridge) };
        listed.set(graph, known);
    }
    return known.bridges;
}
