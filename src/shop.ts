import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { drapedLine } from "./fields/outline";
import { LoanDesk } from "./loan-desk";
import { closePreview, turnPreview } from "./shop-preview";
import { accepts, type BayRef, fitsIn, type Model, parkings, StructuresPlugin } from "./structures";
import { shownMap } from "./terrain";
import { SHOP } from "./vehicles";

/** The shop: which machine is looked at, and the bay it is to be kept in. */
export const Shop = {
    create: () => ({
        open: false,
        Model: SHOP[0] as Model,
        /** where what is bought goes, or null for whichever bay suits it */
        bay: null as BayRef | null,
        version: 0,
    }),
};

/** Open the shop, for a bay if one is given: with the first machine that may be kept there. */
export function openShop(world: World, bay: BayRef | null = null): void {
    const shop = world.resource(Shop);
    const suits = ({ parking, bay }: BayRef, Model: Model) => {
        const vehicle = new Model();
        return fitsIn(parking, vehicle) && accepts(parking.filters[bay]!, vehicle.model);
    };
    shop.open = true;
    shop.bay = bay;
    if (bay && !suits(bay, shop.Model)) shop.Model = SHOP.find((Model) => suits(bay, Model)) ?? shop.Model;
    shop.version++;
}

export function closeShop(world: World): void {
    const shop = world.resource(Shop);
    shop.open = false;
    shop.version++;
}

const CHOSEN = 0xf2c04d;

export const ShopPlugin: Plugin = {
    name: "Shop",
    dependencies: [StructuresPlugin, LinesPlugin],
    systems: [
        {
            name: "Shop/Input",
            update(world) {
                const shop = world.resource(Shop);
                const { pressed } = world.resource(Devices).keys;
                if (pressed.has("KeyV")) {
                    if (shop.open) closeShop(world);
                    else openShop(world);
                } else if (shop.open && pressed.has("Escape") && !world.resource(LoanDesk).request) closeShop(world);
                // The bay may have been taken down.
                if (shop.bay && !parkings(world).includes(shop.bay.parking)) {
                    shop.bay = null;
                    shop.version++;
                }
            },
        },
        {
            name: "Shop/Show",
            update(world) {
                const { open, bay, Model } = world.resource(Shop);
                if (!open) return closePreview(world);
                turnPreview(world, Model);
                const map = shownMap(world);
                if (!bay || !map) return;
                const corners = bay.parking.bayOutline(bay.bay);
                for (const [i, corner] of corners.entries()) drapedLine(world, map, corner, corners[(i + 1) % corners.length]!, CHOSEN, 4);
            },
        },
    ],
};
