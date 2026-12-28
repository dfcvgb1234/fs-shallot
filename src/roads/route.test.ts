import { expect, test } from "bun:test";
import type { Point2 } from "../fields/geometry";
import { ROAD_TYPE_LIST, RoadGraph } from "./graph";
import { plainRoute } from "./plain-route";
import { route } from "./route";

/** The same numbers from 0 to 1 every time. */
function chances(seed: number): () => number {
    let state = seed;
    return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

test("the way found is that of the plain search, on any network", () => {
    for (let seed = 1; seed <= 40; seed++) {
        const chance = chances(seed * 7919);
        const size = seed % 3 === 0 ? 400 : 3000;
        const at = (): Point2 => [(chance() - 0.5) * size, (chance() - 0.5) * size];
        const graph = new RoadGraph();
        const type = () => ROAD_TYPE_LIST[Math.floor(chance() * ROAD_TYPE_LIST.length)]!;
        if (seed % 2)
            // A grid, where many ways take as long.
            for (let i = -3; i <= 3; i++) {
                graph.addRoad([[(i * size) / 6, -size / 2], [(i * size) / 6, size / 2]], "dirt-road");
                graph.addRoad([[-size / 2, (i * size) / 6], [size / 2, (i * size) / 6]], "dirt-road");
            }
        else for (let i = 0; i < 15; i++) graph.addRoad([at(), at(), at()], type(), undefined, chance() < 0.1 ? { from: 0, to: 0 } : undefined);
        for (let i = 0; i < 12; i++) {
            // One more road now and then: what is kept of the network has to go.
            if (i === 6) graph.addRoad([at(), at()], type());
            const [from, to] = i % 4 === 1 ? ([[Math.round(chance() * 6 - 3) * (size / 6), 0], [0, 0]] as [Point2, Point2]) : [at(), at()];
            const [x, z] = to;
            const area: Point2[] | undefined = i % 3 === 0 ? [[x, z], [x + 90, z + 5], [x + 80, z + 70], [x - 10, z + 60]] : undefined;
            const options = { preferRoads: i % 2 === 0, area, arrive: "Be there" };
            expect(route(graph, from, to, 10, options)).toEqual(plainRoute(graph, from, to, 10, options));
        }
    }
});
