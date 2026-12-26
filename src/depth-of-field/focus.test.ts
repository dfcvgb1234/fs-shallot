import { expect, test } from "bun:test";
import { defocus, FULL_DISTANCE, NONE_DISTANCE, zoomFade } from "./focus";

const NEAR = 0.1;
/** Defocus of something `distance` meters away with the focus at 20 m, through the stored depth. */
const at = (distance: number) => defocus(NEAR / distance, NEAR, 20);

test("the focus and things close to it are perfectly sharp", () => {
    expect(at(20)).toBeCloseTo(0, 10);
    expect(at(19)).toBeCloseTo(0, 10);
    expect(at(21)).toBeCloseTo(0, 10);
});

test("blur grows away from the focus: positive behind it, negative in front", () => {
    expect(at(30)).toBeGreaterThan(0.1);
    expect(at(60)).toBeGreaterThan(at(30));
    expect(at(15)).toBeLessThan(-0.1);
    expect(at(12)).toBeLessThan(at(15));
});

test("blur is capped, for the sky and for things right in front of the camera", () => {
    expect(defocus(0, NEAR, 20)).toBeCloseTo(1, 6);
    expect(at(0.5)).toBeCloseTo(-1, 6);
});

test("the effect is full up close and gone in the overview", () => {
    expect(zoomFade(15)).toBe(1);
    expect(zoomFade(FULL_DISTANCE)).toBe(1);
    expect(zoomFade(60)).toBeGreaterThan(zoomFade(100));
    expect(zoomFade(NONE_DISTANCE)).toBe(0);
    expect(zoomFade(900)).toBe(0);
});
