import type { World } from "@dylanebert/shallot";
import { Areas } from "../areas";
import { Barriers } from "../barriers";
import { Fields } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Roads } from "../roads";
import { Structures } from "../structures";
import { heightAt, type Heightmap, shownMap, Terrain } from "../terrain";
import { Planted, Vegetation } from "../vegetation";
import { Obstacles } from "../vegetation/obstacles";
import { VegetationView } from "../vegetation/view";
import type { Animal } from "../vehicles/cargo";
import { weatherNow } from "../weather";
import type { AnimalBarn } from "./barn";
import type { Spot } from "./spots";

/** Animals on the grass beside and behind their barn, where nothing is in the way. For looks alone: they claim no ground and stop nothing. */

const LEFT = Math.PI / 2;

/** Places outside a barn, in its frame. `x` and `z` are meters out from its side and back wall, for the ones beside it `z` is from its middle. The best seen come first. */
const beside = (barn: AnimalBarn, side: 1 | -1, out: number, z: number, heading: number, walk?: number): Spot => ({ x: side * (barn.width / 2 + out), z, heading, walk });
const behind = (barn: AnimalBarn, x: number, out: number, heading: number, walk?: number): Spot => ({ x, z: -barn.depth / 2 - out, heading, walk });

/** Where a kind of animal goes outside; those of a pigsty have their pens. Vehicles that round a barn keep off the 2 m nearest to it, so most beside it walk there. */
const PLACES: Record<Animal, (barn: AnimalBarn) => Spot[]> = {
    cattle: (barn) => [
        beside(barn, 1, 2, -4.5, 0, 5),
        beside(barn, -1, 2, 0.5, Math.PI, 5),
        behind(barn, 10, 3.6, LEFT + 0.25, 4),
        behind(barn, -11, 4.2, -LEFT - 0.3, 3.5),
        behind(barn, 1, 7, LEFT + 0.9),
        beside(barn, 1, 3.4, -9.8, Math.PI - 0.5),
        behind(barn, -5, 8.4, -0.6, 3),
        behind(barn, 6, 8.8, 0.4),
    ],
    sheep: (barn) => [
        beside(barn, 1, 1.3, -3, 0, 4),
        beside(barn, -1, 1.3, 1, Math.PI, 4),
        beside(barn, 1, 3, -5.6, 0.7),
        behind(barn, 5, 2.4, LEFT + 0.2, 2.5),
        behind(barn, -6, 3, -LEFT - 0.3, 2),
        behind(barn, 2.6, 5, LEFT + 1.1),
        behind(barn, -1.5, 4, -0.5, 2),
        behind(barn, -3.6, 6.4, 0.6),
    ],
    pigs: () => [],
};

/** The places outside a barn there would be if nothing were in the way. */
export const placesOutside = (barn: AnimalBarn): Spot[] => PLACES[barn.animal](barn);

/** Meters to each side of an animal that are looked at, how much the ground may differ within them, and how high above water it has to be. */
const ROOM = 1.6;
const UNEVEN = 0.6;
const DRY = 0.3;

/** Whether an animal can be at a ground point: level grass, clear of water, trees and all that is `built`. */
function isFree(map: Heightmap, built: Obstacles, plants: readonly { x: number; z: number }[], [x, z]: Point2): boolean {
    const half = map.settings.size / 2 - 4;
    if (Math.abs(x) > half || Math.abs(z) > half) return false;
    const heights = ([[0, 0], [ROOM, 0], [-ROOM, 0], [0, ROOM], [0, -ROOM]] as const).map(([dx, dz]) => heightAt(map, x + dx, z + dz));
    if (Math.min(...heights) < DRY || Math.max(...heights) - Math.min(...heights) > UNEVEN) return false;
    if (built.within([x, z, x, z])?.(x, z, "bush")) return false;
    return !plants.some((plant) => Math.hypot(plant.x - x, plant.z - z) < ROOM);
}

/** The places outside a barn that are free all the way along; the animals of the others stay in. */
export function freeOutside(world: World, barn: AnimalBarn): Spot[] {
    const map = shownMap(world);
    if (!map) return [];
    const near = <T extends { x: number; z: number }>(all: Iterable<T>) => [...all].filter(({ x, z }) => Math.hypot(x - barn.position[0], z - barn.position[1]) < 60);
    const plants = [...near(world.resource(VegetationView).plants.values()), ...near(world.resource(Planted).list)];
    const built = new Obstacles(
        world.resource(Fields).list,
        world.resource(Roads).graph,
        world.resource(Structures).list.filter((s) => s !== barn),
        // They like a lawn as well.
        world.resource(Areas).list.filter(({ surface }) => surface !== "grass"),
        world.resource(Barriers).list,
    );
    return placesOutside(barn).filter(({ x, z, heading, walk = 0 }) =>
        [0, 0.5, 1].every((share) => isFree(map, built, plants, barn.toWorld(x + Math.sin(heading) * walk * share, z + Math.cos(heading) * walk * share))),
    );
}

/** What was free around each barn, and what it was looked up for. */
export const Outside = { create: () => ({ for: "", free: new Map<number, Spot[]>() }) };

/** The places outside a barn that animals are at now: the free ones, looked up again when something was built, moved or grown, and none in bad weather. */
export function outsideNow(world: World, barn: AnimalBarn): readonly Spot[] {
    const { kind } = weatherNow(world);
    if (kind !== "clear" && kind !== "cloudy") return [];
    const state = world.resource(Outside);
    const { obstaclesFor } = world.resource(Vegetation);
    const { plants } = world.resource(VegetationView);
    const now = [obstaclesFor, plants.size, world.resource(Planted).list.length, world.resource(Areas).version, world.resource(Terrain).version].join("|");
    if (now !== state.for) Object.assign(state, { for: now, free: new Map() });
    let free = state.free.get(barn.id);
    if (!free) state.free.set(barn.id, (free = freeOutside(world, barn)));
    return free;
}
