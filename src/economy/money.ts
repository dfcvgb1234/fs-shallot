import type { World } from "@dylanebert/shallot";
import { STARTING_MONEY } from "./prices";

export const Money = {
    create: () => ({ balance: STARTING_MONEY }),
};

export function canAfford(world: World, amount: number): boolean {
    return world.resource(Money).balance >= amount;
}

/** Pay an amount. Refuses, taking nothing, when there isn't enough. */
export function spend(world: World, amount: number): boolean {
    if (!canAfford(world, amount)) return false;
    world.resource(Money).balance -= amount;
    return true;
}

export function earn(world: World, amount: number): void {
    world.resource(Money).balance += amount;
}

/** "€12,500" */
export function formatMoney(amount: number): string {
    const rounded = Math.round(amount);
    return `${rounded < 0 ? "−" : ""}€${Math.abs(rounded).toLocaleString("en")}`;
}
