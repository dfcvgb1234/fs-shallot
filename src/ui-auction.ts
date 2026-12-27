import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { askedPrice, attend, type Auction, Auctions, bidProblem, leaveAuction, mayLeave, playerBid, settleAuction, winner } from "./countryside/auction";
import { ownerName, PLAYER, plotOf } from "./countryside/land";
import { ownerColor } from "./countryside/land-view";
import { DAYS_PER_MONTH, monthText, today } from "./economy/clock";
import { borrowable } from "./economy/loans";
import { canAfford, formatMoney, Money } from "./economy/money";
import { center, CROP_TYPES, fieldAt, polygonArea } from "./fields";
import { RtsCamera } from "./rts-camera";
import { element, formatArea, row } from "./ui-fields";
import { loanButton, loanFits } from "./ui-loan";

/** Seconds the news of how an auction went stays up. */
const NEWS_FOR = 12;

const CALLS = ["", "Going once…", "Going twice…"];

function whoRow(world: World, who: number): HTMLElement {
    const swatch = element("span", { className: "swatch" });
    swatch.style.background = `#${ownerColor(who).toString(16).padStart(6, "0")}`;
    return element("span", { className: "land-key" }, swatch, ownerName(world, who));
}

/** What is said of an auction: who leads, or how it ended. */
function statusText(world: World, a: Auction): string {
    if (a.over) return world.resource(Auctions).news;
    if (a.called) return CALLS[a.called]!;
    if (a.leader === null) return "Who will open?";
    return a.leader === PLAYER ? "You have the highest bid" : `${ownerName(world, a.leader)} has the highest bid`;
}

/** The note under the top bar when land is to be sold, or was. */
export function auctionNote(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Auctions);
    const text = element("span", { className: "auction-text" });
    const show = element("button", { className: "button auction-show" }, "Show it");
    const go = element("button", { className: "button primary auction-attend" });
    const close = element("button", { className: "button auction-dismiss", ariaLabel: "Close" }, "×");
    const node = element("div", { className: "sheet auction-note", hidden: true, role: "status" }, text, show, go, close);
    show.addEventListener("click", () => {
        const plot = state.coming && plotOf(world, state.coming.plot);
        if (!plot) return;
        const [x, z] = center(plot.points);
        Object.assign(world.resource(RtsCamera), { focusX: x, focusZ: z });
        select(world, { kind: "plot", id: plot.id });
    });
    go.addEventListener("click", () => attend(world, !state.coming?.attending));
    close.addEventListener("click", () => {
        state.news = "";
        state.version++;
    });
    let shown = "";
    let since = 0;
    return {
        node,
        update() {
            const { coming, news, live } = state;
            const now = today(world);
            const days = coming ? Math.max(0, Math.ceil((coming.at - now) * DAYS_PER_MONTH)) : 0;
            const key = `${state.version}:${days}`;
            if (key !== shown) {
                shown = key;
                since = world.time.realElapsed;
                node.hidden = live !== null || (!coming && !news);
                show.hidden = go.hidden = !coming;
                close.hidden = coming !== null;
                const plot = coming && plotOf(world, coming.plot);
                if (coming && plot) {
                    text.textContent = `${ownerName(world, coming.seller)} is selling plot ${plot.id}, ${formatArea(polygonArea(plot.points))}, worth ${formatMoney(plot.price)}. The auction is in ${days} day${days === 1 ? "" : "s"}, in ${monthText(coming.at, now)}.`;
                    go.textContent = coming.attending ? "You will be there" : "Attend";
                    go.title = coming.attending ? "Click to stay away after all" : "Be there to bid. Time stops during the auction";
                    go.classList.toggle("primary", !coming.attending);
                    go.classList.toggle("active", coming.attending);
                } else text.textContent = `${news}.`;
            }
            if (!coming && news && !live && world.time.realElapsed - since > NEWS_FOR) {
                state.news = "";
                state.version++;
            }
        },
    };
}

/** The auction the player is at. */
export function auctionWindow(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Auctions);
    const money = world.resource(Money);
    const title = element("span", { className: "card-title" });
    const facts = element("div", { className: "auction-facts" });
    const price = element("div", { className: "auction-price" });
    const status = element("div", { className: "auction-status", role: "status" });
    const bids = element("div", { className: "list-rows auction-bids" });
    const bid = element("button", { className: "button primary auction-bid" });
    const pay = element("button", { className: "button primary auction-pay" });
    pay.addEventListener("click", () => settleAuction(world));
    const loan = loanButton(world, () => {
        const { plot, amount } = state.owed!;
        return {
            label: `plot ${plot}`,
            kind: "property",
            cost: () => amount,
            problem: () => (state.owed ? null : "It is paid for"),
            buy: (id) => settleAuction(world, id),
        };
    });
    const leave = element("button", { className: "button auction-leave" }, "Leave");
    const note = element("div", { className: "field-hint muted auction-balance" });
    bid.addEventListener("click", () => playerBid(world));
    leave.addEventListener("click", () => leaveAuction(world));
    const node = element("div", { className: "sheet auction-window", hidden: true }, element("div", { className: "card-head" }, title), facts, price, status, bids, bid, pay, loan, leave, note);
    let shown = "";
    let factsOf: Auction | null = null;
    return {
        node,
        update() {
            const { live } = state;
            const key = `${state.version}`;
            if (key === shown) return;
            shown = key;
            node.hidden = !live;
            if (!live) return void (factsOf = null);
            const plot = plotOf(world, live.plot);
            if (plot && factsOf !== live) {
                factsOf = live;
                title.textContent = `Auction of plot ${plot.id}`;
                const field = fieldAt(world, ...center(plot.points));
                facts.replaceChildren(
                    row("Sold by", ownerName(world, live.seller)),
                    row("Size", `${formatArea(polygonArea(plot.points))}, ${formatArea(plot.usable)} to farm`),
                    row("Comes with", field ? (field.crop ? `A field of ${CROP_TYPES[field.crop].grain}` : "A bare field") : "Grazing land"),
                    row("Worth", formatMoney(plot.price)),
                );
            }
            price.textContent = live.bid ? formatMoney(live.bid) : `From ${formatMoney(live.opening)}`;
            status.textContent = statusText(world, live);
            status.classList.toggle("calling", !live.over && live.called > 0);
            status.classList.toggle("won", winner(live) === PLAYER);
            bids.replaceChildren(...live.bids.slice(0, 5).map(({ who, amount }) => element("div", { className: "auction-line" }, whoRow(world, who), element("span", { className: "field-size" }, formatMoney(amount)))));
            const asked = askedPrice(live);
            const problem = bidProblem(world, live);
            const { owed } = state;
            bid.hidden = live.over;
            leave.hidden = !mayLeave(world);
            pay.hidden = !owed;
            loan.hidden = !owed || !loanFits(world, owed.amount);
            if (owed) {
                pay.textContent = `Pay ${formatMoney(owed.amount)}`;
                pay.disabled = !canAfford(world, owed.amount);
            }
            bid.disabled = problem !== null || live.leader === PLAYER;
            bid.textContent = live.leader === PLAYER ? "You lead" : `Bid ${formatMoney(asked)}`;
            const have = `You have ${formatMoney(money.balance)}, and can borrow ${formatMoney(borrowable(world))}`;
            note.textContent = problem && !live.over ? `${have}. ${problem}.` : `${have}.`;
        },
    };
}
