import type { World } from "@dylanebert/shallot";
import type { Barrier, Gate } from "../barriers/pieces";
import type { Point2 } from "../fields/geometry";
import type { RoadGraph, RoadType } from "../roads/graph";
import type { Structure, StructureKind } from "../structures/structure";
import type { Surface } from "../terrain/ground";
import type { Species } from "../vegetation/placement";

/** What a build tool made, before it is built. A road drawn over water comes as several, with the same `group`. */
export type Spec =
    | { kind: "structure"; structure: StructureKind; position: Point2; heading: number }
    | { kind: "field"; points: Point2[] }
    | { kind: "area"; id: number; surface: Surface; points: Point2[] }
    | { kind: "resurface"; area: number; surface: Surface; points: Point2[] }
    | { kind: "road"; type: RoadType; points: Point2[]; curve: Set<number>; bridge?: boolean; group?: number }
    | { kind: "barrier"; barrier: Barrier }
    | { kind: "gate"; barrier: number; gate: Gate }
    | { kind: "plant"; species: Species; x: number; z: number; angle: number; scale: number }
    | { kind: "clear"; plants: Map<string, Point2> };

/**
 * Where the build tools send what they make: `take` while planning, or null to build it at once (tests, and
 * code that sets a scene). And what is planned or being built already, which new things have to fit in with.
 * The tools' modules only know this file, so planning can depend on all of them.
 */
export const Intake = {
    create: () => ({
        take: null as ((spec: Spec) => void) | null,
        /** build and deliver at once and for free instead of planning: for tests of the tools, and for playing around */
        sandbox: false,
        /** counts presses of the left button: what a brush does in one go belongs together */
        gesture: 0,
        structures: [] as Structure[],
        fields: [] as { points: Point2[] }[],
        areas: [] as { points: Point2[] }[],
        barriers: [] as Barrier[],
        gates: [] as { barrier: number; gate: Gate }[],
        /** the road network with the planned roads in it, or null when none are planned */
        roads: null as RoadGraph | null,
        /** plants already set to be cleared, by key */
        cleared: new Set<string>(),
    }),
};

/** Hand a spec to the plan. Returns false when nothing is being planned, and the caller should build it. */
export function planned(world: World, spec: Spec): boolean {
    const { take } = world.resource(Intake);
    take?.(spec);
    return take !== null;
}
