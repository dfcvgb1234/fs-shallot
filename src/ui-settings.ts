import type { World } from "@dylanebert/shallot";
import { Console } from "./console";
import { MainMenu } from "./main-menu";
import { confirmRemoval, removalAsked } from "./removal";
import { closeSettings, Settings, type SettingsPage } from "./settings";
import { element } from "./ui-fields";
import { icon, type IconName } from "./ui-icons";
import { audioPage } from "./ui-settings-audio";
import { controlsPage } from "./ui-settings-controls";
import { gameplayPage } from "./ui-settings-gameplay";
import { graphicsPage } from "./ui-settings-graphics";
import { mapPage } from "./ui-settings-map";
import type { Page } from "./ui-settings-rows";

const PAGES: { page: SettingsPage; title: string; icon: IconName }[] = [
    { page: "graphics", title: "Graphics", icon: "graphics" },
    { page: "audio", title: "Audio", icon: "audio" },
    { page: "controls", title: "Controls", icon: "controls" },
    { page: "gameplay", title: "Gameplay", icon: "gameplay" },
    { page: "map", title: "New map", icon: "map" },
];

/** The menu under Esc: the player's choices, and making a new map. The main menu opens it too, for its settings or for the land of a new game. */
export function settingsWindow(world: World): { node: HTMLElement; update(): void; dispose(): void } {
    const state = world.resource(Settings);
    const controls = controlsPage(world);
    const pages: Record<SettingsPage, Page> = { graphics: graphicsPage(world), audio: audioPage(world), controls, gameplay: gameplayPage(world), map: mapPage(world) };
    const tabs = PAGES.map(({ page, title, icon: drawing }) => {
        const button = element("button", { className: "button settings-tab" }, icon(drawing), title);
        button.addEventListener("click", () => (state.page = page));
        return { page, button };
    });
    const resume = element("button", { className: "button settings-tab resume", title: "Close the menu (Esc)" }, icon("resume"));
    const resumeText = document.createTextNode("Resume");
    resume.append(resumeText);
    resume.addEventListener("click", () => closeSettings(world));
    const menu = world.resource(MainMenu);
    const quit = element("button", { className: "button settings-tab quit" }, "Main menu");
    // Nothing is saved, so the farm is gone: a fresh page is a fresh game.
    quit.addEventListener("click", () => {
        if (confirmRemoval(world, "farm")) location.assign(location.pathname);
    });
    const heading = element("div", { className: "settings-title" }, "Paused");
    const box = element(
        "div",
        { className: "settings-window sheet", role: "dialog", ariaModal: "true", ariaLabel: "Menu", tabIndex: -1 },
        element("div", { className: "settings-nav" }, heading, ...tabs.map((t) => t.button), quit, resume),
        ...Object.values(pages).map(({ node }) => node),
    );
    const node = element("div", { className: "settings", hidden: true }, box);

    // The game hears nothing while the menu is open, so the menu listens for its own way out.
    const onKey = (event: KeyboardEvent) => {
        if (event.code !== "Escape" || world.resource(Console).open) return;
        // Held down it repeats, and would open and close the menu in turn.
        if (!state.open && !event.repeat) return;
        event.stopPropagation();
        if (!event.repeat) closeSettings(world);
    };
    window.addEventListener("keydown", onKey, true);

    return {
        node,
        update() {
            if (node.hidden === state.open) {
                node.hidden = !state.open;
                if (state.open) box.focus();
                else if (document.activeElement instanceof HTMLElement && node.contains(document.activeElement)) document.activeElement.blur();
            }
            // The statistics of the map are kept up with even while it is closed.
            pages.map.update();
            if (!state.open) return;
            if (state.page !== "map") pages[state.page].update();
            const starting = menu.open && state.page === "map";
            heading.textContent = starting ? "New game" : menu.open ? "Settings" : "Paused";
            resumeText.data = menu.open ? "Back" : "Resume";
            quit.hidden = menu.open;
            quit.textContent = removalAsked(world, "farm") ? "Sure? The farm is lost" : "Main menu";
            for (const { page, button } of tabs) {
                button.hidden = menu.open && (starting || page === "map");
                button.classList.toggle("active", page === state.page);
                pages[page].node.hidden = page !== state.page;
            }
        },
        dispose() {
            window.removeEventListener("keydown", onKey, true);
            controls.dispose();
            node.remove();
        },
    };
}
