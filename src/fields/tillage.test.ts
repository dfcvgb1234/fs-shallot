import { expect, test } from "bun:test";
import type { Point2 } from "./geometry";
import { chooseTool, soilFactor, suits, type UsableTools } from "./tillage";

const square = (side: number): Point2[] => [[0, 0], [side, 0], [side, side], [0, side]];
const plough = { workingWidth: 1.8, workingSpeed: 4 };
const cultivator = { workingWidth: 6, workingSpeed: 6 };
const disc = { workingWidth: 12, workingSpeed: 6 };
const seedbed = { workingWidth: 8, workingSpeed: 6 };

test("the soil adds what each tool gave it, and stubble nothing", () => {
    expect(soilFactor({ soil: "stubble", workedBy: null })).toBe(1);
    expect(soilFactor({ soil: "unbroken", workedBy: null })).toBe(1);
    // Ground a crop was cleared off gives what it always did.
    expect(soilFactor({ soil: "worked", workedBy: null })).toBe(1);
    expect(soilFactor({ soil: "worked", workedBy: "plough" })).toBeCloseTo(1.1, 9);
    expect(soilFactor({ soil: "worked", workedBy: "cultivator" })).toBeCloseTo(1.05, 9);
    expect(soilFactor({ soil: "worked", workedBy: "disc-harrow" })).toBeCloseTo(1.03, 9);
    expect(soilFactor({ soil: "fine", workedBy: "plough" })).toBeCloseTo(1.15, 9);
    expect(soilFactor({ soil: "fine", workedBy: null })).toBeCloseTo(1.05, 9);
});

test("stubble is for ploughs, cultivators and disc harrows, worked soil for seedbed cultivators", () => {
    for (const category of ["plough", "cultivator", "disc-harrow"] as const) {
        expect(suits({ soil: "stubble" }, category)).toBe(true);
        expect(suits({ soil: "worked" }, category)).toBe(false);
    }
    expect(["stubble", "worked", "fine"].map((soil) => suits({ soil } as Parameters<typeof suits>[0], "seedbed"))).toEqual([false, true, false]);
});

test("new ground is for ploughs alone, however little time there is", () => {
    const field = { soil: "unbroken" as const, points: square(100) };
    expect((["plough", "cultivator", "disc-harrow", "seedbed"] as const).map((c) => suits(field, c))).toEqual([true, false, false, false]);
    for (const months of [Infinity, 0.1]) {
        expect(chooseTool({ plough, cultivator, "disc-harrow": disc, seedbed }, field, months)).toBe("plough");
        expect(chooseTool({ cultivator, "disc-harrow": disc, seedbed }, field, months)).toBeNull();
    }
});

test("a rotation ploughs when there is time, takes something faster when there is not, and never leaves stubble", () => {
    const all: UsableTools = { plough, cultivator, "disc-harrow": disc, seedbed };
    const field = { soil: "stubble" as const, points: square(100) };
    expect(chooseTool(all, field, Infinity)).toBe("plough");
    expect(chooseTool(all, field, 1.5, 6)).toBe("cultivator");
    // Sowing with a narrow drill takes longer, so it has to be done sooner.
    expect(chooseTool(all, field, 1.5, 4)).toBe("disc-harrow");
    expect(chooseTool(all, field, 0.1)).toBe("disc-harrow");
    expect(chooseTool({ plough }, field, 0.1)).toBe("plough");
    expect(chooseTool({ seedbed }, field, 6)).toBeNull();
    // A small field is ploughed in the same time.
    expect(chooseTool(all, { ...field, points: square(40) }, 1.5, 6)).toBe("plough");
    // The seedbed is only an extra.
    const worked = { ...field, soil: "worked" as const };
    expect(chooseTool(all, worked, 2)).toBe("seedbed");
    expect(chooseTool(all, worked, 0.3)).toBeNull();
    expect(chooseTool({ plough }, worked, 6)).toBeNull();
    expect(chooseTool(all, { ...field, soil: "fine" }, 6)).toBeNull();
});
