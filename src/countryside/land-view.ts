import { type Plugin, Transform, type World } from "@dylanebert/shallot";
import { drawLine, LinesPlugin } from "@dylanebert/shallot/extras";
import { Build } from "../build";
import { Dock } from "../dock";
import type { Point2 } from "../fields/geometry";
import { Overlay } from "../overlays";
import { latest } from "../protocol";
import { RtsCamera } from "../rts-camera";
import { picked, pointedAt } from "../selection";
import { heightAt, type Heightmap, RESOLUTION } from "../terrain";
import { groundMap } from "../view/ground";
import { PLAYER } from "./land";

/** Colors of the player's land, land for sale (to be seen on snow, grass and ripe crops alike), and that of each neighbour in turn. */
export const OWN = 0x9be37a;
export const FOR_SALE = 0xe02f44;
const NEIGHBOURS = [0x8f6242, 0x5fb3e0, 0xc792ea, 0xf2c14e, 0x4ecdc4, 0xff9f68, 0xf08fb8, 0xa0a7ff];
export const ownerColor = (owner: number | null) => (owner === null ? FOR_SALE : owner === PLAYER ? OWN : NEIGHBOURS[(owner - 1) % NEIGHBOURS.length]!);

/**
 * An outline over the ground. A map has hundreds of these, so they are followed more coarsely than a field's, and
 * the lower the camera the nearer they have to be to be drawn at all.
 */
function outline(world: World, map: Heightmap, eye: readonly number[], points: readonly Point2[], color: number, width: number): void {
    const cell = map.settings.size / (RESOLUTION - 1);
    const reach = Math.max(1500, eye[1]! * 6);
    for (let i = 0; i < points.length; i++) {
        const [a, b] = [points[i]!, points[(i + 1) % points.length]!];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const away = Math.max(0, Math.hypot(eye[0]! - (a[0] + b[0]) / 2, eye[1]!, eye[2]! - (a[1] + b[1]) / 2) - length / 2);
        if (away > reach) continue;
        const steps = Math.max(1, Math.ceil(length / Math.max(cell, 2, away / 50)));
        const lift = 0.3 + away * 0.002;
        const at = (s: number): [number, number, number] => {
            const [x, z] = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps];
            return [x, Math.max(heightAt(map, x, z), 0) + lift, z];
        };
        let from = at(0);
        for (let s = 1; s <= steps; s++) {
            const to = at(s);
            drawLine(world, from, to, color, { width, depthBias: -0.02 });
            from = to;
        }
    }
}

/** Whether the outlines are kept from being drawn, whatever is open: behind the main menu the land is only to look at. */
export const LandView = { create: () => ({ hidden: false }) };

/** Shows who owns what: all of it with the Land panel open, and the player's own land while building or with an overlay on. */
export const LandViewPlugin: Plugin = {
    name: "LandView",
    dependencies: [LinesPlugin],
    systems: [
        {
            name: "Land/Draw",
            update(world) {
                if (world.resource(LandView).hidden) return;
                const land = latest(world, "land");
                const map = groundMap(world);
                if (!land?.enforced || !map) return;
                const [selected, hovered] = [picked(world, "plot"), pointedAt(world, "plot")];
                const { panel, planned } = world.resource(Dock);
                const all = panel === "land";
                const building = planned || world.resource(Build).tool !== null;
                const overlay = world.resource(Overlay).shown !== null;
                const { camera } = world.resource(RtsCamera);
                const { x, y, z } = world.storage(Transform).translation;
                const eye = [x.get(camera), y.get(camera), z.get(camera)];
                type Plot = (typeof land.plots)[number];
                const show = (plot: Plot, width: number) => outline(world, map, eye, plot.points, ownerColor(plot.owner), width);
                let last: Plot | null = null;
                for (const plot of land.plots) {
                    if (plot.id === selected) last = plot;
                    else if (all) show(plot, plot.id === hovered ? 4 : plot.owner === PLAYER ? 3 : 2);
                    else if ((building || overlay) && plot.owner === PLAYER) show(plot, 2);
                }
                // Over its neighbours' lines, which run along its own.
                if (last) show(last, 5);
            },
        },
    ],
};
