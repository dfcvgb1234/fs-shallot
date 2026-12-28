import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { SPRINKLER_DAY, WATER_PRICE } from "./economy/prices";
import { type Field, Fields } from "./fields";
import { cancelIrrigation, canIrrigate, irrigateProblem, irrigating, irrigationStatus, startIrrigation, type WaterStatus } from "./fields/irrigation";
import { fieldsInReach, sprinkled, sprinklerText, switchSprinkler, TANK_FILLS } from "./fields/sprinkling";
import { Intake } from "./planning/intake";
import { Sprinkler, type Structure, WaterPump, WaterTank } from "./structures";
import { element, row } from "./ui-fields";
import { moistureOf, needsWater } from "./weather/moisture";

/** What the player sees of watering: rows on a field's card, and the cards of water tanks, pumps and sprinklers. */

/** What a field's card shows of watering, in short, to tell when it has changed. */
export const irrigationKey = (world: World, field: Field): string => `${canIrrigate(world)}:${irrigateProblem(world, field.id)}:${sprinkled(world, field)}:${needsWater(world, field)}`;

/** What the water tanker for a field is doing. */
export function irrigationText({ state, progress }: WaterStatus): string {
    switch (state) {
        case "none":
            return "";
        case "waiting":
            return "Waiting for a free worker, tractor and water tanker…";
        case "fetching":
            return "Tractor fetching the water tanker…";
        case "travelling":
            return "Water tanker on its way to the field…";
        case "working":
            return `Watering… ${Math.floor(progress * 100)}%`;
        case "returning":
            return "Watered · water tanker returning to its space";
    }
}

/** For a crop on a field: a button that has it watered, and why it can't be; what to do when it is dry. */
export function irrigationRows(world: World, field: Field): HTMLElement[] {
    const { id } = field;
    if (!field.crop || field.bareSince !== null || moistureOf(world, field) === null) return [];
    const dry = needsWater(world, field);
    const hint = (text: string, urgent: boolean) => element("div", { className: `field-hint ${urgent ? "harvest-hint" : "muted"} irrigation-hint` }, text);
    if (irrigationStatus(world, id).state === "waiting") {
        const cancel = element("button", { className: "button cancel-irrigation", title: "Take the field out of the queue" }, "Cancel watering");
        cancel.addEventListener("click", () => cancelIrrigation(world, id));
        // One that a rotation ordered would only be ordered again.
        return field.rotation ? [] : [cancel];
    }
    if (irrigating(world, id)) return [];
    if (dry && sprinkled(world, field)) return [hint("It is dry. The sprinklers beside it give it water.", false)];
    if (field.rotation) return [];
    if (!canIrrigate(world) && !world.resource(Intake).sandbox) return dry ? [hint("It needs water: buy a water tanker in the shop, or build a sprinkler beside it.", true)] : [];
    const problem = irrigateProblem(world, id);
    const button = element("button", { className: "button irrigate", disabled: problem !== null, title: problem ?? "A tractor fetches the water tanker, fills it up and waters the crop" }, "Water the crop");
    button.addEventListener("click", () => startIrrigation(world, id));
    return [button, ...(problem ? [hint(`Water: ${problem.replace(/^./, (c) => c.toLowerCase())}.`, dry)] : [])];
}

export type WaterBuilding = WaterTank | WaterPump | Sprinkler;
export const isWaterBuilding = (structure: Structure | undefined): structure is WaterBuilding => structure instanceof WaterTank || structure instanceof WaterPump || structure instanceof Sprinkler;

const liters = (v: number) => `${Math.round(v).toLocaleString("en")} L`;

/** Rows of the card of a water tank, a pump or a sprinkler. `update` keeps the live figures current. */
export function waterRows(world: World, structure: WaterBuilding): { rows: HTMLElement[]; update(): void } {
    const sandbox = world.resource(Intake).sandbox;
    if (structure instanceof WaterPump)
        return { rows: [row("Water", "As much as you need, for nothing"), element("div", { className: "field-hint muted" }, "Water tankers fill up here.")], update() {} };
    const live = element("span", { className: "water-status" });
    const write = (text: string) => {
        if (live.textContent !== text) live.textContent = text;
    };
    if (structure instanceof WaterTank) {
        const unpaid = element("div", { className: "field-hint harvest-hint" }, "You can't afford the water to fill it.");
        const update = () => {
            write(`${liters(structure.stockOf("water"))} of ${liters(structure.capacityOf("water"))}`);
            unpaid.hidden = !structure.unpaid;
        };
        update();
        return {
            rows: [
                row("Water", live),
                row("Fills up", `${liters(TANK_FILLS)} a day`),
                ...(sandbox ? [] : [row("Price", `${formatMoney(WATER_PRICE)} for 1,000 L`)]),
                unpaid,
                element("div", { className: "field-hint muted" }, "Water tankers fill up here."),
            ],
            update,
        };
    }
    const reached = element("span", {});
    const button = element("button", { className: "button sprinkler-switch" });
    button.addEventListener("click", () => switchSprinkler(world, structure, !structure.on));
    const fields = world.resource(Fields);
    let known = -1;
    const update = () => {
        write(sprinklerText(world, structure));
        button.textContent = structure.on ? "Switch off" : "Switch on";
        if (known === fields.version) return;
        known = fields.version;
        reached.textContent = fieldsInReach(world, structure).map((field) => `${field.name} (${Math.max(1, Math.round(structure.shareOf(field) * 100))}%)`).join(", ") || "No field";
    };
    update();
    return {
        rows: [
            row("Now", live),
            row("Waters", reached, "The share of each field that it reaches"),
            row("Reach", `${structure.reach} m`),
            ...(sandbox ? [] : [row("Cost", `${formatMoney(SPRINKLER_DAY)} a day while it runs`)]),
            button,
            element("div", { className: "field-hint muted" }, "It runs by itself when a crop in reach is dry, and stops when it has enough."),
        ],
        update,
    };
}
