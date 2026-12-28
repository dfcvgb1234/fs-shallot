import type { World } from "@dylanebert/shallot";
import type { Point2 } from "../fields/geometry";
import { Roads } from ".";
import { roadNetworks } from "./networks";

/** What a road's card shows, as plain data (see ../sim/panels). */
export function road(world: World, { id }: { id: number }) {
    const { graph } = world.resource(Roads);
    const road = graph.roads.get(id);
    return road ? { id, type: road.type, bridge: !!road.bridge, public: !!road.public, length: graph.roadLength(id) } : null;
}

/** The roads as routes are found on them: null while they are as at version `since`. */
export function network(world: World, { since }: { since: string }) {
    const { graph } = world.resource(Roads);
    const version = String(graph.version);
    if (version === since) return null;
    const { of, links } = roadNetworks(graph);
    const at = (id: number): Point2 => [graph.node(id).x, graph.node(id).z];
    return {
        version,
        /** each with the number of the network it is in: vehicles can't drive by road from one to another */
        links: [...graph.edges.values()].map(({ a, b }) => ({ from: at(a), to: at(b), of: of.get(a)! })),
        nodes: [...graph.nodes.keys()].map((id) => ({ at: at(id), links: links.get(id)!, of: of.get(id)! })),
    };
}
