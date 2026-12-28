import { expect, test } from "bun:test";
import { RoadGraph } from "./graph";
import { roadNetworks } from "./networks";

test("roads that meet are one network, and roads apart are another", () => {
    const graph = new RoadGraph();
    graph.addRoad([[0, 0], [100, 0]], "dirt-road");
    graph.addRoad([[50, -50], [50, 50]], "dirt-road");
    graph.addRoad([[0, 200], [100, 200]], "dirt-road");
    const { of, count, links } = roadNetworks(graph);
    expect(count).toBe(2);
    const at = (x: number, z: number) => [...graph.nodes.values()].find((n) => n.x === x && n.z === z)!.id;
    expect(of.get(at(0, 0))).toBe(of.get(at(50, 50))!);
    expect(of.get(at(0, 0))).not.toBe(of.get(at(0, 200))!);
    expect(links.get(at(50, 0))).toBe(4);
    expect(links.get(at(100, 200))).toBe(1);
});
