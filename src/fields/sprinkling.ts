import type { World } from "@dylanebert/shallot";
import { calendarAt, Clock, DAYS_PER_MONTH, MONTH, today } from "../economy/clock";
import { spend } from "../economy/money";
import { running } from "../economy/difficulty";
import { SPRINKLER_DAY, WATER_PRICE } from "../economy/prices";
import { Intake } from "../planning/intake";
import { finished, Sprinkler, type Structure, Structures, WaterTank } from "../structures";
import { needsWater, water } from "../weather/moisture";
import { dayOf } from "../weather/spells";
import { Weather, weatherOn } from "../weather/state";
import { type Field, Fields } from ".";

/**
 * What waters without a machine: sprinklers beside the fields, and the mains that fill the water tanks.
 *
 * A sprinkler gives the ground it reaches 10 mm a day, about three times what a dry day takes, so it holds a field of which
 * it reaches a third. Beside a straight edge it covers some 5,600 m² of field: 30 mm there take 3 days and cost €120, about
 * what a tanker's pass over as much costs in water from the tank. It saves the driver, not the water.
 */

/** Steps in a day, always at the same times, so it makes no difference how fast the game runs. */
const A_DAY = 4;
const STEP = MONTH / DAYS_PER_MONTH / A_DAY;
/** mm a sprinkler gives in a day to the ground it reaches. */
export const SPRINKLE = 10;
/** How wet a field is when a sprinkler stops. */
export const SPRINKLED = 0.5;
/** Share of a field that sprinklers have to reach for it to do without a tanker. */
const ALONE = 0.5;
/** Liters that run into a water tank in a day. */
export const TANK_FILLS = 10_000;

export const Sprinkling = { create: () => ({ step: -1 }) };

/** The finished sprinklers. */
export const sprinklers = (world: World): readonly Sprinkler[] => finished(world, isSprinkler);
const isSprinkler = (s: Structure): s is Sprinkler => s instanceof Sprinkler;

/** The player's fields a sprinkler reaches some of. */
export const fieldsInReach = (world: World, sprinkler: Sprinkler): Field[] => world.resource(Fields).list.filter((field) => !field.owner && sprinkler.shareOf(field) > 0);

/** Whether sprinklers that are switched on, and can be paid for, reach enough of a field to keep it from drying out. */
export const sprinkled = (world: World, field: Field): boolean => sprinklers(world).reduce((sum, s) => sum + (s.on && !s.problem ? s.shareOf(field) : 0), 0) >= ALONE;

/** Switch a sprinkler on or off. */
export function switchSprinkler(world: World, sprinkler: Sprinkler, on: boolean): void {
    sprinkler.on = on;
    if (!on) stop(sprinkler);
    world.resource(Structures).version++;
    world.resource(Fields).version++;
}

function stop(sprinkler: Sprinkler, problem = ""): void {
    sprinkler.running = false;
    sprinkler.problem = problem;
    sprinkler.watering.clear();
}

/** A part of a day of one sprinkler: it waters what is dry, and goes on until that has enough. */
function sprinkle(world: World, sprinkler: Sprinkler, rains: boolean): void {
    const { watering } = sprinkler;
    if (!sprinkler.on || rains) return stop(sprinkler);
    const fields = fieldsInReach(world, sprinkler).filter((field) => needsWater(world, field, watering.has(field.id) ? SPRINKLED : undefined));
    if (!fields.length) return stop(sprinkler);
    if (!spend(world, world.resource(Intake).sandbox ? 0 : running(world, SPRINKLER_DAY) / A_DAY)) return stop(sprinkler, "You can't afford to run it");
    sprinkler.running = true;
    sprinkler.problem = "";
    watering.clear();
    for (const field of fields) {
        watering.add(field.id);
        water(world, field, SPRINKLE / A_DAY, sprinkler.shareOf(field));
    }
}

/** Let a water tank fill up some more, as far as there is money. */
function fill(world: World, tank: WaterTank): void {
    const liters = Math.min(tank.spaceFor("water"), TANK_FILLS / A_DAY);
    tank.unpaid = !spend(world, world.resource(Intake).sandbox ? 0 : (liters / 1000) * running(world, WATER_PRICE));
    if (!tank.unpaid) tank.putIn("water", liters);
}

/** Bring the sprinklers and the water tanks up to the date. */
export function sprinklingStep(world: World): void {
    const state = world.resource(Sprinkling);
    const last = Math.floor(world.resource(Clock).elapsed / STEP + 1e-6);
    // The first time, or a date gone back to.
    if (state.step < 0 || state.step > last) state.step = last;
    if (state.step === last) return;
    const { list } = world.resource(Structures);
    const tanks = list.filter((s): s is WaterTank => s instanceof WaterTank && s.construction === null);
    const throwers = sprinklers(world);
    const { on } = world.resource(Weather);
    while (state.step < last) {
        state.step++;
        const { rain, temperature } = weatherOn(world, dayOf(calendarAt(state.step * STEP)));
        for (const tank of tanks) fill(world, tank);
        // In frost there is nothing to water, and it would freeze.
        for (const sprinkler of throwers) sprinkle(world, sprinkler, !on || rain > 0 || temperature <= 0);
    }
}

/** Euros a month that the sprinklers that run now cost. */
export const sprinklerBill = (world: World): number => (world.resource(Intake).sandbox ? 0 : sprinklers(world).filter((s) => s.running).length * running(world, SPRINKLER_DAY) * DAYS_PER_MONTH);

/** What a sprinkler is doing, for its card. */
export const sprinklerText = (world: World, sprinkler: Sprinkler): string => {
    if (!sprinkler.on) return "Off";
    if (sprinkler.problem) return sprinkler.problem;
    if (sprinkler.running) return "Watering";
    if (!world.resource(Weather).on) return "Not needed";
    if (weatherOn(world, dayOf(today(world))).rain > 0) return "Waits: rain does its work";
    return fieldsInReach(world, sprinkler).length ? "Waits until a field in reach is dry" : "No field in reach";
};
