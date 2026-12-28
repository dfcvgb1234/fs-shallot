import type { World } from "@dylanebert/shallot";
import type { Drawn } from "./planning/drawn";
import { look, send } from "./protocol";
import { pick } from "./selection";

/**
 * Hand over what was drawn, to be built, or planned while the plan is open. With `kind`, what is built at once is
 * picked. Resolves to why it can't be, or "".
 */
export async function build(world: World, drawn: Drawn, kind?: "field" | "area" | "structure"): Promise<string> {
    const planning = look(world, "dock")?.planning;
    const problem = await send(world, { type: "build", drawn });
    if (problem) return problem;
    const id = kind && !planning ? look(world, "newest", { kind }) : null;
    if (kind && id) pick(world, { kind, id });
    return "";
}
