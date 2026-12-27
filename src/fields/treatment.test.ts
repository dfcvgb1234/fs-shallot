import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock, MONTH, today } from "../economy/clock";
import { Money } from "../economy/money";
import { Intake } from "../planning/intake";
import { SmallSprayer, SmallSpreader, UtilityTractor, type Vehicle, Vehicles } from "../vehicles";
import { createField, type Field, harvested, plant, sowing, standingRipe, workSoil } from ".";
import { fieldBusy, startSowing } from "./sowing";
import { cancelTreatment, canTreat, fertilizerFactor, startTreatment, Treating, treatmentCost, treatProblem, treatStatus, treatStep, untimely } from "./treatment";
import { weedCover } from "./weeds";

/** A world with a hectare of barley sown in March, and nothing going on by itself. */
async function withBarley(check: (world: World, field: Field, to: (month: number) => void) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        /** Go to a time of the year: 3.5 is the middle of April. */
        const to = (month: number) => (world.resource(Clock).elapsed += (month - today(world)) * MONTH);
        to(2.5);
        const field = createField(world, [[0, 0], [100, 0], [100, 100], [0, 100]]);
        plant(world, field.id, "barley", sowing("barley", today(world), 1, 0.8));
        treatStep(world);
        check(world, field, to);
    } finally {
        app.dispose();
    }
}

/** A machine that is out, so that what it is for has to wait for it. */
function busy(world: World, ...vehicles: Vehicle[]): void {
    const { list } = world.resource(Vehicles);
    for (const vehicle of vehicles) list.push(Object.assign(vehicle, { id: list.length + 1, task: "Working", home: { parking: 0, bay: 0 } }));
}

const money = (world: World) => world.resource(Money);

test("each treatment has its time: granules until the crop is half grown, liquid from sprouting until it ripens", () =>
    withBarley((_, field) => {
        const open = (treatment: Parameters<typeof untimely>[1]) => [2.55, 3, 3.5, 4.5, 4.9, 5.5, 6.5].map((month) => untimely(field, treatment, month) === null);
        expect(open("solid")).toEqual([true, true, true, false, false, false, false]);
        expect(open("liquid")).toEqual([false, true, true, true, false, false, false]);
        // Weeds have to be up as well.
        expect(open("herbicide")).toEqual([false, true, true, true, false, false, false]);
        expect(untimely(field, "liquid", 5.5)).toBe("The crop is too far on");
        expect(untimely(field, "solid", 5.5, true)).toBeNull();
    }));

test("bare soil takes granules once it is worked, and the next crop has the good of them", () =>
    withBarley((world, field, to) => {
        harvested(world, field);
        expect(untimely(field, "solid", 6.5)).toBe("Work the stubble into the soil first");
        workSoil(world, field, "plough");
        expect(untimely(field, "solid", 6.5)).toBeNull();
        expect(untimely(field, "liquid", 6.5)).toBe("Liquid fertilizer goes on a growing crop");
        expect(untimely(field, "herbicide", 6.5)).toBe("There is no crop to protect");
        field.fertilized = "solid";
        expect(fertilizerFactor(field)).toBeCloseTo(1.15, 9);
        // Working the soil once more leaves it in, a harvest uses it up.
        workSoil(world, field, "seedbed");
        expect(field.fertilized).toBe("solid");
        to(8.5);
        plant(world, field.id, "wheat", sowing("wheat", today(world), 1));
        expect(field.fertilized).toBe("solid");
        expect(fertilizerFactor(field)).toBe(1);
        harvested(world, field);
        expect(field.fertilized).toBeNull();
        // So does losing the crop.
        plant(world, field.id, "wheat", sowing("wheat", today(world), 1));
        field.fertilized = "liquid";
        plant(world, field.id, null, null);
        expect(field.fertilized).toBeNull();
    }));

test("it takes the machine for it with a tractor, and money", () =>
    withBarley((world, field, to) => {
        to(3.5);
        const problems = () => (["solid", "liquid", "herbicide"] as const).map((t) => treatProblem(world, field.id, t));
        expect(problems()).toEqual(["Buy a fertilizer spreader in the shop", "Buy a field sprayer in the shop", "Buy a field sprayer in the shop"]);
        busy(world, new SmallSprayer());
        expect(problems()[1]).toBe("Buy a tractor to pull the field sprayer");
        busy(world, new UtilityTractor());
        expect(problems()).toEqual(["Buy a fertilizer spreader in the shop", null, null]);
        busy(world, new SmallSpreader());
        expect(canTreat(world, "solid")).toBe(true);
        expect((["solid", "liquid", "herbicide"] as const).map((t) => treatmentCost(world, field.id, t))).toEqual([400, 550, 250]);
        money(world).balance = 300;
        expect(problems()[2]).toBeNull();
        expect(problems()[1]).toStartWith("You can't afford it");
    }));

test("an order waits for a machine, can be taken back, and is paid back when its time is over", () =>
    withBarley((world, field, to) => {
        to(3.5);
        busy(world, new SmallSprayer(), new SmallSpreader(), new UtilityTractor());
        const before = money(world).balance;
        expect(startTreatment(world, field.id, "liquid")).toBe(true);
        expect(treatStatus(world, field.id)).toEqual({ state: "waiting", progress: 0, treatment: "liquid" });
        expect(money(world).balance).toBe(before - 550);
        // It keeps nothing else off the field, but no second one can be ordered.
        expect(fieldBusy(world, field.id)).toBe("Already growing barley");
        expect(startTreatment(world, field.id, "herbicide")).toBe(false);
        cancelTreatment(world, field.id);
        expect(money(world).balance).toBe(before);
        expect(startTreatment(world, field.id, "herbicide")).toBe(true);
        treatStep(world);
        expect(world.resource(Treating).waiting).toHaveLength(1);
        to(5.5);
        treatStep(world);
        expect(world.resource(Treating).waiting).toHaveLength(0);
        expect(money(world).balance).toBe(before);
        expect(field.note).toContain("The herbicide was paid back");
    }));

test("in the sandbox it is free, whatever the time of year, and done at once without machines", () =>
    withBarley((world, field, to) => {
        world.resource(Intake).sandbox = true;
        plant(world, field.id, "oats", { ...standingRipe("oats", today(world)), yield: 1, weeds: 0.5 });
        const before = money(world).balance;
        expect(startTreatment(world, field.id, "liquid")).toBe(true);
        expect(field.growth!.yield).toBeCloseTo(1.2, 9);
        expect(treatProblem(world, field.id, "solid")).toBe("This crop has been fertilized");
        expect(startTreatment(world, field.id, "herbicide")).toBe(true);
        expect(money(world).balance).toBe(before);
        to(today(world) + 0.2);
        expect(weedCover(field.growth!, today(world))).toBe(0);
        expect(treatProblem(world, field.id, "herbicide")).toBe("Its weeds have been sprayed");
        expect(startSowing(world, field.id, "wheat")).toBe(false);
    }));
