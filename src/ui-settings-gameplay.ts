import type { World } from "@dylanebert/shallot";
import { applyGameplay, currentGameplay } from "./gameplay";
import { element } from "./ui-fields";
import { type Page, pageNode, section, selectRow, switchRow } from "./ui-settings-rows";

const PAUSES = [
    { key: "pauseForPlan", label: "While the plan is open" },
    { key: "pauseForAuction", label: "When an auction is announced" },
    { key: "pauseForBank", label: "When the bank has news" },
] as const;

export function gameplayPage(world: World): Page {
    const pauses = PAUSES.map(({ key, label }) => ({ key, ...switchRow(label, (on) => applyGameplay(world, { [key]: on })) }));
    const unit = selectRow(
        "Land is measured in",
        [
            { value: "ha", text: "Hectares" },
            { value: "ac", text: "Acres" },
        ],
        (landUnit) => applyGameplay(world, { landUnit }),
    );
    const node = pageNode(
        "Gameplay",
        section("Pause by itself"),
        ...pauses.map((pause) => pause.node),
        element("div", { className: "hint" }, "Time goes on again when you close the plan, but not by itself after news."),
        section("Units"),
        unit.node,
        element("div", { className: "hint" }, "These choices are kept for your next visit."),
    );
    let shown = "";
    return {
        node,
        update() {
            const now = currentGameplay(world);
            const key = JSON.stringify(now);
            if (key === shown) return;
            shown = key;
            for (const { key, input } of pauses) input.checked = now[key];
            unit.input.value = now.landUnit;
        },
    };
}
