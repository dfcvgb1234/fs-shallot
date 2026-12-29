import type { World } from "@dylanebert/shallot";
import { type Action, keyOf, withKeys } from "./shortcuts";
import { element } from "./ui-fields";

/** The keys the panels mention, which the player can change at any time. `refreshKeys` keeps what they say current. */

const write = (world: World, node: HTMLElement) => {
    const { action, keyTitle } = node.dataset;
    if (action) {
        node.textContent = keyOf(world, action as Action);
        node.hidden = !node.textContent;
    }
    if (keyTitle) node.title = withKeys(world, keyTitle);
};

/** The key of an action, drawn as one. */
export function keyCap(world: World, action: Action): HTMLElement {
    const node = element("kbd");
    node.dataset.action = action;
    write(world, node);
    return node;
}

/** Give something a title that tells of keys, as in "Close ({shop} or Esc)". */
export function keyTitle<T extends HTMLElement>(world: World, node: T, title: string): T {
    node.dataset.keyTitle = title;
    write(world, node);
    return node;
}

export function refreshKeys(world: World, within: HTMLElement): void {
    for (const node of within.querySelectorAll<HTMLElement>("[data-action], [data-key-title]")) write(world, node);
}

/** The part of a hint line that tells what some keys do, or nothing when none are set. */
export function keyHint(world: World, actions: Action[], what: string): string {
    const keys = actions.map((action) => keyOf(world, action)).filter(Boolean);
    return keys.length ? ` · ${keys.join(" ")} ${what}` : "";
}
