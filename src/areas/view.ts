import type { Plugin } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { picked, pointedAt } from "../selection";
import { Areas } from ".";
import { AreaDraft } from "./draft";
import { drapedLine, drawDraft, groundMap, post, postSize } from "../view/ground";
import { ConnectPlugin } from "../protocol/local";

export const AreasViewPlugin: Plugin = {
    name: "AreasView",
    dependencies: [ConnectPlugin, LinesPlugin],
    systems: [
        {
            name: "Areas/Draw",
            update(world) {
                const state = world.resource(Areas);
                const map = groundMap(world);
                if (!map) return;
                // An area shows as what it is; only the selected or hovered one is outlined.
                const [picks, hovers] = [picked(world, "area"), pointedAt(world, "area")];
                for (const area of state.list) {
                    const selected = area.id === picks;
                    if (!selected && area.id !== hovers) continue;
                    for (const [i, p] of area.points.entries()) {
                        drapedLine(world, map, p, area.points[(i + 1) % area.points.length]!, 0xf2c14e, selected ? 3 : 2);
                        if (selected) post(world, map, p, 0xf2c14e, postSize(world), 2);
                    }
                }
                const { drawing, draft, cursor } = world.resource(AreaDraft);
                if (drawing) drawDraft(world, map, draft, cursor);
            },
        },
    ],
};
