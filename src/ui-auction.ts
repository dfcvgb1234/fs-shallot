import type { World } from "@dylanebert/shallot";
import { ownerColor } from "./countryside/land-view";
import { formatMoney } from "./economy/money";
import { look, type PanelData, send } from "./protocol";
import { element, row } from "./ui-fields";
import { visitPlot } from "./ui-land";
import { loanButton, loanFits } from "./ui-loan";
import { swatch } from "./ui-overlays";
import { formatArea, landUnit } from "./units";

/** Seconds the news of how an auction went stays up. */
const NEWS_FOR = 12;

const CALLS = ["", "Going once…", "Going twice…"];

/** What is said of an auction: who leads, or how it ended. */
function statusText({ over, news, called, leader, leads }: PanelData<"auction">): string {
    if (over) return news;
    if (called) return CALLS[called]!;
    if (leader === null) return "Who will open?";
    return leads ? "You have the highest bid" : `${leader} has the highest bid`;
}

/** The note under the top bar when land is to be sold, or was. */
export function auctionNote(world: World): { node: HTMLElement; update(): void } {
    const text = element("span", { className: "auction-text" });
    const show = element("button", { className: "button auction-show" }, "Show it");
    const go = element("button", { className: "button primary auction-attend" });
    const close = element("button", { className: "button auction-dismiss", ariaLabel: "Close" }, "×");
    const node = element("div", { className: "sheet auction-note", hidden: true, role: "status" }, text, show, go, close);
    let coming: PanelData<"auctionNews">["coming"] = null;
    show.addEventListener("click", () => {
        if (coming) visitPlot(world, coming.plot, coming.at);
    });
    go.addEventListener("click", () => send(world, { type: "attend", going: !coming?.attending }));
    close.addEventListener("click", () => send(world, { type: "auctionNewsRead" }));
    let shown = "";
    let since = 0;
    return {
        node,
        update() {
            const now = look(world, "auctionNews");
            if (!now) return;
            const { news, live } = now;
            const key = JSON.stringify([now, landUnit(world)]);
            if (key !== shown) {
                shown = key;
                since = world.time.realElapsed;
                coming = now.coming;
                node.hidden = live || (!coming && !news);
                show.hidden = go.hidden = !coming;
                close.hidden = coming !== null;
                if (coming) {
                    const { seller, plot, area, price, days, month, attending } = coming;
                    text.textContent = `${seller} is selling plot ${plot}, ${formatArea(world, area)}, worth ${formatMoney(price)}. The auction is in ${days} day${days === 1 ? "" : "s"}, in ${month}.`;
                    go.textContent = attending ? "You will be there" : "Attend";
                    go.title = attending ? "Click to stay away after all" : "Be there to bid. Time stops during the auction";
                    go.classList.toggle("primary", !attending);
                    go.classList.toggle("active", attending);
                } else text.textContent = `${news}.`;
            }
            if (!coming && news && !live && world.time.realElapsed - since > NEWS_FOR) send(world, { type: "auctionNewsRead" });
        },
    };
}

/** The auction the player is at. */
export function auctionWindow(world: World): { node: HTMLElement; update(): void } {
    const title = element("span", { className: "card-title" });
    const facts = element("div", { className: "auction-facts" });
    const price = element("div", { className: "auction-price" });
    const status = element("div", { className: "auction-status", role: "status" });
    const bids = element("div", { className: "list-rows auction-bids" });
    const bid = element("button", { className: "button primary auction-bid" });
    const pay = element("button", { className: "button primary auction-pay" });
    pay.addEventListener("click", () => send(world, { type: "payAuction" }));
    const loan = loanButton(world, () => ({ purchase: { what: "auction" } }));
    const leave = element("button", { className: "button auction-leave" }, "Leave");
    const note = element("div", { className: "field-hint muted auction-balance" });
    let asked = 0;
    bid.addEventListener("click", () => send(world, { type: "bid", amount: asked }));
    leave.addEventListener("click", () => send(world, { type: "leaveAuction" }));
    const node = element("div", { className: "sheet auction-window", hidden: true }, element("div", { className: "card-head" }, title), facts, price, status, bids, bid, pay, loan, leave, note);
    let shown = "";
    return {
        node,
        update() {
            const now = look(world, "auction");
            if (now === undefined) return;
            const key = JSON.stringify([now, landUnit(world)]);
            if (key === shown) return;
            shown = key;
            node.hidden = !now;
            if (!now) return;
            const { plot, owed, over, problem, leads } = now;
            asked = now.asked;
            title.textContent = `Auction of plot ${plot.id}`;
            facts.replaceChildren(
                row("Sold by", now.seller),
                row("Size", `${formatArea(world, plot.area)}, ${formatArea(world, plot.usable)} to farm`),
                row("Comes with", plot.with),
                row("Worth", formatMoney(plot.price)),
            );
            price.textContent = now.bid ? formatMoney(now.bid) : `From ${formatMoney(now.opening)}`;
            status.textContent = statusText(now);
            status.classList.toggle("calling", !over && now.called > 0);
            status.classList.toggle("won", now.won);
            bids.replaceChildren(
                ...now.bids.map(({ who, name, amount }) =>
                    element("div", { className: "auction-line" }, element("span", { className: "land-key" }, swatch(ownerColor(who)), name), element("span", { className: "field-size" }, formatMoney(amount))),
                ),
            );
            bid.hidden = over;
            leave.hidden = !now.mayLeave;
            pay.hidden = !owed;
            loan.hidden = !owed || !loanFits(world, owed.amount);
            if (owed) {
                pay.textContent = `Pay ${formatMoney(owed.amount)}`;
                pay.disabled = !owed.affordable;
            }
            bid.disabled = problem !== null || leads;
            bid.textContent = leads ? "You lead" : `Bid ${formatMoney(asked)}`;
            const have = `You have ${formatMoney(now.balance)}, and can borrow ${formatMoney(now.borrowable)}`;
            note.textContent = problem && !over ? `${have}. ${problem}.` : `${have}.`;
        },
    };
}
