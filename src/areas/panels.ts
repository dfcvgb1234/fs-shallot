import type { World } from "@dylanebert/shallot";
import { perimeter, polygonArea } from "../fields/geometry";
import { plannedSurface } from "../planning";
import { Areas } from ".";

/** What an area's card shows, as plain data (see ../sim/panels). */
export function area(world: World, { id }: { id: number }) {
    const area = world.resource(Areas).list.find((a) => a.id === id);
    if (!area) return null;
    const { name, surface, points } = area;
    return { id, name, surface, /** what it has, or will have */ planned: plannedSurface(world, id, surface), size: polygonArea(points), perimeter: perimeter(points) };
}
