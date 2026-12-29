import type { World } from "@dylanebert/shallot";
import type { Contract } from "./contracts";
import { ownerColor } from "./countryside/land-view";
import { Dock } from "./dock";
import { formatMoney } from "./economy/money";
import { CONTRACT_PENALTY } from "./economy/prices";
import { look, type PanelData, send } from "./protocol";
import { RtsCamera } from "./rts-camera";
import { deleteButton, element, row } from "./ui-fields";
import { pick } from "./selection";
import { inUnits, landUnit } from "./units";

type Data = PanelData<"contracts">["list"][number];

/** Seconds that news of contracts stays up. */
const NEWS_FOR = 12;

const hint = (text: string) => element("div", { className: "field-hint harvest-hint contract-problem" }, `${text}.`);

/** Look at the field or market a contract is about. */
function visit(world: World, { subject }: Data): void {
    if (!subject) return;
    const { kind, id, at } = subject;
    Object.assign(world.resource(RtsCamera), { focusX: at[0], focusZ: at[1] });
    pick(world, { kind, id });
}

/** The line that tells how a contract comes along. It changes all the time, and the buttons beside it have to stay put for a click, so it is written in place. */
const progressLine = ({ progress }: Data): HTMLElement => element("div", { className: "harvest-status contract-progress" }, progress);

/** The button to take an offer, and why it can't be if so. */
function offerButtons(world: World, { id, problem, months }: Data): HTMLElement[] {
    const accept = element("button", { className: "button primary accept-contract", disabled: problem !== null, title: problem ?? `You then have ${months}` }, "Accept");
    accept.addEventListener("click", () => send(world, { type: "acceptContract", contract: id }));
    return [accept, ...(problem ? [hint(problem)] : [])];
}

/** The buttons to do the work in a contract that was taken, or to give it up. */
function workButtons(world: World, { id, ways, waiting }: Data): HTMLElement[] {
    const buttons: HTMLElement[] = ways.map(({ way, text, problem }) => {
        const start = element("button", { className: "button primary start-contract", disabled: problem !== null, title: problem ?? "Send your machines. What goes on the field is supplied" }, text);
        start.addEventListener("click", () => send(world, { type: "startContract", contract: id, way }));
        return start;
    });
    if (waiting) {
        const cancel = element("button", { className: "button", title: "Take the field out of the queue" }, "Cancel");
        cancel.addEventListener("click", () => send(world, { type: "cancelWork", ...waiting }));
        buttons.push(cancel);
    }
    const quit = deleteButton(world, `contract ${id}`, "Give up", () => send(world, { type: "giveUpContract", contract: id }), "Give up");
    quit.classList.add("give-up");
    quit.title = `You are paid for what is done, less ${CONTRACT_PENALTY * 100}%`;
    return [...buttons, quit];
}

/** A contract in the panel: what it is, for whom and how much, the time for it, and what can be done about it. */
function contractRow(world: World, contract: Data): HTMLElement {
    const { state, owner, price, grainTo, outcome, share, problem } = contract;
    const swatch = element("span", { className: "swatch" });
    swatch.style.background = owner === null ? "var(--ochre)" : `#${ownerColor(owner).toString(16).padStart(6, "0")}`;
    const show = element("button", { className: "contract-look", title: owner === null ? "Look at the market" : "Look at the field" }, swatch, element("span", { className: "field-name" }, inUnits(world, contract.title)));
    show.addEventListener("click", () => visit(world, contract));
    const note = (...text: string[]) => element("div", { className: "contract-note muted" }, text.join(" · "));
    const pay = element("span", { className: "field-size contract-pay" }, formatMoney(state === "ended" ? contract.paid : contract.pay));
    const rows: HTMLElement[] = [];
    if (state === "offered") {
        rows.push(note(contract.for, contract.needs));
        if (grainTo !== null) rows.push(note(`The grain is theirs: it goes to ${grainTo}`));
        if (price !== null) rows.push(note(`${formatMoney(price)} for 1,000 L, out of your stores`));
        rows.push(note(`You have ${contract.months} for it`, `the offer ends ${contract.offerEnds}`), element("div", { className: "contract-buttons" }, ...offerButtons(world, contract)));
    } else if (state === "active") {
        rows.push(note(contract.for, `until ${contract.until}`), progressLine(contract), ...(problem ? [hint(problem)] : []), element("div", { className: "contract-buttons" }, ...workButtons(world, contract)));
    } else {
        const how = { done: "Done", late: "Not done in time", "given up": "Given up", sold: "The land was sold" }[outcome!];
        rows.push(note(contract.for, `${how}${share < 1 ? `, ${Math.round(share * 100)}% done` : ""}`, contract.ended));
    }
    return element("div", { className: `contract-row ${state}` }, show, pay, ...rows);
}

const TABS = { offered: "Offers", active: "Active", ended: "Done" } as const;
const EMPTY: Record<Contract["state"], string> = {
    offered: "Nobody has work for you now. Neighbours and markets ask through the year, near your farm first, once you own land.",
    active: "You have no contracts to fulfil. Take one of the offers.",
    ended: "You have finished no contracts yet.",
};

/** The dock's Contracts panel: what neighbours and markets offer, what the player took on, and how that ended. */
export function contractsPanel(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const list = element("div", { className: "list-rows contract-list" });
    let tab: Contract["state"] = "offered";
    const tabs = (Object.keys(TABS) as Contract["state"][]).map((name) => {
        const button = element("button", { className: "button panel-tab" });
        button.addEventListener("click", () => (tab = name));
        return { name, button };
    });
    const node = element("div", { className: "sheet list-panel contracts-panel", hidden: true }, element("div", { className: "card-head" }, element("div", { className: "panel-tabs" }, ...tabs.map((t) => t.button))), list);
    let shown = "";
    return {
        node,
        update() {
            node.hidden = dock.panel !== "contracts";
            if (node.hidden) return;
            const now = look(world, "contracts", { state: tab });
            if (!now) return;
            if (tab === "offered" && now.fresh) send(world, { type: "offersSeen" });
            const contracts = now.list;
            const key = JSON.stringify([landUnit(world), tab, now.offered, now.active, contracts.map((c) => ({ ...c, progress: "" }))]);
            if (key === shown) {
                const lines = list.querySelectorAll(".contract-progress");
                for (const [i, { progress }] of contracts.entries()) if (lines[i] && lines[i].textContent !== progress) lines[i].textContent = progress;
                return;
            }
            shown = key;
            for (const { name, button } of tabs) {
                const count = name === "ended" ? 0 : now[name];
                button.textContent = `${TABS[name]}${count ? ` ${count}` : ""}`;
                button.classList.toggle("active", name === tab);
            }
            const top = list.scrollTop;
            list.replaceChildren(...(contracts.length ? contracts.map((c) => contractRow(world, c)) : [element("div", { className: "hint" }, EMPTY[tab])]));
            list.scrollTop = top;
        },
    };
}

/** News of contracts, under the top bar. */
export function contractsNote(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const text = element("span", { className: "auction-text contract-text" });
    const show = element("button", { className: "button" }, "Contracts");
    show.addEventListener("click", () => (dock.panel = "contracts"));
    const close = element("button", { className: "button", ariaLabel: "Close" }, "×");
    close.addEventListener("click", () => send(world, { type: "contractNewsRead" }));
    const node = element("div", { className: "sheet auction-note contracts-news", hidden: true, role: "status" }, text, show, close);
    let shown = "";
    let since = 0;
    return {
        node,
        update() {
            const news = inUnits(world, look(world, "contractNews") ?? "");
            if (news !== shown) {
                shown = news;
                since = world.time.realElapsed;
                node.hidden = !news;
                text.textContent = `${news}.`;
            }
            if (news && world.time.realElapsed - since > NEWS_FOR) send(world, { type: "contractNewsRead" });
        },
    };
}

/** Rows on the card of a neighbour's field for what the player can do, or does, there, with the field's `note` and the buttons to send `help`. */
export function contractRows(world: World, contract: Data, note: string, help: HTMLElement[]): HTMLElement[] {
    const rows = [element("div", { className: "card-section" }, "Contract"), row(inUnits(world, contract.title), formatMoney(contract.pay))];
    const grain = contract.grainTo === null ? [] : [row("Grain goes to", contract.grainTo, "It is your neighbour’s")];
    if (contract.state === "offered")
        return [...rows, row("Offer ends", contract.offerEnds), row("Time for it", contract.months), ...grain, element("div", { className: "field-hint muted" }, `${contract.needs}.`), element("div", { className: "contract-buttons" }, ...offerButtons(world, contract))];
    rows.push(row("Until", contract.until), ...grain, progressLine(contract));
    if (note) rows.push(hint(note));
    if (contract.problem) rows.push(hint(contract.problem));
    return [...rows, ...help, element("div", { className: "contract-buttons" }, ...workButtons(world, contract))];
}
