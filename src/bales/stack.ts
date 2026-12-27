/** The sizes bales are pressed in, one for each baler. */
export type BaleKind = "small" | "medium" | "large";

/** What they are pressed from. */
export type BaleGood = "straw" | "hay";
export const BALE_GOODS: readonly BaleGood[] = ["straw", "hay"];
export const isBaleGood = (good: string): good is BaleGood => (BALE_GOODS as readonly string[]).includes(good);

export interface BaleSize {
    /** meters */
    height: number;
    width: number;
    length: number;
    /** kg of straw or hay in one */
    mass: number;
}

export const BALE_SIZES: Record<BaleKind, BaleSize> = {
    small: { height: 0.36, width: 0.46, length: 1.2, mass: 26 },
    medium: { height: 0.8, width: 0.8, length: 2.4, mass: 250 },
    large: { height: 0.7, width: 0.8, length: 2.4, mass: 300 },
};

export const BALE_KINDS = Object.keys(BALE_SIZES) as BaleKind[];

/** A flat place that bales are stacked on, in its owner's frame. */
export interface Deck {
    /** meters across (x) and along (z) */
    width: number;
    length: number;
    /** how high bales may be stacked on it, meters */
    height: number;
    /** y of its floor and z of its middle */
    floor: number;
    middle: number;
}

/** How many bales stand across and along a deck, and in how many layers. Bales lie along it. */
function grid(deck: Deck, kind: BaleKind): [across: number, along: number, layers: number] {
    const { width, length, height } = BALE_SIZES[kind];
    return [Math.floor(deck.width / width + 1e-6), Math.floor(deck.length / length + 1e-6), Math.floor(deck.height / height + 1e-6)];
}

/** How many bales of a kind go on a deck that carries `maxMass` kg. */
export function deckCapacity(deck: Deck, kind: BaleKind, maxMass: number): number {
    const [across, along, layers] = grid(deck, kind);
    return Math.min(across * along * layers, Math.floor(maxMass / BALE_SIZES[kind].mass));
}

/** The middle of the `i`th bale put on a deck: layer by layer, each from the front to the back. */
export function deckSlot(deck: Deck, kind: BaleKind, i: number): [x: number, y: number, z: number] {
    const { width, length, height } = BALE_SIZES[kind];
    const [across, along] = grid(deck, kind);
    const layer = Math.floor(i / (across * along));
    const row = Math.floor((i % (across * along)) / across);
    const column = i % across;
    return [(column - (across - 1) / 2) * width, deck.floor + (layer + 0.5) * height, deck.middle + ((along - 1) / 2 - row) * length];
}

/** Which of the first `count` bales on a deck can be seen from outside: those at its edges, and those with nothing on them. */
export function visibleSlots(deck: Deck, kind: BaleKind, count: number): number[] {
    const [across, along] = grid(deck, kind);
    const layer = across * along;
    return Array.from({ length: count }, (_, i) => i).filter((i) => {
        const [column, row] = [i % across, Math.floor((i % layer) / across)];
        return i + layer >= count || column === 0 || column === across - 1 || row === 0 || row === along - 1;
    });
}

/** "12 medium bales", or "1 small hay bale" */
export const balesText = (count: number, { kind, good }: { kind: BaleKind; good: BaleGood }): string => `${count.toLocaleString("en")} ${kind}${good === "hay" ? " hay" : ""} bale${count === 1 ? "" : "s"}`;

/** How many bales a baler has pressed from `kg` of straw or hay. */
export const balesFrom = (kind: BaleKind, kg: number): number => Math.floor(kg / BALE_SIZES[kind].mass + 1e-6);
