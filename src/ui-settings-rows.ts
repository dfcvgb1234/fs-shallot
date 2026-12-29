import { element } from "./ui-fields";

/** What the pages of the menu are made of. */

export interface Slider {
    label: string;
    min: number;
    max: number;
    step: number;
    unit?: string;
    hint?: string;
    /** what to write for a value, where a number and a unit won't do */
    text?(value: number): string;
}

export function format(value: number, step: number, unit = ""): string {
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
    return `${value.toFixed(digits)}${unit ? ` ${unit}` : ""}`;
}

/** A labelled slider with its value beside it. `show` moves it to a value set elsewhere. */
export function sliderRow({ label, min, max, step, unit, hint, text }: Slider, change: (value: number) => void): { node: HTMLElement; input: HTMLInputElement; show(value: number): void } {
    const input = element("input", { type: "range", min: String(min), max: String(max), step: String(step) });
    const readout = element("span", { className: "value" });
    const write = (value: number) => (readout.textContent = text?.(value) ?? format(value, step, unit));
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

/** A drop-down list under its label. */
export function selectRow<T extends string>(label: string, options: readonly { value: T; text: string }[], change: (value: T) => void): { node: HTMLElement; input: HTMLSelectElement } {
    const input = element("select", { className: "control-input", ariaLabel: label });
    for (const { value, text } of options) input.append(element("option", { value }, text));
    input.addEventListener("change", () => change(input.value as T));
    return { node: element("label", { className: "select-row" }, element("span", {}, label), input), input };
}

export function switchRow(label: string, change: (on: boolean) => void): { node: HTMLElement; input: HTMLInputElement } {
    const input = element("input", { type: "checkbox" });
    input.addEventListener("change", () => change(input.checked));
    return { node: element("label", { className: "switch-row" }, input, element("span", { className: "switch" }), element("span", {}, label)), input };
}

export interface Page {
    node: HTMLElement;
    update(): void;
}

export const pageNode = (title: string, ...children: (Node | string)[]) =>
    element("div", { className: "settings-page" }, element("h2", { className: "settings-title" }, title), ...children);
export const section = (title: string) => element("div", { className: "settings-section" }, title);
