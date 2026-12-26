import type { World } from "@dylanebert/shallot";
import { chooseLand, MainMenu } from "./main-menu";
import { openSettings, Settings } from "./settings";
import { element } from "./ui-fields";

/** The game's name, until it has a real one. */
const TITLE = "Farming Game";

/** The main menu, over a view of the land. While it is open nothing of the game itself shows. */
export function mainMenu(world: World, container: HTMLElement): { node: HTMLElement; update(): void } {
    const menu = world.resource(MainMenu);
    const settings = world.resource(Settings);
    const start = element("button", { className: "button primary main-menu-button" }, "New game");
    start.addEventListener("click", () => chooseLand(world));
    const options = element("button", { className: "button main-menu-button" }, "Settings");
    options.addEventListener("click", () => {
        settings.page = "graphics";
        openSettings(world);
    });
    const buttons = element("div", { className: "main-menu-buttons sheet" }, start, options);
    const wait = element("div", { className: "main-menu-wait sheet", role: "status" }, "Making the land…");
    const node = element("div", { className: "main-menu" }, element("h1", { className: "main-menu-title" }, TITLE), buttons, wait);
    return {
        node,
        update() {
            container.classList.toggle("at-main-menu", menu.open);
            node.hidden = !menu.open || settings.open;
            buttons.hidden = menu.starting;
            wait.hidden = !menu.starting;
        },
    };
}
