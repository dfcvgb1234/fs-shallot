declare global {
    /** Set to false by the browser checks before the page loads, to go without weather; see tests/browser-helpers.ts. */
    var farmWeather: boolean | undefined;
    /** Set by the browser checks before the page loads; see tests/browser-helpers.ts. */
    var farmLightDrawing: boolean | undefined;
    /** For the browser checks: whether the rules, on their own thread, have yet to answer something the page asked or ordered. */
    var farmUnanswered: (() => boolean) | undefined;
}

/**
 * Whether to draw as little as the game still works with. The browser checks ask for it: without a GPU a full
 * frame takes seconds, and they look at the panels and at what a click does, not at the picture. The map isn't
 * drawn at all then; the machine in the shop is.
 */
export const lightDrawing = (): boolean => globalThis.farmLightDrawing === true;

/** The render resolution to start the app with. The page, its panels and the mouse keep their size. */
export const pixelRatio = (): number | "auto" => (lightDrawing() ? 0.25 : "auto");
