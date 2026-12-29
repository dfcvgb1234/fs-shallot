import type { World } from "@dylanebert/shallot";
import { applyGameplay, currentGameplay } from "./gameplay";
import { MainMenu } from "./main-menu";
import { look, send } from "./protocol";
import { element } from "./ui-fields";
import { difficultyRows } from "./ui-settings-difficulty";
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
    const difficulty = difficultyRows(true, (change) => send(world, { type: "setDifficulty", change }));
    // Before a game there is nothing it could be about, and in the sandbox nothing costs anything.
    const ofGame = element(
        "div",
        { className: "difficulty-section" },
        section("Difficulty of this game"),
        ...difficulty.nodes,
        element("div", { className: "hint" }, "It counts from now on. Loans, plans, orders and contracts keep the terms they have."),
    );
    const node = pageNode(
        "Gameplay",
        ofGame,
        section("Pause by itself"),
        ...pauses.map((pause) => pause.node),
        element("div", { className: "hint" }, "Time goes on again when you close the plan, but not by itself after news."),
        section("Units"),
        unit.node,
        element("div", { className: "hint" }, "Pausing and units are kept for your next visit."),
    );
    let shown = "";
    let shownDifficulty = "";
    return {
        node,
        update() {
            const choice = look(world, "difficulty");
            ofGame.hidden = world.resource(MainMenu).open || !choice || (look(world, "topBar")?.sandbox ?? false);
            const rules = JSON.stringify(choice);
            if (choice && rules !== shownDifficulty) {
                shownDifficulty = rules;
                difficulty.show(choice);
            }
            const now = currentGameplay(world);
            const key = JSON.stringify(now);
            if (key === shown) return;
            shown = key;
            for (const { key, input } of pauses) input.checked = now[key];
            unit.input.value = now.landUnit;
        },
    };
}
