import type { World } from "@dylanebert/shallot";
import { complete, Console, execute } from "./console";
import { element } from "./ui-fields";

/** By place, not letter: Backquote is the key left of 1 (½ on a Danish keyboard). Macs may report that one differently, hence F2. */
const TOGGLE_KEYS = ["Backquote", "F2"];

/** Whether typing goes into some text box. */
const isTextBox = (node: Element | null) => node instanceof HTMLInputElement && !["range", "checkbox"].includes(node.type);

/** The command console, over the top of the window. */
export function consolePanel(world: World): { node: HTMLElement; update(): void; dispose(): void } {
    const state = world.resource(Console);
    const output = element("div", { className: "console-output" });
    const input = element("input", { className: "console-input", type: "text", spellcheck: false, autocomplete: "off", ariaLabel: "Command", placeholder: "Type help for a list of commands" });
    const node = element("div", { className: "console", hidden: true }, output, element("label", { className: "console-line" }, element("span", {}, ">"), input));
    /** place in the history; its length for the new line */
    let at = 0;
    let shown = -1;

    const update = () => {
        if (node.hidden === state.open) {
            node.hidden = !state.open;
            if (state.open) input.focus();
            else input.blur();
        }
        if (!state.open || shown === state.version) return;
        shown = state.version;
        output.replaceChildren(...state.lines.map(({ kind, text }) => element("div", { className: `console-${kind}-text` }, kind === "input" ? `> ${text}` : text)));
        output.scrollTop = output.scrollHeight;
    };
    const setOpen = (open: boolean) => {
        state.open = open;
        at = state.history.length;
        update();
    };
    const recall = (step: number) => {
        at = Math.max(0, Math.min(state.history.length, at + step));
        input.value = state.history[at] ?? "";
        input.setSelectionRange(input.value.length, input.value.length);
    };

    input.addEventListener("keydown", (event) => {
        // What is typed here is not for the game, which listens on the window.
        event.stopPropagation();
        if (event.key === "Enter") {
            // What the rules are asked is answered a moment later.
            void execute(world, input.value).then(update);
            input.value = "";
            at = state.history.length;
            update();
        } else if (event.key === "Escape") setOpen(false);
        else if (event.key === "ArrowUp") recall(-1);
        else if (event.key === "ArrowDown") recall(1);
        else if (event.key === "Tab") {
            const names = complete(world, input.value);
            if (input.value && names.length === 1) input.value = `${names[0]} `;
        } else return;
        event.preventDefault();
    });
    // A click on the output goes on typing, unless it selected some of it.
    node.addEventListener("click", () => {
        if (getSelection()?.isCollapsed !== false) input.focus();
    });

    const toggle = (event: KeyboardEvent) => {
        const { activeElement } = document;
        if (!TOGGLE_KEYS.includes(event.code) || event.ctrlKey || event.altKey || event.metaKey) return;
        if (activeElement !== input && isTextBox(activeElement)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) setOpen(!state.open);
    };
    window.addEventListener("keydown", toggle, true);

    return {
        node,
        update,
        dispose() {
            window.removeEventListener("keydown", toggle, true);
            node.remove();
        },
    };
}
