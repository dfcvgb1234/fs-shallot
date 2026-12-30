import type { World } from "@dylanebert/shallot";
import { chooseLand, chooseSave, MainMenu } from "./main-menu";
import { openProblem, openSave, Saving } from "./saving";
import { openSettings, Settings } from "./settings";
import { element } from "./ui-fields";

/** The game's name, until it has a real one. */
const TITLE = "Farming Game";

/** The main menu, over a view of the land. While it is open nothing of the game itself shows. */
export function mainMenu(world: World, container: HTMLElement): { node: HTMLElement; update(): void } {
    const menu = world.resource(MainMenu);
    const settings = world.resource(Settings);
    const saving = world.resource(Saving);
    const which = element("span", { className: "main-menu-which" });
    const resume = element("button", { className: "button primary main-menu-button resume-farm", hidden: true }, "Continue", which);
    /** the last farm that can be opened */
    const latest = () => saving.list?.find((saved) => !openProblem(saved));
    resume.addEventListener("click", () => {
        const saved = latest();
        if (saved) void openSave(world, saved.id);
    });
    const start = element("button", { className: "button main-menu-button" }, "New game");
    start.addEventListener("click", () => chooseLand(world));
    const load = element("button", { className: "button main-menu-button" }, "Load game");
    load.addEventListener("click", () => chooseSave(world));
    const options = element("button", { className: "button main-menu-button" }, "Settings");
    options.addEventListener("click", () => {
        settings.page = "graphics";
        openSettings(world);
    });
    const buttons = element("div", { className: "main-menu-buttons sheet" }, resume, start, load, options);
    const wait = element("div", { className: "main-menu-wait sheet", role: "status" }, "Making the land…");
    const told = element("div", { className: "main-menu-told sheet", role: "status" });
    let shown = -1;
    const node = element("div", { className: "main-menu" }, element("h1", { className: "main-menu-title" }, TITLE), buttons, wait, told);
    return {
        node,
        update() {
            container.classList.toggle("at-main-menu", menu.open);
            node.hidden = !menu.open || settings.open;
            buttons.hidden = menu.starting;
            wait.hidden = !menu.starting;
            if (saving.version === shown) return;
            shown = saving.version;
            const saved = latest();
            resume.hidden = !saved;
            start.classList.toggle("primary", !saved);
            which.textContent = saved ? `${saved.about.farmName}, ${saved.about.date}` : "";
            told.hidden = !saving.told;
            told.textContent = saving.told;
        },
    };
}
