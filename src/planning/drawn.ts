import type { World } from "@dylanebert/shallot";
import { layArea } from "../areas";
import { type BarrierType, hangGate, layBarrier } from "../barriers";
import { layOutField } from "../fields";
import type { Point2 } from "../fields/geometry";
import { layRoad, type Piece, type RoadType } from "../roads";
import { layStructure, type StructureKind } from "../structures";
import type { Surface } from "../terrain";
import { layPlant, type PlantSpot } from "../vegetation/planted";

/** What a build tool made, as it comes from the page. */
export type Drawn =
    | { kind: "field"; points: Point2[] }
    | { kind: "area"; surface: Surface; points: Point2[] }
    | { kind: "road"; type: RoadType; pieces: Piece[] }
    | { kind: "barrier"; type: BarrierType; points: Point2[] }
    /** in the hedge or fence within `slack` meters */
    | { kind: "gate"; at: Point2; slack: number }
    | { kind: "structure"; structure: StructureKind; position: Point2; heading: number }
    | ({ kind: "plant" } & PlantSpot);

/** Build what was drawn, or put it into the plan if that is open. Returns why it can't be, or "". */
export function layDown(world: World, drawn: Drawn): string {
    switch (drawn.kind) {
        case "field":
            return layOutField(world, drawn.points);
        case "area":
            return layArea(world, drawn.surface, drawn.points);
        case "road":
            return layRoad(world, drawn.type, drawn.pieces);
        case "barrier":
            return layBarrier(world, drawn.type, drawn.points);
        case "gate":
            return hangGate(world, ...drawn.at, drawn.slack);
        case "structure":
            return layStructure(world, drawn.structure, drawn.position, drawn.heading);
        case "plant":
            return layPlant(world, drawn);
    }
}
