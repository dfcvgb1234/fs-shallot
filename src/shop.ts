import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { LoanDesk } from "./loan-desk";
import { pressed } from "./shortcuts";
import { closePreview, turnPreview } from "./shop-preview";
import type { Bay } from "./economy/purchases";
import { look } from "./protocol";
import type { Model } from "./structures";
import { SHOP } from "./vehicles";
import { drapedLine, groundMap } from "./view/ground";

/** The shop: which machine is looked at, and the bay it is to be kept in. */
export const Shop = {
    create: () => ({
        open: false,
        Model: SHOP[0] as Model,
        /** where what is bought goes, or null for whichever bay suits it */
        bay: null as Bay | null,
        version: 0,
    }),
};

/** Open the shop, for a bay if one is given: with the first machine that may be kept there. */
export function openShop(world: World, bay: Bay | null = null): void {
    const shop = world.resource(Shop);
    shop.open = true;
    shop.bay = bay;
    const kept = bay && look(world, "parking", { id: bay.parking });
    if (kept) {
        const { filter } = kept.bays[bay.bay]!;
        const suits = (Model: Model) => {
            const { model } = new Model();
            return kept.fitting.includes(model) && (filter?.includes(model) ?? true);
        };
        if (!suits(shop.Model)) shop.Model = SHOP.find(suits) ?? shop.Model;
    }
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
    dependencies: [LinesPlugin],
    systems: [
        {
            name: "Shop/Input",
            update(world) {
                const shop = world.resource(Shop);
                if (pressed(world, "shop")) {
                    if (shop.open) closeShop(world);
                    else openShop(world);
                } else if (shop.open && world.resource(Devices).keys.pressed.has("Escape") && !world.resource(LoanDesk).request) closeShop(world);
            },
        },
        {
            name: "Shop/Show",
            update(world) {
                const { open, bay, Model } = world.resource(Shop);
                if (!open) return closePreview(world);
                turnPreview(world, Model);
                const map = groundMap(world);
                const corners = bay && look(world, "parking", { id: bay.parking })?.bays[bay.bay]!.corners;
                if (!corners || !map) return;
                for (const [i, corner] of corners.entries()) drapedLine(world, map, corner, corners[(i + 1) % corners.length]!, CHOSEN, 4);
            },
        },
    ],
};
