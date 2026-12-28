import type { World } from "@dylanebert/shallot";
import { Console } from "./console";
import { DepthOfField } from "./depth-of-field";
import { FrameStats } from "./frame-stats";
import { MainMenu, startGame } from "./main-menu";
import { LEAST_RESOLUTION, Picture, SHADOWS, type Shadows } from "./picture";
import { confirmRemoval, removalAsked } from "./removal";
import { applyGraphics, closeSettings, createMap, createProblem, draftMap, type MapDraft, Settings, type SettingsPage } from "./settings";
import { farmableFraction, MAP_SIZES, PRESETS, randomSeed, Terrain, type TerrainSettings, waterFraction } from "./terrain";
import { element } from "./ui-fields";
import { icon, type IconName } from "./ui-icons";
import { Vegetation } from "./vegetation";

type NumericKey = Exclude<keyof TerrainSettings, "seed" | "size">;

interface Slider {
    key: NumericKey;
    label: string;
    min: number;
    max: number;
    step: number;
    unit?: string;
    hint?: string;
}

interface Group {
    title: string;
    hint: string;
    sliders: Slider[];
}

const GROUPS: Group[] = [
    {
        title: "Land",
        hint: "Broad shape of the ground",
        sliders: [
            { key: "flatness", label: "Flatness", min: 0, max: 1, step: 0.01, hint: "Presses the land layer toward flat plains" },
            { key: "landHeight", label: "Relief", min: 0, max: 80, step: 1, unit: "m" },
            { key: "landScale", label: "Feature size", min: 300, max: 4000, step: 50, unit: "m" },
        ],
    },
    {
        title: "Hills",
        hint: "Medium bumps on top of the land",
        sliders: [
            { key: "hillHeight", label: "Height", min: 0, max: 30, step: 0.5, unit: "m" },
            { key: "hillScale", label: "Size", min: 100, max: 1000, step: 10, unit: "m" },
            { key: "detail", label: "Roughness", min: 0, max: 2, step: 0.05, unit: "m" },
        ],
    },
    {
        title: "Mountains",
        hint: "Ridged peaks, placed by their own mask noise",
        sliders: [
            { key: "mountainCoverage", label: "Coverage", min: 0, max: 1, step: 0.01 },
            { key: "mountainHeight", label: "Height", min: 0, max: 600, step: 5, unit: "m" },
            { key: "mountainScale", label: "Size", min: 300, max: 4000, step: 50, unit: "m" },
            { key: "ridgeSharpness", label: "Ridge sharpness", min: 0, max: 1, step: 0.01 },
        ],
    },
    {
        title: "Lakes",
        hint: "Basins below the water line",
        sliders: [
            { key: "lakeCoverage", label: "Coverage", min: 0, max: 1, step: 0.01 },
            { key: "lakeDepth", label: "Depth", min: 0, max: 40, step: 0.5, unit: "m" },
            { key: "lakeScale", label: "Size", min: 150, max: 2000, step: 25, unit: "m" },
        ],
    },
    {
        title: "Rivers",
        hint: "Winding channels with low banks",
        sliders: [
            { key: "riverWidth", label: "Width", min: 0, max: 1, step: 0.01 },
            { key: "riverDepth", label: "Depth", min: 0, max: 15, step: 0.25, unit: "m" },
            { key: "riverScale", label: "Meander size", min: 500, max: 4000, step: 50, unit: "m" },
        ],
    },
    {
        title: "Coast",
        hint: "How much the map edge sinks into the sea",
        sliders: [{ key: "coast", label: "Island", min: 0, max: 1, step: 0.01 }],
    },
    {
        title: "Surfaces",
        hint: "Where sand, grass, rock and snow meet",
        sliders: [
            { key: "beachHeight", label: "Beach top", min: 0, max: 10, step: 0.1, unit: "m" },
            { key: "rockLine", label: "Rock line", min: 20, max: 300, step: 1, unit: "m" },
            { key: "snowLine", label: "Snow line", min: 40, max: 600, step: 1, unit: "m" },
        ],
    },
];

/** What grows on a new map. Grass is a matter of drawing speed too, so it is on the Graphics page. */
const PLANTS = [
    { key: "trees", label: "Trees", hint: "Share of the map under forest" },
    { key: "bushes", label: "Bushes", hint: "How many bushes grow along forest edges, near water and in the open" },
] as const;

/** Every shortcut, by what it is for. Keys that belong together are parted by spaces. */
const CONTROLS: { title: string; rows: [keys: string, what: string][] }[] = [
    {
        title: "Looking around",
        rows: [
            ["W A S D, arrows, screen edge", "Move over the map"],
            ["Right-drag", "Drag the map"],
            ["Q E, middle-drag", "Turn the view"],
            ["Wheel, + −", "Zoom"],
        ],
    },
    {
        title: "The farm",
        rows: [
            ["Left-click", "Select a field, building, road or machine"],
            ["Del, twice", "Delete what is selected"],
            ["Space", "Pause"],
            ["V", "Shop"],
            ["Esc", "Put away, deselect or close; with nothing left, this menu"],
        ],
    },
    {
        title: "Building",
        rows: [
            ["L", "Plan and build"],
            ["F", "Field"],
            ["P", "Ground: asphalt, gravel, dirt, grass"],
            ["G", "Roads"],
            ["B", "Vehicle barn and parking spaces"],
            ["H", "Hedges, fences and gates"],
            ["N, X", "Plant, clear plants"],
            ["T", "Shape the terrain"],
        ],
    },
    {
        title: "With a tool in hand",
        rows: [
            ["The same key again", "The next tool of its kind"],
            ["Enter, double-click", "Finish what you draw"],
            ["Backspace", "Take back the last point"],
            ["R, Shift+R, Ctrl+wheel", "Turn a building"],
            ["C", "Straight, curved or smooth road"],
            ["[ ]", "Brush size"],
        ],
    },
    { title: "For debugging", rows: [["Key left of 1, F2", "Console"]] },
];

function format(value: number, step: number, unit = ""): string {
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
    return `${value.toFixed(digits)}${unit ? ` ${unit}` : ""}`;
}

/** A labelled slider with its value beside it. `show` moves it to a value set elsewhere. */
function sliderRow({ label, min, max, step, unit, hint }: Omit<Slider, "key">, change: (value: number) => void): { node: HTMLElement; input: HTMLInputElement; show(value: number): void } {
    const input = element("input", { type: "range", min: String(min), max: String(max), step: String(step) });
    const readout = element("span", { className: "value" });
    const write = (value: number) => (readout.textContent = format(value, step, unit));
    input.addEventListener("input", () => {
        change(Number(input.value));
        write(Number(input.value));
    });
    const node = element("label", { className: "slider", title: hint ?? "" }, element("span", { className: "slider-head" }, element("span", {}, label), readout), input);
    return {
        node,
        input,
        show(value) {
            input.value = String(value);
            write(value);
        },
    };
}

function switchRow(label: string, change: (on: boolean) => void): { node: HTMLElement; input: HTMLInputElement } {
    const input = element("input", { type: "checkbox" });
    input.addEventListener("change", () => change(input.checked));
    return { node: element("label", { className: "switch-row" }, input, element("span", { className: "switch" }), element("span", {}, label)), input };
}

interface Page {
    node: HTMLElement;
    update(): void;
}

const pageNode = (title: string, ...children: (Node | string)[]) =>
    element("div", { className: "settings-page" }, element("h2", { className: "settings-title" }, title), ...children);
const section = (title: string) => element("div", { className: "settings-section" }, title);

const SHADOW_LABELS: Record<Shadows, string> = { sharp: "Sharp", soft: "Softer, quicker to draw", off: "None" };

function graphicsPage(world: World): Page {
    const effect = world.resource(DepthOfField);
    const stats = world.resource(FrameStats);
    const { settings } = world.resource(Vegetation);
    const blur = switchRow("Depth of field", (depthOfField) => applyGraphics(world, { depthOfField }));
    const strength = sliderRow({ label: "Strength", min: 0, max: 1, step: 0.01 }, (value) => applyGraphics(world, { blur: value }));
    const grass = sliderRow({ label: "Thickness", min: 0, max: 1, step: 0.01 }, (value) => applyGraphics(world, { grass: value }));
    const picture = world.resource(Picture);
    const resolution = sliderRow({ label: "Resolution", min: LEAST_RESOLUTION * 100, max: 100, step: 5, unit: "%" }, (value) => applyGraphics(world, { resolution: value / 100 }));
    const shadows = element("select", { className: "control-input", ariaLabel: "Shadows" });
    for (const kind of SHADOWS) shadows.append(element("option", { value: kind }, SHADOW_LABELS[kind]));
    shadows.addEventListener("change", () => applyGraphics(world, { shadows: shadows.value as Shadows }));
    const fps = switchRow("Show frames per second", (on) => applyGraphics(world, { fps: on }));
    const node = pageNode(
        "Graphics",
        section("Focus"),
        blur.node,
        element("div", { className: "hint" }, "Blurs what is nearer and further than the point in the middle. It fades out as you zoom out."),
        strength.node,
        section("Grass"),
        grass.node,
        element("div", { className: "hint" }, "Less grass is quicker to draw; 0 turns it off."),
        section("Shadows"),
        shadows,
        section("Speed"),
        resolution.node,
        element("div", { className: "hint" }, "A lower resolution is quicker to draw, most of all on a large screen. The panels stay sharp."),
        fps.node,
        element("div", { className: "hint" }, "These choices are kept for your next visit."),
    );
    let shown = "";
    return {
        node,
        // The console changes some of these too.
        update() {
            const key = [effect.enabled, effect.strength, settings.grass, picture.resolution, picture.shadows, stats.shown].join();
            if (key === shown) return;
            shown = key;
            blur.input.checked = effect.enabled;
            strength.input.disabled = !effect.enabled;
            strength.show(effect.strength);
            grass.show(settings.grass);
            resolution.show(Math.round(picture.resolution * 100));
            shadows.value = picture.shadows;
            fps.input.checked = stats.shown;
        },
    };
}

function controlsPage(): Page {
    const node = pageNode(
        "Controls",
        ...CONTROLS.flatMap(({ title, rows }) => [
            section(title),
            element(
                "div",
                {},
                ...rows.map(([keys, what]) => element("div", { className: "controls-row" }, element("span", { className: "controls-keys" }, keys), element("span", {}, what))),
            ),
        ]),
    );
    return { node, update() {} };
}

function mapPage(world: World): Page {
    const state = world.resource(Settings);
    const terrain = world.resource(Terrain);

    const size = element("select", { className: "control-input" });
    for (const value of MAP_SIZES) size.append(element("option", { value: String(value) }, `${value / 1024} × ${value / 1024} km`));
    size.addEventListener("change", () => draftMap(world, { size: Number(size.value) }));
    const preset = element("select", { className: "control-input" });
    preset.append(element("option", { value: "" }, "Choose a preset…"));
    for (const name of Object.keys(PRESETS)) preset.append(element("option", { value: name }, name));
    preset.addEventListener("change", () => {
        const chosen = PRESETS[preset.value];
        if (chosen) draftMap(world, chosen);
    });
    const seedText = () => state.draft.seed.toString(16).padStart(8, "0");
    const seed = element("input", { className: "control-input seed", type: "text", spellcheck: false, maxLength: 8, ariaLabel: "Seed" });
    // Read as it is typed: a click on Create map must not come too soon for it.
    seed.addEventListener("input", () => {
        if (/^[0-9a-f]{1,8}$/i.test(seed.value)) state.draft.seed = Number.parseInt(seed.value, 16);
    });
    seed.addEventListener("change", () => (seed.value = seedText()));
    const dice = element("button", { className: "button dice", title: "Another seed" }, icon("dice"), "Random");
    dice.addEventListener("click", () => draftMap(world, { seed: randomSeed() }));

    const repossession = switchRow("The bank takes back what isn't paid for", (on) => (state.draft.repossession = on));
    repossession.node.classList.add("repossession");

    type SliderKey = Exclude<keyof MapDraft, "repossession">;
    const sliders: { key: SliderKey; show(value: number): void }[] = [];
    const slider = (key: SliderKey, spec: Omit<Slider, "key">) => {
        const row = sliderRow(spec, (value) => {
            state.draft[key] = value;
            // It is no longer the preset.
            preset.value = "";
        });
        sliders.push({ key, show: row.show });
        return row.node;
    };
    const plants = PLANTS.map(({ key, ...spec }) => slider(key, { ...spec, min: 0, max: 1, step: 0.01 }));
    const groups = GROUPS.map(({ title, hint, sliders }) =>
        element("details", { className: "section" }, element("summary", { title: hint }, title), element("div", { className: "hint" }, hint), ...sliders.map(({ key, ...spec }) => slider(key, spec))),
    );

    const stats = element("div", { className: "hint stats" });
    const note = element("div", { className: "hint create-note" });
    const create = element("button", { className: "button primary create" }, "Create map");
    const menu = world.resource(MainMenu);
    create.addEventListener("click", () => (menu.open ? startGame(world) : createMap(world)));
    const node = pageNode(
        "New map",
        stats,
        element("label", { className: "row" }, element("span", {}, "Size"), size),
        element("label", { className: "row" }, element("span", {}, "Preset"), preset),
        element("div", { className: "row" }, element("span", {}, "Seed"), element("span", { className: "seed-row" }, seed, dice)),
        section("Rules"),
        repossession.node,
        element("div", { className: "hint" }, "Leave a loan overdue for three months, and what it paid for is sold. Without this you only lose credit."),
        section("Plants"),
        ...plants,
        section("Landscape"),
        element("div", {}, ...groups),
        element("div", { className: "create-map" }, note, create),
    );
    const title = node.querySelector(".settings-title")!;
    let shownDraft = -1;
    let shownMap = "";
    let shownCreate = "";
    return {
        node,
        update() {
            const { map } = terrain;
            const version = `${terrain.version}.${terrain.settled}.${menu.open}`;
            if (map && version !== shownMap) {
                shownMap = version;
                stats.textContent = `${menu.open ? "The land behind the menu" : "The map you are on"}: ${(farmableFraction(map) * 100).toFixed(0)}% can be farmed, ${(waterFraction(map) * 100).toFixed(0)}% is water.`;
            }
            const problem = createProblem(world);
            title.textContent = menu.open ? "Your land" : "New map";
            const asked = removalAsked(world, "map");
            const key = `${problem}:${asked}:${menu.open}`;
            if (key !== shownCreate) {
                shownCreate = key;
                create.disabled = problem !== null;
                create.textContent = menu.open ? "Start farming" : asked ? "Sure? Create it" : "Create map";
                note.textContent = menu.open ? "Start on the land you saw, or change it first." : problem ? `${problem}.` : "This starts a new game on the new land. The farm you have is lost.";
            }
            if (state.version === shownDraft) return;
            shownDraft = state.version;
            const { draft } = state;
            repossession.input.checked = draft.repossession;
            size.value = String(draft.size);
            seed.value = seedText();
            const is = Object.entries(PRESETS).find(([, values]) => Object.entries(values).every(([k, value]) => draft[k as keyof MapDraft] === value));
            preset.value = is?.[0] ?? "";
            for (const { key, show } of sliders) show(draft[key]);
        },
    };
}

const PAGES: { page: SettingsPage; title: string; icon: IconName }[] = [
    { page: "graphics", title: "Graphics", icon: "graphics" },
    { page: "controls", title: "Controls", icon: "controls" },
    { page: "map", title: "New map", icon: "map" },
];

/** The menu under Esc: graphics, the shortcuts, and making a new map. The main menu opens it too, for its settings or for the land of a new game. */
export function settingsWindow(world: World): { node: HTMLElement; update(): void; dispose(): void } {
    const state = world.resource(Settings);
    const pages: Record<SettingsPage, Page> = { graphics: graphicsPage(world), controls: controlsPage(), map: mapPage(world) };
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
            pages.graphics.update();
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
            node.remove();
        },
    };
}
