import type { World } from "@dylanebert/shallot";
import { barrierLength, Barriers } from ".";

/** What the card of a hedge or a fence shows, as plain data (see ../sim/panels). */
export function barrier(world: World, { id }: { id: number }) {
    const barrier = world.resource(Barriers).list.find((b) => b.id === id);
    return barrier ? { id, type: barrier.type, length: barrierLength(barrier.points), gates: barrier.gates.length } : null;
}
