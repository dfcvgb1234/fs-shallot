import type { World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";

/**
 * What the keys do. Each action has up to two keys, which the player can change; a key does one thing only. Keys are known by
 * their place on the keyboard, as the engine has them ("KeyW"), and shown as the player's own keyboard has them there.
 *
 * Some are the same for everyone and not here: Esc, Enter and Backspace, Shift and Ctrl, and the console's.
 */

export const ACTIONS = {
    forward: { what: "Move forward", keys: ["KeyW", "ArrowUp"] },
    back: { what: "Move back", keys: ["KeyS", "ArrowDown"] },
    left: { what: "Move left", keys: ["KeyA", "ArrowLeft"] },
    right: { what: "Move right", keys: ["KeyD", "ArrowRight"] },
    turnLeft: { what: "Turn the view left", keys: ["KeyQ"] },
    turnRight: { what: "Turn the view right", keys: ["KeyE"] },
    zoomIn: { what: "Zoom in", keys: ["Equal", "NumpadAdd"] },
    zoomOut: { what: "Zoom out", keys: ["Minus", "NumpadSubtract"] },
    pause: { what: "Pause", keys: ["Space"] },
    speed1: { what: "Time at 1× speed", keys: ["Digit1"] },
    speed2: { what: "Time at 3× speed", keys: ["Digit2"] },
    speed3: { what: "Time at 10× speed", keys: ["Digit3"] },
    speed4: { what: "Time at 30× speed", keys: ["Digit4"] },
    shop: { what: "Shop", keys: ["KeyV"] },
    remove: { what: "Delete what is selected, pressed twice", keys: ["Delete"] },
    build: { what: "Plan and build", keys: ["KeyL"] },
    field: { what: "Field", keys: ["KeyF"] },
    ground: { what: "Ground: asphalt, gravel, dirt, grass", keys: ["KeyP"] },
    roads: { what: "Roads", keys: ["KeyG"] },
    parking: { what: "Vehicle barn and parking spaces", keys: ["KeyB"] },
    fences: { what: "Hedges, fences and gates", keys: ["KeyH"] },
    plants: { what: "Trees and bushes", keys: ["KeyN"] },
    clearPlants: { what: "Clear plants", keys: ["KeyX"] },
    terrain: { what: "Shape the terrain", keys: ["KeyT"] },
    turn: { what: "Turn a building; with Shift the other way", keys: ["KeyR"] },
    roadShape: { what: "Straight, curved or smooth road", keys: ["KeyC"] },
    smallerBrush: { what: "Smaller brush", keys: ["BracketLeft"] },
    largerBrush: { what: "Larger brush", keys: ["BracketRight"] },
} as const satisfies Record<string, { what: string; keys: readonly string[] }>;
export type Action = keyof typeof ACTIONS;
export const ACTION_LIST = Object.keys(ACTIONS) as Action[];

/** The actions for the speeds of time, the slowest first. */
export const SPEED_KEYS = ["speed1", "speed2", "speed3", "speed4"] as const satisfies readonly Action[];

/** Most keys an action can have. */
export const MOST_KEYS = 2;

/** Keys that can't be given to an action: they have a use of their own here, or in the browser. */
const FIXED = /^(Escape|Enter|NumpadEnter|Backspace|Tab|Backquote|F2|F5|F11|F12|(Shift|Control|Alt|Meta)(Left|Right)|)$/;
export const isFixed = (code: string): boolean => FIXED.test(code);

type Keys = Record<Action, string[]>;
const usual = (): Keys => Object.fromEntries(ACTION_LIST.map((action) => [action, [...ACTIONS[action].keys]])) as Keys;

export const Shortcuts = {
    create: () => ({
        keys: usual(),
        /** the place among an action's keys that the next key pressed is for */
        asking: null as { action: Action; place: number } | null,
        /** actions that lost a key to another, until they are given one */
        lost: new Map<Action, { code: string; to: Action }>(),
        /** what the player's keyboard has at each place, where the browser can tell */
        layout: null as ReadonlyMap<string, string> | null,
        /** counts up with every change to the keys or their names */
        version: 0,
    }),
};

export const pressed = (world: World, action: Action): boolean => world.resource(Shortcuts).keys[action].some((code) => world.resource(Devices).keys.pressed.has(code));
export const held = (world: World, action: Action): boolean => world.resource(Shortcuts).keys[action].some((code) => world.resource(Devices).keys.held.has(code));

/** Give an action a key, in the place of the one it has there. Whatever else had it goes without. */
export function giveKey(world: World, action: Action, place: number, code: string): boolean {
    if (isFixed(code)) return false;
    const state = world.resource(Shortcuts);
    if (state.keys[action][place] === code) return true;
    for (const other of ACTION_LIST) {
        if (other === action || !state.keys[other].includes(code)) continue;
        state.keys[other] = state.keys[other].filter((key) => key !== code);
        state.lost.set(other, { code, to: action });
    }
    const keys = [...state.keys[action]];
    keys[Math.min(place, keys.length)] = code;
    // Its own other place may have had it.
    state.keys[action] = keys.filter((key, i) => key !== code || i === Math.min(place, keys.length - 1));
    state.lost.delete(action);
    state.version++;
    return true;
}

export function takeKey(world: World, action: Action, place: number): void {
    const state = world.resource(Shortcuts);
    state.keys[action] = state.keys[action].filter((_, i) => i !== place);
    state.version++;
}

export function resetKeys(world: World): void {
    const state = world.resource(Shortcuts);
    state.keys = usual();
    state.lost.clear();
    state.asking = null;
    state.version++;
}

/** The keys the player has changed. Only those, so that a key given to something new later passes nobody by. */
export type ChangedKeys = Partial<Record<Action, string[]>>;

export function changedKeys(world: World): ChangedKeys {
    const { keys } = world.resource(Shortcuts);
    return Object.fromEntries(ACTION_LIST.filter((action) => keys[action].join() !== ACTIONS[action].keys.join()).map((action) => [action, keys[action]]));
}

/** Take up stored keys, whatever is among them. */
export function changeKeys(world: World, changed: ChangedKeys): void {
    // The player's own first, as they go before the usual ones; and no key for two things.
    const taken = new Set<string>();
    const free = (codes: readonly unknown[]) => {
        const mine = [...new Set(codes)].filter((code): code is string => typeof code === "string" && !isFixed(code) && !taken.has(code)).slice(0, MOST_KEYS);
        for (const code of mine) taken.add(code);
        return mine;
    };
    const own = ACTION_LIST.filter((action) => Array.isArray(changed[action]));
    const state = world.resource(Shortcuts);
    for (const action of own) state.keys[action] = free(changed[action]!);
    for (const action of ACTION_LIST) if (!own.includes(action)) state.keys[action] = free(ACTIONS[action].keys);
    state.version++;
}

const NAMES: Record<string, string> = {
    Space: "Space",
    Delete: "Del",
    Insert: "Ins",
    PageUp: "Page up",
    PageDown: "Page down",
    CapsLock: "Caps lock",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    BracketLeft: "[",
    BracketRight: "]",
    Minus: "−",
    Equal: "=",
    Semicolon: ";",
    Quote: "'",
    Backslash: "\\",
    IntlBackslash: "<",
    Comma: ",",
    Period: ".",
    Slash: "/",
    NumpadAdd: "Num +",
    NumpadSubtract: "Num −",
    NumpadMultiply: "Num *",
    NumpadDivide: "Num /",
    NumpadDecimal: "Num ,",
};

/** What is written on a key: from the player's own keyboard where the browser tells, or else a US one. */
export function keyName(world: World, code: string): string {
    const written = world.resource(Shortcuts).layout?.get(code);
    if (written?.trim()) return written.toUpperCase();
    return NAMES[code] ?? code.replace(/^(Key|Digit)/, "").replace(/^Numpad/, "Num ");
}

/** The key to tell the player of for an action, or "" when it has none. */
export function keyOf(world: World, action: Action): string {
    const code = world.resource(Shortcuts).keys[action][0];
    return code ? keyName(world, code) : "";
}

/** Fill in the keys in "Close ({shop} or Esc)". One that is no longer on any key is left out, with what was around it. */
export function withKeys(world: World, text: string): string {
    return text
        .replace(/\{(\w+)\}( or )?/g, (_, action: Action, or = "") => {
            const key = keyOf(world, action);
            return key && key + or;
        })
        .replace(" ()", "");
}

/** Ask the browser what is written on the player's keys. */
export async function readLayout(world: World): Promise<void> {
    try {
        const { keyboard } = navigator as { keyboard?: { getLayoutMap?(): Promise<ReadonlyMap<string, string>> } };
        const layout = await keyboard?.getLayoutMap?.();
        if (!layout) return;
        const state = world.resource(Shortcuts);
        state.layout = layout;
        state.version++;
    } catch {
        // Not allowed here: the names of a US keyboard do.
    }
}
