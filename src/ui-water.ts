import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { TANK_FILLS } from "./fields/sprinkling";
import { look, send } from "./protocol";
import { element, type FieldData, row } from "./ui-fields";

/** What the player sees of watering: rows on a field's card, and the cards of water tanks, pumps and sprinklers. */

/** For a crop on a field: a button that has it watered, and why it can't be; what to do when it is dry. */
export function irrigationRows(world: World, { id, water, states, rotation }: FieldData): HTMLElement[] {
    if (!water) return [];
    const { dry, sprinkled, able, busy, problem } = water;
    const hint = (text: string, urgent: boolean) => element("div", { className: `field-hint ${urgent ? "harvest-hint" : "muted"} irrigation-hint` }, text);
    if (states.water === "waiting") {
        const cancel = element("button", { className: "button cancel-irrigation", title: "Take the field out of the queue" }, "Cancel watering");
        cancel.addEventListener("click", () => send(world, { type: "cancelWork", field: id, work: "irrigate" }));
        // One that a rotation ordered would only be ordered again.
        return rotation ? [] : [cancel];
    }
    if (busy) return [];
    if (dry && sprinkled) return [hint("It is dry. The sprinklers beside it give it water.", false)];
    if (rotation) return [];
    if (!able) return dry ? [hint("It needs water: buy a water tanker in the shop, or build a sprinkler beside it.", true)] : [];
    const button = element("button", { className: "button irrigate", disabled: problem !== null, title: problem ?? "A tractor fetches the water tanker, fills it up and waters the crop" }, "Water the crop");
    button.addEventListener("click", () => send(world, { type: "irrigate", field: id }));
    return [button, ...(problem ? [hint(`Water: ${problem.replace(/^./, (c) => c.toLowerCase())}.`, dry)] : [])];
}

const liters = (v: number) => `${Math.round(v).toLocaleString("en")} L`;

/** Rows of the card of a water tank, a pump or a sprinkler. `update` keeps the live figures current. Null while nothing is known of it. */
export function waterRows(world: World, id: number): { rows: HTMLElement[]; update(): void } | null {
    const first = look(world, "water", { id });
    if (!first) return null;
    if (first.kind === "pump") return { rows: [row("Water", "As much as you need, for nothing"), element("div", { className: "field-hint muted" }, "Water tankers fill up here.")], update() {} };
    const live = element("span", { className: "water-status" });
    const price = element("span", {});
    const write = (node: HTMLElement, text: string) => {
        if (node.textContent !== text) node.textContent = text;
    };
    if (first.kind === "tank") {
        const unpaid = element("div", { className: "field-hint harvest-hint" }, "You can't afford the water to fill it.");
        const update = () => {
            const tank = look(world, "water", { id });
            if (tank?.kind !== "tank") return;
            write(live, `${liters(tank.there)} of ${liters(tank.room)}`);
            write(price, `${formatMoney(tank.price)} for 1,000 L`);
            unpaid.hidden = !tank.unpaid;
        };
        update();
        return {
            rows: [
                row("Water", live),
                row("Fills up", `${liters(TANK_FILLS)} a day`),
                ...(first.sandbox ? [] : [row("Price", price)]),
                unpaid,
                element("div", { className: "field-hint muted" }, "Water tankers fill up here."),
            ],
            update,
        };
    }
    const reached = element("span", {});
    const button = element("button", { className: "button sprinkler-switch" });
    let { on } = first;
    button.addEventListener("click", () => send(world, { type: "switchSprinkler", building: id, on: !on }));
    const update = () => {
        const sprinkler = look(world, "water", { id });
        if (sprinkler?.kind !== "sprinkler") return;
        on = sprinkler.on;
        write(live, sprinkler.status);
        write(price, `${formatMoney(sprinkler.price)} a day while it runs`);
        write(button, on ? "Switch off" : "Switch on");
        write(reached, sprinkler.fields.map(({ name, share }) => `${name} (${Math.max(1, Math.round(share * 100))}%)`).join(", ") || "No field");
    };
    update();
    return {
        rows: [
            row("Now", live),
            row("Waters", reached, "The share of each field that it reaches"),
            row("Reach", `${first.reach} m`),
            ...(first.sandbox ? [] : [row("Cost", price)]),
            button,
            element("div", { className: "field-hint muted" }, "It runs by itself when a crop in reach is dry, and stops when it has enough."),
        ],
        update,
    };
}
