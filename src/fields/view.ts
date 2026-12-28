import type { Plugin } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { RtsCamera } from "../rts-camera";
import { picked, pointedAt } from "../selection";
import { TerrainMaterial } from "../terrain/material";
import { TerrainView, TerrainViewPlugin } from "../terrain/view";
import { Fields } from ".";
import { FieldDraft } from "./draft";
import { drapedLine, drawDraft, groundMap, post, postSize } from "../view/ground";
import { ConnectPlugin } from "../protocol/local";

export const FieldsView = {
    create: () => ({
        /** the selected field as last sent to the ground's shader */
        selected: -1,
    }),
};

export const FieldsViewPlugin: Plugin = {
    name: "FieldsView",
    dependencies: [ConnectPlugin, TerrainViewPlugin, LinesPlugin],
    systems: [
        {
            name: "Fields/Draw",
            update(world) {
                const state = world.resource(Fields);
                const view = world.resource(FieldsView);
                const [selected, hovered] = [picked(world, "field"), pointedAt(world, "field")];
                const { material } = world.resource(TerrainView);
                if (material && view.selected !== selected) {
                    world.resource(TerrainMaterial).update(material, { selectedField: selected });
                    view.selected = selected;
                }
                const map = groundMap(world);
                if (!map) return;
                const postHeight = postSize(world);
                // From high up, thick outlines would hide small fields.
                const idleWidth = world.resource(RtsCamera).shownDistance > 1200 ? 1 : 2;
                for (const field of state.list) {
                    const active = field.id === selected || field.id === hovered;
                    // A neighbour's shows by its crop alone.
                    if (field.owner && !active) continue;
                    const width = field.id === selected ? 4 : active ? 3 : idleWidth;
                    const color = active ? field.color : 0xf0e6d6;
                    for (let i = 0; i < field.points.length; i++)
                        drapedLine(world, map, field.points[i]!, field.points[(i + 1) % field.points.length]!, color, width);
                    if (active) for (const p of field.points) post(world, map, p, field.color, postHeight, 2);
                }
                const { drawing, draft, cursor } = world.resource(FieldDraft);
                if (drawing) drawDraft(world, map, draft, cursor);
            },
        },
    ],
};
