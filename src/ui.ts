import type { World } from "@dylanebert/shallot";
import { FrameStats } from "./frame-stats";
import { Picture } from "./picture";
import { openSettings } from "./settings";
import { answers } from "./protocol";
import { Shortcuts } from "./shortcuts";
import { auctionNote, auctionWindow } from "./ui-auction";
import { bankNote, bankPanel } from "./ui-bank";
import { buildBar } from "./ui-build";
import { consolePanel } from "./ui-console";
import { contractsNote, contractsPanel } from "./ui-contracts";
import { decorCard } from "./ui-decor";
import { dockBar } from "./ui-dock";
import { economyBar } from "./ui-economy";
import { element, fieldCard, fieldsPanel, refreshDeleteButtons } from "./ui-fields";
import { icon } from "./ui-icons";
import { refreshKeys } from "./ui-keys";
import { landPanel, plotCard } from "./ui-land";
import { loanWindow } from "./ui-loan";
import { machinesPanel } from "./ui-machines";
import { mainMenu } from "./ui-main-menu";
import { overlaysPanel } from "./ui-overlays";
import { pathOverlay } from "./ui-paths";
import { planPanel } from "./ui-plan";
import { settingsWindow } from "./ui-settings";
import { shopWindow } from "./ui-shop";
import { roadCard, structureCard } from "./ui-structures";
import { vehicleCard } from "./ui-vehicle";
import { weatherPanel } from "./ui-weather";

/** FPS readout in the bottom-left corner: engine frames counted over half-second windows. */
function fpsCounter(world: World): { node: HTMLElement; frame(now: number): void } {
    const stats = world.resource(FrameStats);
    const value = element("span", { className: "fps-value" }, "–");
    const detail = element("span", { className: "fps-detail" });
    const node = element("div", { className: "fps sheet", hidden: true }, value, " FPS", detail);
    let windowStart = performance.now();
    let framesAtStart = stats.frames;
    return {
        node,
        frame(now) {
            node.hidden = !stats.shown;
            const elapsed = now - windowStart;
            if (elapsed < 500) return;
            const frames = stats.frames - framesAtStart;
            const fps = (frames * 1000) / elapsed;
            value.textContent = fps.toFixed(0);
            detail.textContent =
                frames > 0
                    ? ` · ${(elapsed / frames).toFixed(1)} ms avg · ${stats.worstMs.toFixed(1)} ms worst`
                    : " · engine not running";
            node.dataset.level = fps >= 55 ? "good" : fps >= 30 ? "ok" : "bad";
            windowStart = now;
            framesAtStart = stats.frames;
            stats.worstMs = 0;
        },
    };
}

/** Milliseconds between refreshes of the panels, and how long after the player did something they are refreshed on every frame. */
const REFRESH = 100;
const TOUCHED = 300;
const INPUTS = ["pointerdown", "pointerup", "click", "keydown", "keyup", "input", "change"] as const;

/** Pixels of the panels' own below which they make room for each other: narrower than this, or lower. */
const NARROW = 1180;
const LOW = 620;

/** Keep the panels as large as the player wants them, on as much room as the window then has for them. */
function sizing(world: World, container: HTMLElement, sheet: HTMLElement): () => void {
    const picture = world.resource(Picture);
    let shown = "";
    return () => {
        const size = picture.interfaceSize;
        const [width, height] = [container.clientWidth / size, container.clientHeight / size];
        const key = [size, width, height].join();
        if (key === shown) return;
        shown = key;
        sheet.style.setProperty("zoom", String(size));
        sheet.style.setProperty("--interface-size", String(size));
        sheet.style.setProperty("--page-width", `${width}px`);
        sheet.style.setProperty("--page-height", `${height}px`);
        sheet.classList.toggle("narrow", width <= NARROW);
        sheet.classList.toggle("low", height <= LOW);
    };
}

/** Everything over the map: the top bar, the dock and its panels, the cards, and the menu. Mounted through runApp's `ui`. */
export function hud(container: HTMLElement, world: World): () => void {
    const fps = fpsCounter(world);
    const card = fieldCard(world);
    const barnCard = structureCard(world);
    const vehicle = vehicleCard(world);
    const road = roadCard(world);
    const decor = decorCard(world);
    const plot = plotCard(world);
    const note = auctionNote(world);
    const auction = auctionWindow(world);
    const bank = bankNote(world);
    const deals = contractsNote(world);
    const loan = loanWindow(world);
    const plan = planPanel(world);
    const paths = pathOverlay(world);
    const shop = shopWindow(world);
    const commands = consolePanel(world);
    const settings = settingsWindow(world);
    const economy = economyBar(world);
    const sheet = element("div", { className: "hud" });
    const fit = sizing(world, container, sheet);
    const title = mainMenu(world, sheet);
    const overlays = overlaysPanel(world);
    const foot = [buildBar(world), fieldsPanel(world), machinesPanel(world), landPanel(world), overlays, contractsPanel(world), bankPanel(world), weatherPanel(world), dockBar(world)];
    const menu = element("button", { className: "button menu-button", title: "Menu: settings, saves and new map (Esc)", ariaLabel: "Menu" }, icon("menu"));
    menu.addEventListener("click", () => openSettings(world));

    const nodes = [
        paths.labels,
        fps.node,
        paths.panel,
        card.node,
        barnCard.node,
        vehicle.node,
        road.node,
        decor.node,
        plot.node,
        economy.node,
        menu,
        plan.node,
        element("div", { className: "foot" }, ...foot.map((part) => part.node)),
        element("div", { className: "notes" }, note.node, bank.node, deals.node),
        shop.node,
        auction.node,
        loan.node,
        title.node,
        settings.node,
        commands.node,
    ];
    const cards = [card.node, barnCard.node, road.node, decor.node, ...foot.map((part) => part.node)];
    // A clicked button would take the next Space for itself, which pauses the game.
    for (const node of nodes)
        node.addEventListener("click", ({ target }) => {
            if (target instanceof Element) target.closest("button")?.blur();
        });
    // Letters typed into a name or the seed are text, not shortcuts: keep them from the game's own key listener.
    for (const node of nodes)
        node.addEventListener("keydown", (event) => {
            const { target } = event;
            if (target instanceof HTMLInputElement && target.type !== "range" && target.type !== "checkbox") event.stopPropagation();
        });
    sheet.append(...nodes);
    container.append(sheet);

    /** What follows the map or the pointer, on every frame. */
    const following = [paths, overlays];
    const parts = [barnCard, vehicle, road, decor, plot, note, auction, bank, deals, loan, economy, plan, ...foot.filter((part) => part !== overlays), shop, commands, title, settings];
    let updated = 0;
    let touched = 0;
    let answered = 0;
    /** frames to refresh in because of an answer */
    let fresh = 0;
    let keys = -1;
    const update = () => {
        updated = performance.now();
        card.update();
        for (const part of parts) part.update();
        refreshDeleteButtons(world, cards);
        const { version } = world.resource(Shortcuts);
        if (version !== keys) refreshKeys(world, sheet);
        keys = version;
    };
    let frame = 0;
    // What a click or key does may only show a few frames later.
    const touch = () => (touched = performance.now());
    for (const type of INPUTS) window.addEventListener(type, touch, { capture: true, passive: true });
    const tick = (now: number) => {
        fps.frame(now);
        fit();
        for (const part of following) part.update();
        const time = performance.now();
        // A card that opens waits for its answer, which may come after that. What was waiting for one may do something
        // with it first, such as pick what was built, so the next frame shows it as well.
        const news = answers(world);
        if (news !== answered) fresh = 2;
        answered = news;
        if (time - updated >= REFRESH || time - touched < TOUCHED || fresh > 0) update();
        fresh = Math.max(0, fresh - 1);
        frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    fit();
    update();

    return () => {
        cancelAnimationFrame(frame);
        for (const type of INPUTS) window.removeEventListener(type, touch, { capture: true });
        settings.dispose();
        commands.dispose();
        sheet.remove();
    };
}
