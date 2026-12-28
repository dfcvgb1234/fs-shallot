import type { World } from "@dylanebert/shallot";
import { type Structure, Structures } from "../structures";

/** A building of a kind, by its id: for what names one from outside the rules, where it may have been taken down since. */
export const buildingOf = <S extends Structure>(world: World, id: number, kind: abstract new (...args: never[]) => S): S | undefined =>
    world.resource(Structures).list.find((s): s is S => s.id === id && s instanceof kind);
