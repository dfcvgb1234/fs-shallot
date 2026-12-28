import type { World } from "@dylanebert/shallot";
import { STARTING_MONEY } from "./prices";

/**
 * The player's cash. Everything that costs money only knows this file, so the bank (./loans) can depend on all of it:
 * it fills in how far the balance may go below zero, and what happens to money paid back for something bought on a loan.
 */
export const Money = {
    create: () => ({
        /** euros; below zero the player is on the credit line */
        balance: STARTING_MONEY,
        /** how far below zero the balance may go */
        credit: (() => 0) as () => number,
        /** pays down a loan with an amount, and returns what is left of it */
        repay: ((_loan, amount) => amount) as (loan: number, amount: number) => number,
    }),
};

/** What the player can spend: cash, and what is left of the credit line. */
export function spendable(world: World): number {
    const money = world.resource(Money);
    return money.balance + money.credit();
}

export function canAfford(world: World, amount: number): boolean {
    // The credit line is worked out from all there is on the farm: only when it takes that.
    return amount <= 0 || world.resource(Money).balance >= amount || spendable(world) >= amount;
}

/** Why an amount can't be paid, or null. */
export const shortage = (world: World, amount: number): string | null => (canAfford(world, amount) ? null : `You are ${formatMoney(Math.ceil(amount - spendable(world)))} short`);

/** Pay an amount. Refuses, taking nothing, when there isn't enough. */
export function spend(world: World, amount: number): boolean {
    if (!canAfford(world, amount)) return false;
    world.resource(Money).balance -= amount;
    return true;
}

export function earn(world: World, amount: number): void {
    world.resource(Money).balance += amount;
}

/** Pay back what something cost. If it was bought on a loan, that is paid down first. */
export function refund(world: World, amount: number, loan?: number): void {
    earn(world, loan === undefined ? amount : world.resource(Money).repay(loan, amount));
}

/** "€12,500" */
export function formatMoney(amount: number): string {
    const rounded = Math.round(amount);
    return `${rounded < 0 ? "−" : ""}€${Math.abs(rounded).toLocaleString("en")}`;
}
