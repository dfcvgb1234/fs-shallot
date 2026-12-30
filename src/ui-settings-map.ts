import type { World } from "@dylanebert/shallot";
import { MainMenu, startGame } from "./main-menu";
import { latest } from "./protocol";
import { removalAsked } from "./removal";
import { leaveAsked, Saving } from "./saving";
import { createMap, createProblem, draftMap, type MapDraft, Settings } from "./settings";
import { MAP_SIZES, PRESETS, randomSeed, type TerrainSettings } from "./terrain";
import { element } from "./ui-fields";
import { icon } from "./ui-icons";
import { difficultyRows } from "./ui-settings-difficulty";
import { type Page, pageNode, section, type Slider, sliderRow } from "./ui-settings-rows";

type NumericKey = Exclude<keyof TerrainSettings, "seed" | "size">;

type MapSlider = Slider & { key: NumericKey };

interface Group {
    title: string;
    hint: string;
    sliders: MapSlider[];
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

export function mapPage(world: World): Page {
    const state = world.resource(Settings);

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
    const farm = element("input", { className: "control-input farm-name", type: "text", spellcheck: false, maxLength: 40, ariaLabel: "Name of the farm" });
    farm.addEventListener("input", () => (state.farmName = farm.value));
    const dice = element("button", { className: "button dice", title: "Another seed" }, icon("dice"), "Random");
    dice.addEventListener("click", () => draftMap(world, { seed: randomSeed() }));

    const difficulty = difficultyRows(false, (change) => draftMap(world, { difficulty: { ...state.draft.difficulty, ...change } }));

    type SliderKey = Exclude<keyof MapDraft, "difficulty">;
    const sliders: { key: SliderKey; show(value: number): void }[] = [];
    const slider = (key: SliderKey, spec: Slider) => {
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
        element("label", { className: "row" }, element("span", {}, "Farm"), farm),
        element("label", { className: "row" }, element("span", {}, "Size"), size),
        element("label", { className: "row" }, element("span", {}, "Preset"), preset),
        element("div", { className: "row" }, element("span", {}, "Seed"), element("span", { className: "seed-row" }, seed, dice)),
        section("Difficulty"),
        element("div", { className: "hint" }, "Everything but the starting money can still be changed during the game, on the Gameplay page."),
        ...difficulty.nodes,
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
            const worth = latest(world, "mapWorth");
            const version = `${worth?.version}.${menu.open}`;
            if (worth && version !== shownMap) {
                shownMap = version;
                stats.textContent = `${menu.open ? "The land behind the menu" : "The map you are on"}: ${(worth.farmable * 100).toFixed(0)}% can be farmed, ${(worth.water * 100).toFixed(0)}% is water.`;
            }
            const problem = createProblem(world);
            title.textContent = menu.open ? "Your land" : "New map";
            const asked = removalAsked(world, "map");
            const unsaved = leaveAsked(world);
            const { auto, busy, told } = world.resource(Saving);
            const key = [problem, asked, menu.open, unsaved, auto, busy !== null, told].join(":");
            if (key !== shownCreate) {
                shownCreate = key;
                create.disabled = problem !== null || busy !== null;
                create.textContent = menu.open ? "Start farming" : busy ? "Saving…" : unsaved || asked ? "Sure? Create it" : "Create map";
                note.textContent = menu.open ? "Start on the land you saw, or change it first." : problem ? `${problem}.` : unsaved && told ? told : `This starts a new game on the new land. ${auto ? "The farm you have is saved first." : "The farm you have is lost, unless you save it."}`;
            }
            if (state.version === shownDraft) return;
            shownDraft = state.version;
            const { draft } = state;
            difficulty.show(draft.difficulty);
            size.value = String(draft.size);
            seed.value = seedText();
            farm.value = state.farmName;
            const is = Object.entries(PRESETS).find(([, values]) => Object.entries(values).every(([k, value]) => draft[k as keyof MapDraft] === value));
            preset.value = is?.[0] ?? "";
            for (const { key, show } of sliders) show(draft[key]);
        },
    };
}
