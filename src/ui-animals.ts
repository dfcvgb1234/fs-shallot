import type { World } from "@dylanebert/shallot";
import { AT_ONCE, MANURE_REACH } from "./animals";
import { formatMoney } from "./economy/money";
import { amountText, type Good, goodName, GOODS } from "./goods";
import { look, type PanelData, send } from "./protocol";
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
/** What each barn's card is set to, by the barn's id, in each world. */
const Chosen = { create: () => new Map<number, number>() };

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

/** Rows of a barn's card: its animals and how they are kept, buying and selling them, what is in store and what is brought. `update` keeps the live figures current. Null while nothing is known of it. */
export function barnRows(world: World, id: number): { rows: HTMLElement[]; update(): void } | null {
    const chosen = world.resource(Chosen);
    const at = () => chosen.get(id) ?? 5;
    const latest = () => look(world, "barn", { id, count: at() });
    const first = latest();
    if (!first) return null;
    let barn = first;
    const { animal, sandbox, places, each, feeds, feedRoom, product } = first;
    /** whether the animals themselves are what is sold */
    const meat = product.good === animal;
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
        write(status, barn.status);
        status.classList.toggle("unpaid", barn.stuck);
        write(problems, barn.problems.map((problem) => `${problem}.`).join(" "));
        problems.hidden = !barn.problems.length;
    });

    const care = bars("Care", "var(--green)", () => (barn.herd ? [barn.care, percent(barn.care)] : null));
    care.classList.add("animal-care");
    care.title = "Below 50% they give nothing, and from 80% on they breed. It follows what they have over a month";
    const kept = first.needs.map(({ label, share }, i) => {
        const met = element("span", {});
        const node = row(label, met, `Makes up ${percent(share)} of their care`);
        live.push(() => {
            const need = barn.needs[i]!;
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
        write(living, `${barn.herd} of ${places}`);
        write(pen, `${barn.penned} of ${barn.pen}`);
        write(young, barn.barren ?? `One about every ${barn.breeds} days`);
    });

    // Buying and selling, so many at a time.
    const amounts = AMOUNTS.map((amount) => {
        const button = element("button", { className: "button" }, Number.isFinite(amount) ? String(amount) : "All");
        button.addEventListener("click", () => {
            chosen.set(id, amount);
            update();
        });
        live.push(() => button.classList.toggle("active", at() === amount));
        return button;
    });
    type Deal = "buy" | "send" | "sell" | "keep";
    const deal = (key: Deal, text: (count: number) => string, title: string) => {
        const button = element("button", { className: `button animal-${key}` });
        button.addEventListener("click", () => send(world, { type: `${key}Animals`, barn: id, count: barn[key].count }).then(update));
        live.push(() => {
            const { count, problem } = barn[key];
            write(button, text(count));
            button.disabled = problem !== null;
            button.title = problem ?? title;
        });
        return button;
    };
    const buy = deal("buy", (count) => `Buy ${count}${sandbox ? "" : ` · ${formatMoney(barn.buy.price)}`}`, "They are here at once");
    const toMarket = deal("send", (count) => `Send ${count} to market`, "They wait in the pen until a livestock trailer takes them to the market that pays most");
    const sell = deal("sell", (count) => `Sell ${count} at once · ${formatMoney(barn.sell.price)}`, `For ${percent(AT_ONCE)} of what they are usually worth, without a trailer. Those in the pen go first`);
    const keep = deal("keep", (count) => `Keep ${count} from the pen`, meat ? "They stay here to breed" : "They live here again, and aren't sold");
    live.push(() => (keep.hidden = !barn.penned));

    const stock = [
        ...feeds.map(({ good }, i) => bars(GOODS[good].name, css(GOODS[good].color), () => (!sandbox && (feeds.length === 1 || barn.feeds[i]!.there >= 1) ? filled(good, barn.feeds[i]!.there, feedRoom) : null))),
        bars("Straw", css(GOODS.straw.color), () => (sandbox ? null : filled("straw", barn.straw.there, barn.straw.room))),
        ...(meat ? [] : [bars(GOODS[product.good].name, css(GOODS[product.good].color), () => filled(product.good, barn.product.there, barn.product.room))]),
        bars("Manure", css(GOODS.manure.color), () => filled("manure", barn.manure.there, barn.manure.room)),
    ];
    const heap = element("span", {});
    const worth = element("span", {});
    live.push(() => {
        write(heap, barn.manure.goesTo ?? `None within ${MANURE_REACH} m`);
        write(worth, formatMoney(barn.worth));
    });

    const supply = first.supply.map(({ good, kept: on }, i) => {
        const box = element("input", { type: "checkbox", checked: on });
        box.addEventListener("change", () => send(world, { type: "keepSupplied", building: id, good, on: box.checked }));
        const coming = element("span", { className: "field-hint muted bring-coming" });
        live.push(() => {
            const amount = barn.supply[i]!.coming;
            write(coming, amount >= 1 ? `${amountText(good, amount)} on the way` : "");
            coming.hidden = !coming.textContent;
        });
        const label = element("label", { className: "filter-row", title: good === "straw" ? "A straw blower brings it from your stores whenever there is room" : `A feed mixer wagon brings it from your stores whenever there is room${feeds.length > 1 ? ": the cheapest grain that is ticked" : ""}` }, box, `Keep ${goodName(good)} supplied`);
        return element("div", { className: "bring-row" }, label, coming);
    });

    const update = () => {
        barn = latest() ?? barn;
        live.forEach((show) => show());
    };
    live.forEach((show) => show());
    const a = (amount: number, good: Good) => amountText(good, amount * places);
    return {
        rows: [
            status,
            problems,
            section("Animals"),
            row("Living here", living, "Animals never die: badly kept, they give less and don't breed"),
            row(meat ? "Grown, in the pen" : "In the pen", pen, "Waiting to be fetched. They need nothing"),
            row("Young", young),
            care,
            ...kept,
            element("div", { className: "takes-row animal-amounts" }, ...amounts),
            element("div", { className: "surface-row" }, buy, toMarket, sell, keep),
            section("In store"),
            ...stock,
            row("Manure goes to", heap, "By itself, to the nearest manure store. From there it is spread on fields"),
            section(`A month, with all ${places} ${name}`),
            row("They give", meat ? `${each.gives * places} grown ${name}` : `${a(each.gives, product.good)} of ${goodName(product.good)}`),
            ...(sandbox ? [] : [row("They need", `${a(each.eats, feeds[0]!.good)} of ${feeds.length > 1 ? "grain" : goodName(feeds[0]!.good)}, ${a(each.straw, "straw")} of straw`)]),
            row("Earns now", worth, "What they give as they are kept now, less feed and straw, at usual prices"),
            ...(sandbox ? [] : [section("Supply"), ...supply]),
        ],
        update,
    };
}

/** Rows of a manure store's card. */
export function manureRows(world: World, id: number): { rows: HTMLElement[]; update(): void } | null {
    let store: PanelData<"manure"> | null = look(world, "manure", { id });
    if (!store) return null;
    const { node, update } = bar("Manure", css(GOODS.manure.color), () => store && filled("manure", store.there, store.room));
    update();
    return {
        rows: [node, row("Comes from", store.from.join(", ") || `No barn within ${MANURE_REACH} m`), element("div", { className: "field-hint muted" }, "A manure spreader fetches it and spreads it on bare fields before they are sown.")],
        update() {
            store = look(world, "manure", { id }) ?? store;
            update();
        },
    };
}
