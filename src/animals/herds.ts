import { GRAINS } from "../fields/crop-types";
import type { Good } from "../goods";
import type { Animal } from "../vehicles/cargo";

/**
 * What each kind of animal needs and gives in a month, and what a barn has room for.
 *
 * At usual prices (../goods), a full barn that is well kept earns in a month:
 * - 40 cattle: 10,000 L of milk (€18,000), for 12,000 kg of hay (€9,000) and 3,000 kg of straw (€1,800): €7,200. With the
 *   barn (€90,000) and the cattle (€60,000) that is paid back in under two years.
 * - 60 sheep: 480 kg of wool (€3,840), for 2,700 kg of hay (€2,025) and 720 kg of straw (€432): about €1,400. With the barn
 *   (€35,000) and the sheep (€15,000) that is paid back in about three years.
 * - 40 breeding pigs: 40 grown pigs (€16,000), for 8,000 L of barley (€10,400) and 800 kg of straw (€480): about €5,100. With the
 *   sty (€70,000) and the pigs (€16,000) that is paid back in a year and a half.
 * Hay, grain and straw off one's own fields cost less than that, and a market that is sold much pays less. The dairy takes
 * the milk of two full barns, the spinnery the wool of two and the butcher the pigs of one and a half, and each makes more of it.
 */
export interface HerdType {
    /** "cattle barn" */
    home: string;
    /** animals it has places for */
    places: number;
    /** animals that can stand in the pen, picked out to be sold */
    pen: number;
    /** what they eat, of which any will do, and how much one eats in a month */
    feeds: readonly Good[];
    eats: number;
    feedRoom: number;
    /** kg of straw one is bedded down with in a month */
    straw: number;
    strawRoom: number;
    /** what comes of them, and how much of it one gives in a month when it is well kept */
    product: Good;
    gives: number;
    room: number;
    /** liters of manure one makes in a month: half of it goes by what it eats, half by its straw */
    manure: number;
    manureRoom: number;
    /** young for each animal in a month, that stay */
    breeds: number;
}

export const HERDS: Record<Animal, HerdType> = {
    cattle: { home: "cattle barn", places: 40, pen: 20, feeds: ["hay"], eats: 300, feedRoom: 24_000, straw: 75, strawRoom: 6000, product: "milk", gives: 250, room: 20_000, manure: 250, manureRoom: 10_000, breeds: 0.015 },
    sheep: { home: "sheep barn", places: 60, pen: 40, feeds: ["hay"], eats: 45, feedRoom: 6000, straw: 12, strawRoom: 1500, product: "wool", gives: 8, room: 1000, manure: 40, manureRoom: 2400, breeds: 0.03 },
    pigs: { home: "pigsty", places: 40, pen: 80, feeds: GRAINS, eats: 200, feedRoom: 16_000, straw: 20, strawRoom: 1600, product: "pigs", gives: 1, room: 80, manure: 100, manureRoom: 4000, breeds: 0.04 },
};

/** What makes up their care, as shares of it: being fed, bedded down, and rid of their manure. */
export const CARE = { fed: 0.5, bedded: 0.25, clean: 0.25 } as const;
/** How much their care changes in a month at most. */
export const CARE_CHANGE = 1;
/** Care below which they give nothing, and from which on they breed. */
export const GIVES_FROM = 0.5;
export const BREEDS_FROM = 0.8;

/** Share of its product an animal gives at some care: all when it wants for nothing. */
export const givingAt = (care: number): number => Math.min(1, Math.max(0, (care - GIVES_FROM) / (1 - GIVES_FROM)));

/** Share of an animal's price that is paid for one sold on the spot, without taking it to a market. */
export const AT_ONCE = 0.7;
