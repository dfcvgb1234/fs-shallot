import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { MainMenu } from "./main-menu";
import { removalAsked } from "./removal";
import type { Saved } from "./saves";
import { deleteSave, download, nameOf, openFrom, openProblem, openSave, saveFarm, Saving, tell } from "./saving";
import { element } from "./ui-fields";
import { type Page, pageNode, section } from "./ui-settings-rows";

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

/** One save, and what can be done with it. */
function row(world: World, saved: Saved): { node: HTMLElement; update(): void } {
    const { about, auto, id, size } = saved;
    const problem = openProblem(saved);
    const button = (text: string, title: string, act: () => void, className = "") => {
        const node = element("button", { className: `button ${className}`, title }, text);
        node.addEventListener("click", act);
        return node;
    };
    const load = button("Load", problem ?? "Go on with this farm", () => void openSave(world, id), "load-save");
    load.disabled = problem !== null;
    const get = button("Download", `Get it as a file, ${(size / 1e6).toFixed(1)} MB`, () => void download(world, saved), "download-save");
    const remove = button("Delete", "Throw this save away", () => void deleteSave(world, saved), "danger delete-save");
    const node = element(
        "div",
        { className: `save-row${auto ? " auto" : ""}` },
        element("div", { className: "save-name" }, nameOf(saved)),
        element("div", { className: "save-about" }, `${about.date} · ${formatMoney(about.money)} · saved ${when.format(about.savedAt)}`),
        element("div", { className: "save-buttons" }, load, get, remove),
        ...(problem ? [element("div", { className: "hint save-problem" }, `${problem}.`)] : []),
    );
    return { node, update: () => void (remove.textContent = removalAsked(world, `save ${id}`) ? "Sure?" : "Delete") };
}

/** The farms that are kept. During a game those of the farm that is played, with a way to save it; from the main menu all of them. */
export function savesPage(world: World): Page {
    const state = world.resource(Saving);
    const menu = world.resource(MainMenu);
    const name = element("input", { className: "control-input save-as", type: "text", spellcheck: false, maxLength: 60, placeholder: "Name of the save", ariaLabel: "Name of the save" });
    const save = element("button", { className: "button primary" }, "Save");
    const now = element("form", { className: "save-now" }, name, save);
    now.addEventListener("submit", async (event) => {
        event.preventDefault();
        const chosen = name.value.trim() || "My save";
        const problem = await saveFarm(world, chosen);
        tell(world, problem ? `The farm isn't saved. ${problem}.` : `Saved as ${chosen}.`);
        if (!problem) name.value = "";
    });
    const told = element("div", { className: "hint saves-told", role: "status" });
    const list = element("div", { className: "saves-list" });
    const hint = element("div", { className: "hint" });
    const file = element("input", { type: "file", accept: ".json,application/json", ariaLabel: "A saved farm" });
    file.addEventListener("change", () => {
        const [chosen] = file.files ?? [];
        if (chosen) void openFrom(world, chosen);
        // The same one can be chosen again.
        file.value = "";
    });
    const pick = element("button", { className: "button" }, "Load a file…");
    pick.addEventListener("click", () => file.click());
    const node = pageNode("Saves", now, told, hint, list, element("div", { className: "load-file" }, element("span", { className: "hint" }, "A farm you downloaded, here or on another computer."), pick, file));
    const title = node.querySelector(".settings-title")!;
    let shown = "";
    let rows: ReturnType<typeof row>[] = [];
    return {
        node,
        update() {
            for (const { update } of rows) update();
            const key = [state.version, menu.open, state.farm.id].join();
            if (key === shown) return;
            shown = key;
            title.textContent = menu.open ? "Your farms" : state.farm.name || "Saves";
            now.hidden = menu.open;
            save.disabled = state.busy !== null;
            save.textContent = state.busy ? "Saving…" : "Save";
            told.textContent = state.told;
            told.hidden = !state.told;
            const saves = (state.list ?? []).filter(({ about }) => menu.open || about.farm === state.farm.id);
            hint.textContent = menu.open
                ? state.list && !saves.length ? "There are no saved farms yet." : ""
                : !state.auto
                  ? "This farm isn't saved by itself."
                  : state.failed ? `The game couldn't save by itself: ${state.failed}. It keeps trying.` : "The game also saves by itself every five minutes and when you leave, and keeps the last three of those.";
            hint.hidden = !hint.textContent;
            const farms = Map.groupBy(saves, ({ about }) => about.farm);
            rows = [];
            list.replaceChildren(
                ...[...farms.values()].flatMap((own) => {
                    const made = own.map((saved) => row(world, saved));
                    rows.push(...made);
                    return [...(menu.open ? [section(own[0]!.about.farmName)] : []), ...made.map((r) => r.node)];
                }),
            );
        },
    };
}
