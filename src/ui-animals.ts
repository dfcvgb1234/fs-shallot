import type { World } from "@dylanebert/shallot";
import {
    AnimalBarn, AT_ONCE, atOncePrice, barnStatus, breedingProblem, buyAnimals, buyCost, buyProblem, keepable, keepBack, MANURE_REACH, ManureStore, manureStoresNear, monthlyWorth, needs, sellAtOnce, sendProblem,
    sendable, sendToMarket, setBrought,
} from "./animals";
import { distance } from "./hitching";
import { formatMoney } from "./economy/money";
import { amountText, type Good, goodName, GOODS } from "./goods";
import { comingTo } from "./haul/goods";
import { Intake } from "./planning/intake";
import { Structures } from "./structures";
import { element, row } from "./ui-fields";

/** The cards of barns with animals and of manure stores. */

const write = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text;
};
const css = ([r, g, b]: readonly number[]) => `rgb(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)})`;
const section = (title: string) => element("div", { className: "card-section" }, title);
const percent = (share: number) => `${Math.round(share * 100)}%`;

/** How many animals are bought or sold at a time; Infinity for as many as can be. */
const AMOUNTS = [1, 5, 10, Infinity];
/** What each barn's card is set to. */
const chosen = new WeakMap<AnimalBarn, number>();

/** A labelled bar with what there is and the room for it. */
function bar(label: string, color: string, level: () => [share: number, text: string] | null): { node: HTMLElement; update(): void } {
    const fill = element("span", {});
    fill.style.background = color;
    const amount = element("span", { className: "stock-amount" });
    const node = element("div", { className: "stock-row" }, element("span", {}, label), element("div", { className: "bar" }, fill), amount);
    return {
        node,
        update() {
            const now = level();
            node.hidden = now === null;
            if (!now) return;
            const width = `${(now[0] * 100).toFixed(1)}%`;
            if (fill.style.width !== width) fill.style.width = width;
            write(amount, now[1]);
        },
    };
}

const filled = (good: Good, there: number, room: number): [number, string] => [there / room, `${Math.floor(there + 1e-6).toLocaleString("en")} of ${amountText(good, room)}`];

/** Rows of a barn's card: its animals and how they are kept, buying and selling them, what is in store and what is brought. `update` keeps the live figures current. */
export function barnRows(world: World, barn: AnimalBarn): { rows: HTMLElement[]; update(): void } {
    const { type, animal } = barn;
    const { sandbox } = world.resource(Intake);
    const name = goodName(animal);
    const live: (() => void)[] = [];
    const bars = (label: string, color: string, level: () => [number, string] | null) => {
        const { node, update } = bar(label, color, level);
        live.push(update);
        return node;
    };

    const status = element("div", { className: "harvest-status production-status" });
    const problems = element("div", { className: "field-hint harvest-hint animal-problems" });
    live.push(() => {
        write(status, barnStatus(world, barn));
        status.classList.toggle("unpaid", barn.herd > 0 && (barn.full || barn.care <= 0.5));
        const all = barn.herd ? needs(world, barn).flatMap(({ problem }) => problem ?? []) : [];
        write(problems, all.map((problem) => `${problem}.`).join(" "));
        problems.hidden = !all.length;
    });

    const care = bars("Care", "var(--green)", () => (barn.herd ? [barn.care, percent(barn.care)] : null));
    care.classList.add("animal-care");
    care.title = "Below 50% they give nothing, and from 80% on they breed. It follows what they have over a month";
    const kept = needs(world, barn).map(({ label, share }, i) => {
        const met = element("span", {});
        const node = row(label, met, `Makes up ${percent(share)} of their care`);
        live.push(() => {
            const need = needs(world, barn)[i]!;
            node.hidden = !barn.herd;
            write(met, need.met ? "Yes" : `No · costs them ${percent(share)} of their care`);
            met.classList.toggle("unpaid", !need.met);
        });
        return node;
    });

    const living = element("span", { className: "animal-count" });
    const pen = element("span", { className: "animal-pen" });
    const young = element("span", {});
    live.push(() => {
        write(living, `${barn.herd} of ${type.places}`);
        write(pen, `${barn.penned} of ${type.pen}`);
        const none = breedingProblem(barn);
        write(young, none ?? `One about every ${Math.max(1, Math.round(30 / (barn.herd * type.breeds)))} days`);
    });

    // Buying and selling, so many at a time.
    const at = () => chosen.get(barn) ?? 5;
    const amounts = AMOUNTS.map((amount) => {
        const button = element("button", { className: "button" }, Number.isFinite(amount) ? String(amount) : "All");
        button.addEventListener("click", () => {
            chosen.set(barn, amount);
            update();
        });
        live.push(() => button.classList.toggle("active", at() === amount));
        return button;
    });
    const deal = (key: string, most: () => number, text: (count: number) => string, problem: (count: number) => string | null, title: string, act: (count: number) => void) => {
        const button = element("button", { className: `button animal-${key}` });
        const count = () => (Number.isFinite(at()) ? at() : Math.max(1, most()));
        button.addEventListener("click", () => act(count()));
        live.push(() => {
            const why = problem(count());
            write(button, text(count()));
            button.disabled = why !== null;
            button.title = why ?? title;
        });
        return button;
    };
    const few = (most: number) => (count: number) => (count <= most ? null : "There aren't that many");
    const buy = deal(
        "buy",
        () => barn.places,
        (count) => `Buy ${count}${sandbox ? "" : ` · ${formatMoney(buyCost(world, barn, count))}`}`,
        (count) => buyProblem(world, barn, count),
        "They are here at once",
        (count) => buyAnimals(world, barn, count),
    );
    const send = deal("send", () => sendable(world, barn), (count) => `Send ${count} to market`, (count) => sendProblem(world, barn, count), "They wait in the pen until a livestock trailer takes them to the market that pays most", (count) => sendToMarket(world, barn, count));
    const sell = deal(
        "sell",
        () => barn.penned + barn.herd,
        (count) => `Sell ${count} at once · ${formatMoney(atOncePrice(barn, count))}`,
        (count) => few(barn.penned + barn.herd)(count),
        `For ${percent(AT_ONCE)} of what they are usually worth, without a trailer. Those in the pen go first`,
        (count) => sellAtOnce(world, barn, count),
    );
    const keep = deal("keep", () => keepable(barn), (count) => `Keep ${count} from the pen`, (count) => few(keepable(barn))(count), type.product === animal ? "They stay here to breed" : "They live here again, and aren't sold", (count) => keepBack(world, barn, count));
    live.push(() => (keep.hidden = !barn.penned));

    const stock = [
        ...type.feeds.map((good) => bars(GOODS[good].name, css(GOODS[good].color), () => (!sandbox && (type.feeds.length === 1 || barn.stockOf(good) >= 1) ? filled(good, barn.stockOf(good), type.feedRoom) : null))),
        bars("Straw", css(GOODS.straw.color), () => (sandbox ? null : filled("straw", barn.stockOf("straw"), type.strawRoom))),
        ...(type.product === animal ? [] : [bars(GOODS[type.product].name, css(GOODS[type.product].color), () => filled(type.product, barn.stockOf(type.product), type.room))]),
        bars("Manure", css(GOODS.manure.color), () => filled("manure", barn.manure, type.manureRoom)),
    ];
    const heap = element("span", {});
    const worth = element("span", {});
    live.push(() => {
        const [store] = manureStoresNear(world, barn);
        write(heap, store ? store.name || store.label : `None within ${MANURE_REACH} m`);
        write(worth, formatMoney(monthlyWorth(barn)));
    });

    const supply = [...type.feeds, "straw" as const].map((good) => {
        const box = element("input", { type: "checkbox", checked: !barn.unsupplied.has(good) });
        box.addEventListener("change", () => setBrought(world, barn, good, box.checked));
        const coming = element("span", { className: "field-hint muted bring-coming" });
        live.push(() => {
            const amount = comingTo(world, barn, good);
            write(coming, amount >= 1 ? `${amountText(good, amount)} on the way` : "");
            coming.hidden = !coming.textContent;
        });
        const label = element("label", { className: "filter-row", title: good === "straw" ? "A straw blower brings it from your stores whenever there is room" : `A feed mixer wagon brings it from your stores whenever there is room${type.feeds.length > 1 ? ": the cheapest grain that is ticked" : ""}` }, box, `Keep ${goodName(good)} supplied`);
        return element("div", { className: "bring-row" }, label, coming);
    });

    const update = () => live.forEach((show) => show());
    update();
    const a = (amount: number, good: Good) => amountText(good, amount * type.places);
    return {
        rows: [
            status,
            problems,
            section("Animals"),
            row("Living here", living, "Animals never die: badly kept, they give less and don't breed"),
            row(type.product === animal ? "Grown, in the pen" : "In the pen", pen, "Waiting to be fetched. They need nothing"),
            row("Young", young),
            care,
            ...kept,
            element("div", { className: "takes-row animal-amounts" }, ...amounts),
            element("div", { className: "surface-row" }, buy, send, sell, keep),
            section("In store"),
            ...stock,
            row("Manure goes to", heap, "By itself, to the nearest manure store. From there it is spread on fields"),
            section(`A month, with all ${type.places} ${name}`),
            row("They give", type.product === animal ? `${type.gives * type.places} grown ${name}` : `${a(type.gives, type.product)} of ${goodName(type.product)}`),
            ...(sandbox ? [] : [row("They need", `${a(type.eats, type.feeds[0]!)} of ${type.feeds.length > 1 ? "grain" : goodName(type.feeds[0]!)}, ${a(type.straw, "straw")} of straw`)]),
            row("Earns now", worth, "What they give as they are kept now, less feed and straw, at usual prices"),
            ...(sandbox ? [] : [section("Supply"), ...supply]),
        ],
        update,
    };
}

/** Rows of a manure store's card. */
export function manureRows(world: World, store: ManureStore): { rows: HTMLElement[]; update(): void } {
    const { node, update } = bar("Manure", css(GOODS.manure.color), () => filled("manure", store.stockOf("manure"), store.capacityOf("manure")));
    const from = world
        .resource(Structures)
        .list.filter((s) => s instanceof AnimalBarn && s.construction === null && distance(s.position, store.position) <= MANURE_REACH)
        .map((s) => s.name || s.label);
    update();
    return {
        rows: [node, row("Comes from", from.join(", ") || `No barn within ${MANURE_REACH} m`), element("div", { className: "field-hint muted" }, "A manure spreader fetches it and spreads it on bare fields before they are sown.")],
        update,
    };
}
