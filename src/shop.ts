import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { LoanDesk } from "./loan-desk";
import { takePictures } from "./shop-pictures";
import { pressed } from "./shortcuts";
import { closePreview, turnPreview } from "./shop-preview";
import type { Bay } from "./economy/purchases";
import { look } from "./protocol";
import { CATEGORIES, type Model } from "./structures";
import { SHOP, type VehicleCategory } from "./vehicles";
import { drapedLine, groundMap } from "./view/ground";

/** The shop: which category is open, which machine is looked at, and the bay it is to be kept in. */
export const Shop = {
    create: () => ({
        open: false,
        /** the category whose machines are listed, or null for the page of categories */
        category: null as VehicleCategory | null,
        Model: SHOP[0] as Model,
        /** where what is bought goes, or null for whichever bay suits it */
        bay: null as Bay | null,
        version: 0,
    }),
};

/** Tells of a model, by its name, whether it may be kept in the bay the shop is open for. */
export function suitsBay(world: World): (model: string) => boolean {
    const { bay } = world.resource(Shop);
    const kept = bay && look(world, "parking", { id: bay.parking });
    if (!kept) return () => true;
    const { filter, fitting } = kept.bays[bay.bay]!;
    return (model) => fitting.includes(model) && (filter?.includes(model) ?? true);
}

/** List a category's machines, with the first that suits the bay in view. */
export function openCategory(world: World, category: VehicleCategory): void {
    const shop = world.resource(Shop);
    const { Models, models } = CATEGORIES.find((c) => c.category === category)!;
    shop.category = category;
    shop.Model = Models[Math.max(0, models.findIndex(suitsBay(world)))]!;
    shop.version++;
}

/** Back to the page of categories. */
export function closeCategory(world: World): void {
    const shop = world.resource(Shop);
    shop.category = null;
    shop.version++;
}

/** Open the shop at its categories, for a bay if one is given: at the machines themselves if only one category may be kept there. */
export function openShop(world: World, bay: Bay | null = null): void {
    const shop = world.resource(Shop);
    shop.open = true;
    shop.bay = bay;
    shop.category = null;
    shop.version++;
    const suits = suitsBay(world);
    const suiting = CATEGORIES.filter(({ models }) => models.some(suits));
    if (suiting.length === 1) openCategory(world, suiting[0]!.category);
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
                } else if (shop.open && world.resource(Devices).keys.pressed.has("Escape") && !world.resource(LoanDesk).request) {
                    if (shop.category) closeCategory(world);
                    else closeShop(world);
                }
            },
        },
        {
            name: "Shop/Show",
            update(world) {
                const { open, category, bay, Model } = world.resource(Shop);
                if (open && category) turnPreview(world, Model);
                else closePreview(world);
                if (!open) return;
                takePictures(world);
                const map = groundMap(world);
                const corners = bay && look(world, "parking", { id: bay.parking })?.bays[bay.bay]!.corners;
                if (!corners || !map) return;
                for (const [i, corner] of corners.entries()) drapedLine(world, map, corner, corners[(i + 1) % corners.length]!, CHOSEN, 4);
            },
        },
    ],
};
