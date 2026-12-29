import type { Plugin, World } from "@dylanebert/shallot";
import { setInputEnabled } from "@dylanebert/shallot/input";
import { LandView } from "./countryside/land-view";
import { look, send } from "./protocol";
import { lookAtStart, RtsCamera, RtsCameraPlugin } from "./rts-camera";
import { Scenery } from "./seasons";
import { beginFarm } from "./saving";
import { applyDraft, closeSettings, openSettings, Settings, SettingsPlugin } from "./settings";

/** The menu before a game: its land lies behind it, with the camera going slowly around. */
export const MainMenu = {
    create: () => ({
        open: false,
        /** a game was asked for, and starts as soon as its land is made */
        starting: false,
    }),
};

/** Radians a second the camera goes around: once in three and a half minutes. */
const TURN = 0.03;
/** Meters from what it looks at, and radians down: low enough to see the horizon, and on the gentle ground around the start (see startPoint), clear of any cliff. */
const DISTANCE = 82;
const PITCH = (15 * Math.PI) / 180;
/** The land is shown in June, whatever the date a game starts on. */
const MONTH_SHOWN = 5.3;

/** Open the main menu. No time passes, no land is outlined, and the game hears no keys or mouse. */
export function openMainMenu(world: World): void {
    world.resource(MainMenu).open = true;
    send(world, { type: "pause", on: true });
    world.resource(Scenery).month = MONTH_SHOWN;
    world.resource(LandView).hidden = true;
    setInputEnabled(world, false);
    const camera = world.resource(RtsCamera);
    camera.pitch = PITCH;
    camera.distance = camera.shownDistance = DISTANCE;
}

/** Choose the land of a new game, starting from the one behind the menu. */
export function chooseLand(world: World): void {
    openSettings(world);
    world.resource(Settings).page = "map";
}

/** Choose a farm to go on with. */
export function chooseSave(world: World): void {
    openSettings(world);
    world.resource(Settings).page = "saves";
}

/** Start a game on the drafted land. */
export async function startGame(world: World): Promise<void> {
    const applied = applyDraft(world);
    closeSettings(world);
    // The menu under Esc opens on its first page.
    world.resource(Settings).page = "graphics";
    // The land behind the menu is finished too, until the other is asked for.
    await applied;
    world.resource(MainMenu).starting = true;
}

/** Hand the land over to the player. */
function play(world: World): void {
    const menu = world.resource(MainMenu);
    menu.open = menu.starting = false;
    beginFarm(world, world.resource(Settings).farmName);
    send(world, { type: "pause", on: false });
    world.resource(Scenery).month = null;
    world.resource(LandView).hidden = false;
    setInputEnabled(world, true);
    const camera = world.resource(RtsCamera);
    camera.pitch = null;
    camera.yaw = Math.PI / 4;
    lookAtStart(world);
}

export const MainMenuPlugin: Plugin = {
    name: "MainMenu",
    dependencies: [RtsCameraPlugin, SettingsPlugin],
    systems: [
        {
            name: "MainMenu/Show",
            update(world) {
                const menu = world.resource(MainMenu);
                if (!menu.open) return;
                if (menu.starting && look(world, "map")?.finished) return play(world);
                const camera = world.resource(RtsCamera);
                camera.distance = DISTANCE;
                camera.yaw += Math.min(world.time.realDeltaTime, 0.1) * TURN;
            },
        },
    ],
};
