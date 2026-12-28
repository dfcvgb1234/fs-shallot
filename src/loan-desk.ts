import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import type { Every } from "./economy/credit";
import type { Purchase } from "./economy/purchases";
import { send } from "./protocol";

/** Something the player wants to buy on a loan, and what is to happen on the page once it is bought. */
export interface LoanRequest {
    purchase: Purchase;
    bought?(): void;
}

/** The window where a loan is chosen. */
export const LoanDesk = {
    create: () => ({
        request: null as LoanRequest | null,
        every: 1 as Every,
        version: 0,
    }),
};

export function askForLoan(world: World, request: LoanRequest | null): void {
    const desk = world.resource(LoanDesk);
    desk.request = request;
    desk.version++;
}

/** Sign for the loan of so many years, with the installment it was offered at. */
export async function takeOffer(world: World, { years, payment }: { years: number; payment: number }): Promise<void> {
    const { request, every } = world.resource(LoanDesk);
    if (!request || (await send(world, { type: "borrow", purchase: request.purchase, every, years, payment })) !== null) return;
    // The player may have gone on to something else.
    if (world.resource(LoanDesk).request === request) askForLoan(world, null);
    request.bought?.();
}

export const LoanDeskPlugin: Plugin = {
    name: "LoanDesk",
    systems: [
        {
            name: "LoanDesk/Close",
            update(world) {
                if (world.resource(LoanDesk).request && world.resource(Devices).keys.pressed.has("Escape")) askForLoan(world, null);
            },
        },
    ],
};
