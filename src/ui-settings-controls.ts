import type { World } from "@dylanebert/shallot";
import { applyControls, currentControls, VIEW_SPEEDS } from "./controls";
import { Console } from "./console";
import { type Action, ACTIONS, changedKeys, giveKey, isFixed, keyName, MOST_KEYS, resetKeys, Shortcuts, SPEED_KEYS, takeKey } from "./shortcuts";
import { element } from "./ui-fields";
import { type Page, pageNode, section, sliderRow, switchRow } from "./ui-settings-rows";

/** Every shortcut, by what it is for: the ones that can be changed, and as text the ones that can't. */
const SHORTCUTS: { title: string; actions: Action[]; fixed: [keys: string, what: string][] }[] = [
    {
        title: "Looking around",
        actions: ["forward", "back", "left", "right", "turnLeft", "turnRight", "zoomIn", "zoomOut"],
        fixed: [
            ["Right-drag", "Drag the map"],
            ["Middle-drag", "Turn the view"],
            ["Wheel", "Zoom"],
        ],
    },
    {
        title: "The farm",
        actions: ["pause", ...SPEED_KEYS, "shop", "remove"],
        fixed: [
            ["Left-click", "Select a field, building, road or machine"],
            ["Esc", "Put away, deselect or close; with nothing left, this menu"],
        ],
    },
    { title: "Building", actions: ["build", "field", "ground", "roads", "parking", "fences", "plants", "clearPlants", "terrain"], fixed: [["The same key again", "The next tool of its kind"]] },
    {
        title: "With a tool in hand",
        actions: ["turn", "roadShape", "smallerBrush", "largerBrush"],
        fixed: [
            ["Ctrl+wheel", "Turn a building"],
            ["Enter, double-click", "Finish what you draw"],
            ["Backspace", "Take back the last point"],
            ["Shift", "Lower the ground instead of raising it"],
        ],
    },
    { title: "For debugging", actions: [], fixed: [["Key left of 1, F2", "Console"]] },
];

/** A shortcut and its keys. A click on one asks for another in its place. */
function shortcutRow(world: World, action: Action): { node: HTMLElement; update(): void } {
    const state = world.resource(Shortcuts);
    const places = Array.from({ length: MOST_KEYS }, (_, place) => {
        const button = element("button", { className: "button shortcut-key" });
        button.addEventListener("click", () => (state.asking = { action, place }));
        return button;
    });
    const note = element("div", { className: "hint shortcut-note" });
    const node = element("div", { className: "shortcut-row" }, element("span", {}, ACTIONS[action].what), ...places, note);
    node.dataset.shortcut = action;
    return {
        node,
        update() {
            const keys = state.keys[action];
            for (const [place, button] of places.entries()) {
                const asked = state.asking?.action === action && state.asking.place === place;
                const code = keys[place];
                button.textContent = asked ? "Press a key" : code ? keyName(world, code) : "–";
                button.title = code ? "Change this key" : "Add a key";
                button.classList.toggle("active", asked);
                button.classList.toggle("empty", !code);
            }
            const lost = state.lost.get(action);
            note.hidden = !lost;
            if (lost) note.textContent = `${keyName(world, lost.code)} is now for: ${ACTIONS[lost.to].what}`;
        },
    };
}

export function controlsPage(world: World): Page & { dispose(): void } {
    const state = world.resource(Shortcuts);
    const speeds = (
        [
            ["moveSpeed", "Moving"],
            ["turnSpeed", "Turning"],
            ["zoomSpeed", "Zooming"],
        ] as const
    ).map(([key, label]) => ({
        key,
        ...sliderRow({ label, min: VIEW_SPEEDS.least * 100, max: VIEW_SPEEDS.most * 100, step: 5, unit: "%" }, (value) => applyControls(world, { [key]: value / 100 })),
    }));
    const edges = switchRow("Move at the edge of the screen", (on) => applyControls(world, { edges: on }));
    const inverted = switchRow("Turn the wheel the other way to zoom", (on) => applyControls(world, { zoomInverted: on }));
    const rows: ReturnType<typeof shortcutRow>[] = [];
    const reset = element("button", { className: "button reset-keys" }, "Set all keys back");
    reset.addEventListener("click", () => resetKeys(world));
    const node = pageNode(
        "Controls",
        section("The view"),
        ...speeds.map((slider) => slider.node),
        edges.node,
        inverted.node,
        ...SHORTCUTS.flatMap(({ title, actions, fixed }) => [
            section(title),
            element(
                "div",
                {},
                ...actions.map((action) => {
                    const row = shortcutRow(world, action);
                    rows.push(row);
                    return row.node;
                }),
                ...fixed.map(([keys, what]) => element("div", { className: "shortcut-row fixed" }, element("span", {}, what), element("span", { className: "controls-keys" }, keys))),
            ),
        ]),
        element("div", { className: "keys-foot" }, element("div", { className: "hint" }, "Click a key to change it. While it waits, Esc leaves it as it is and Backspace takes it away."), reset),
    );

    const events = new AbortController();
    const listen = { capture: true, signal: events.signal };
    window.addEventListener(
        "keydown",
        (event) => {
            const { asking } = state;
            if (!asking || world.resource(Console).open) return;
            // The menu has to leave Esc to this, and nothing else is to act on the key either.
            event.preventDefault();
            event.stopImmediatePropagation();
            if (event.repeat) return;
            if (event.code === "Backspace") takeKey(world, asking.action, asking.place);
            else if (event.code !== "Escape" && (isFixed(event.code) || !giveKey(world, asking.action, asking.place, event.code))) return;
            state.asking = null;
        },
        listen,
    );
    // A click anywhere else is a change of mind. One on another key asks for that instead.
    window.addEventListener("pointerdown", () => (state.asking = null), listen);

    let shown = "";
    return {
        node,
        update() {
            const choices = currentControls(world);
            const key = JSON.stringify([choices, state.version, state.asking]);
            if (key === shown) return;
            shown = key;
            for (const slider of speeds) slider.show(Math.round(choices[slider.key] * 100));
            edges.input.checked = choices.edges;
            inverted.input.checked = choices.zoomInverted;
            for (const row of rows) row.update();
            reset.disabled = Object.keys(changedKeys(world)).length === 0;
        },
        dispose: () => events.abort(),
    };
}
