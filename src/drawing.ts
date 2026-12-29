import type { World } from "@dylanebert/shallot";
import { planOpen } from "./open-plan";
import type { Drawn } from "./planning/drawn";
import { ask, send } from "./protocol";
import { pick } from "./selection";

/**
 * Hand over what was drawn, to be built, or planned while the plan is open. With `kind`, what is built at once is
 * picked. Resolves to why it can't be, or "".
 */
export async function build(world: World, drawn: Drawn, kind?: "field" | "area" | "structure"): Promise<string> {
    const planning = planOpen(world);
    // Asked along with it, so that there is one answer to wait for and not two.
    const [problem, id] = await Promise.all([send(world, { type: "build", drawn }), kind && !planning ? ask(world, "newest", { kind }) : null]);
    if (problem) return problem;
    if (kind && id) pick(world, { kind, id });
    return "";
}
