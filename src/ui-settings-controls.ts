import { element } from "./ui-fields";
import { type Page, pageNode, section } from "./ui-settings-rows";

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

export function controlsPage(): Page {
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
