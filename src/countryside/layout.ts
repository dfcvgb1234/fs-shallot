import { RoadGraph } from "../roads/graph";
import type { Heightmap } from "../terrain/generate";
import { mulberry32 } from "../terrain/noise";
import { soilNoise } from "../terrain/soil";
import { layMarkets, type MarketSite } from "./markets";
import { layParcels, type Parcel } from "./parcels";
import { buildRoads, layRoads, type PublicRoad } from "./roads";

/** What people made of a map before the player came: plain data, so a worker can send it. */
export interface Layout {
    roads: PublicRoad[];
    markets: MarketSite[];
    parcels: Parcel[];
}

/** Lay out the countryside of a map. The same map always gets the same one. */
export function layOut(map: Heightmap): Layout {
    const { seed } = map.settings;
    // Each part has its own chance, so a change to one leaves the others as they were.
    const chance = (part: number) => mulberry32((seed ^ Math.imul(part, 0x9e3779b1)) >>> 0);
    const roads = layRoads(map, chance(1));
    const graph = new RoadGraph();
    buildRoads(graph, roads);
    const markets = layMarkets(map, graph, roads, chance(2));
    const parcels = layParcels(map, soilNoise(seed), graph, markets, chance(3));
    const drives = markets.map(({ drive }): PublicRoad => ({ type: "asphalt-path", points: drive, bridge: null }));
    return { roads: [...roads, ...drives], markets, parcels };
}
