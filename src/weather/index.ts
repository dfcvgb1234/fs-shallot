import type { Plugin } from "@dylanebert/shallot";
import { ClockPlugin } from "../economy/clock";
import { FieldsPlugin } from "../fields";
import { weatherStep } from "./moisture";
import { Weather } from "./state";

export * from "./forecast";
export * from "./loss";
export * from "./moisture";
export * from "./spells";
export * from "./state";

/** Rain and shine: what falls on the fields, and what it does to the soil and the crops. What is seen of it is in ./look. */
export const WeatherPlugin: Plugin = {
    name: "Weather",
    dependencies: [ClockPlugin, FieldsPlugin],
    initialize(world) {
        const weather = world.resource(Weather);
        weather.on = !weather.none;
    },
    systems: [{ name: "Weather/Step", update: weatherStep }],
};
