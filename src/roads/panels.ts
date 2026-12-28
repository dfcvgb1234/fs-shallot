import type { World } from "@dylanebert/shallot";
import { Roads } from ".";

/** What a road's card shows, as plain data (see ../sim/panels). */
export function road(world: World, { id }: { id: number }) {
    const { graph } = world.resource(Roads);
    const road = graph.roads.get(id);
    return road ? { id, type: road.type, bridge: !!road.bridge, public: !!road.public, length: graph.roadLength(id) } : null;
}
