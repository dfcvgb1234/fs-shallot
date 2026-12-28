import type { RoadGraph } from "./graph";

/** How the road network hangs together. */
export interface Networks {
    /** which network each node is in, from 0 */
    of: Map<number, number>;
    count: number;
    /** how many links meet at each node */
    links: Map<number, number>;
}

export function roadNetworks(graph: RoadGraph): Networks {
    const next = new Map<number, number[]>([...graph.nodes.keys()].map((id) => [id, []]));
    for (const { a, b } of graph.edges.values()) {
        next.get(a)!.push(b);
        next.get(b)!.push(a);
    }
    const of = new Map<number, number>();
    let count = 0;
    for (const start of next.keys()) {
        if (of.has(start)) continue;
        const open = [start];
        of.set(start, count);
        for (let node = open.pop(); node !== undefined; node = open.pop())
            for (const other of next.get(node)!) {
                if (of.has(other)) continue;
                of.set(other, count);
                open.push(other);
            }
        count++;
    }
    return { of, count, links: new Map([...next].map(([id, to]) => [id, to.length])) };
}
