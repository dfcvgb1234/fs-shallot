import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import {
    acceptContract,
    acceptProblem,
    type Contract,
    contractFor,
    contractOn,
    contractProgress,
    Contracts,
    contractTitle,
    type FieldContract,
    giveUp,
    inDays,
    isFieldContract,
    lookedAt,
    needsText,
    startProblem,
    startWork,
    waysFor,
    wayText,
} from "./contracts";
import { ownerColor } from "./countryside/land-view";
import { Dock } from "./dock";
import { calendarAt, dateText, DAYS_PER_MONTH, durationText, MONTH, today } from "./economy/clock";
import { formatMoney } from "./economy/money";
import { CONTRACT_PENALTY } from "./economy/prices";
import { center, type Field, Fields, isGrain } from "./fields";
import { FieldWorks } from "./fields/crew";
import { harvestStatus } from "./fields/harvest";
import { cancelSowing, sowStatus } from "./fields/sowing";
import { cancelTilling, tillStatus } from "./fields/tillage";
import { cancelTreatment, treatStatus } from "./fields/treatment";
import { fetchProblem, haulProblem, onTheWay } from "./haul";
import { RtsCamera } from "./rts-camera";
import { deleteButton, element, helpRows, row, workText } from "./ui-fields";

/** Seconds that news of contracts stays up. */
const NEWS_FOR = 12;

const liters = (amount: number) => `${Math.round(amount).toLocaleString("en")} L`;
const dayText = (date: number) => dateText((date - calendarAt(0)) * MONTH);
const hint = (text: string) => element("div", { className: "field-hint harvest-hint contract-problem" }, `${text}.`);

/** Look at the field or market a contract is about. */
function visit(world: World, contract: Contract): void {
    const field = isFieldContract(contract) ? world.resource(Fields).list.find((f) => f.id === contract.field) : null;
    const at = field ? center(field.points) : isFieldContract(contract) ? null : contract.market.position;
    if (!at) return;
    Object.assign(world.resource(RtsCamera), { focusX: at[0], focusZ: at[1] });
    select(world, field ? { kind: "field", id: field.id } : { kind: "structure", id: (contract.market as { id: number }).id });
}

/** What the machines sent to a contract's field are doing: "none", "waiting" for one that is free, or something else. */
const workState = (world: World, { kind, field }: FieldContract): string =>
    (kind === "harvest" ? harvestStatus(world, field) : kind === "sow" ? sowStatus(world, field) : kind === "plough" || kind === "cultivate" ? tillStatus(world, field) : treatStatus(world, field)).state;

/** How a contract that was taken comes along, in a line or two. */
function progressText(world: World, contract: Contract): string {
    if (!isFieldContract(contract)) {
        const { market, crop, delivered, amount, id } = contract;
        const coming = onTheWay(world, market, crop, id);
        return `${liters(delivered)} brought${coming > 0 ? `, ${liters(coming)} on its way` : ""} · ${Math.floor(contractProgress(world, contract) * 100)}% of ${liters(amount)}`;
    }
    return workState(world, contract) === "none" ? "Not started" : workText(world, contract.field);
}

/** The lines that tell how a contract comes along. They change all the time, and the buttons beside them have to stay put for a click. */
const lines = new Map<HTMLElement, Contract>();

function progressLine(world: World, contract: Contract): HTMLElement {
    const node = element("div", { className: "harvest-status contract-progress" }, progressText(world, contract));
    lines.set(node, contract);
    return node;
}

function refreshLines(world: World): void {
    for (const [node, contract] of lines) {
        if (!node.isConnected) lines.delete(node);
        else if (contract.state === "active") {
            const text = progressText(world, contract);
            if (node.textContent !== text) node.textContent = text;
        }
    }
}

/** What holds a contract up that was taken, or null. */
function heldUp(world: World, contract: Contract): string | null {
    if (!isFieldContract(contract)) return onTheWay(world, contract.market, contract.crop, contract.id) > 0 ? null : fetchProblem(world, contract.market, contract.crop, contract.amount - contract.delivered);
    if (workState(world, contract) === "none") return startProblem(world, contract);
    return contract.kind === "harvest" && isGrain(contract.crop) ? haulProblem(world, contract.crop, contract.id) : null;
}

/** The button to take an offer, and why it can't be if so. */
function offerButtons(world: World, contract: Contract): HTMLElement[] {
    const problem = acceptProblem(world, contract);
    const accept = element("button", { className: "button primary accept-contract", disabled: problem !== null, title: problem ?? `You then have ${durationText(contract.months)}` }, "Accept");
    accept.addEventListener("click", () => acceptContract(world, contract.id));
    return [accept, ...(problem ? [hint(problem)] : [])];
}

/** The buttons to do the work in a contract that was taken, or to give it up. */
function workButtons(world: World, contract: Contract): HTMLElement[] {
    const buttons: HTMLElement[] = [];
    if (isFieldContract(contract)) {
        const state = workState(world, contract);
        if (state === "none")
            for (const way of waysFor(world, contract)) {
                const problem = startProblem(world, contract, way);
                const start = element("button", { className: "button primary start-contract", disabled: problem !== null, title: problem ?? "Send your machines. What goes on the field is supplied" }, wayText(contract, way));
                start.addEventListener("click", () => startWork(world, contract, way));
                buttons.push(start);
            }
        if (state === "waiting" && contract.kind !== "harvest") {
            const cancel = element("button", { className: "button", title: "Take the field out of the queue" }, "Cancel");
            cancel.addEventListener("click", () => {
                for (const take of [cancelSowing, cancelTilling, cancelTreatment]) take(world, contract.field);
            });
            buttons.push(cancel);
        }
    }
    const quit = deleteButton(world, `contract ${contract.id}`, "Give up", () => giveUp(world, contract.id), "Give up");
    quit.classList.add("give-up");
    quit.title = `You are paid for what is done, less ${CONTRACT_PENALTY * 100}%`;
    return [...buttons, quit];
}

/** What changes on a contract's rows from day to day. */
const keyOf = (world: World, contract: Contract): string =>
    `${contract.id}${contract.state}${contract.state === "offered" ? acceptProblem(world, contract) : contract.state === "active" ? `${heldUp(world, contract)}${isFieldContract(contract) ? workState(world, contract) + waysFor(world, contract).map((way) => startProblem(world, contract, way)) : ""}` : ""}`;

const dayOf = (world: World) => Math.floor(today(world) * DAYS_PER_MONTH);

/** A contract in the panel: what it is, for whom and how much, the time for it, and what can be done about it. */
function contractRow(world: World, contract: Contract): HTMLElement {
    const now = today(world);
    const swatch = element("span", { className: "swatch" });
    swatch.style.background = isFieldContract(contract) ? `#${ownerColor(contract.owner).toString(16).padStart(6, "0")}` : "var(--ochre)";
    const look = element("button", { className: "contract-look", title: isFieldContract(contract) ? "Look at the field" : "Look at the market" }, swatch, element("span", { className: "field-name" }, contractTitle(contract)));
    look.addEventListener("click", () => visit(world, contract));
    const note = (...text: string[]) => element("div", { className: "contract-note muted" }, text.join(" · "));
    const { state, outcome } = contract;
    const pay = element("span", { className: "field-size contract-pay" }, formatMoney(state === "ended" ? contract.paid : contract.pay));
    const rows: HTMLElement[] = [];
    if (state === "offered") {
        rows.push(
            note(contractFor(world, contract), needsText(contract)),
            note(`You have ${durationText(contract.months)} for it`, `the offer ends ${inDays(contract.until - now)}`),
            element("div", { className: "contract-buttons" }, ...offerButtons(world, contract)),
        );
        if (isFieldContract(contract) && contract.market) rows.splice(1, 0, note(`The grain is theirs: it goes to ${contract.market.name}`));
        if (!isFieldContract(contract)) rows.splice(1, 0, note(`${formatMoney(contract.price)} for 1,000 L, out of your silos`));
    } else if (state === "active") {
        const problem = heldUp(world, contract);
        rows.push(note(contractFor(world, contract), `until ${dayText(contract.by)}, ${inDays(contract.by - now)}`), progressLine(world, contract), ...(problem ? [hint(problem)] : []), element("div", { className: "contract-buttons" }, ...workButtons(world, contract)));
    } else {
        const how = { done: "Done", late: "Not done in time", "given up": "Given up", sold: "The land was sold" }[outcome!];
        rows.push(note(contractFor(world, contract), `${how}${contract.share < 1 ? `, ${Math.round(contract.share * 100)}% done` : ""}`, dayText(contract.ended)));
    }
    return element("div", { className: `contract-row ${state}` }, look, pay, ...rows);
}

const TABS = { offered: "Offers", active: "Active", ended: "Done" } as const;
const EMPTY: Record<Contract["state"], string> = {
    offered: "Nobody has work for you now. Neighbours and markets ask through the year, near your farm first, once you own land.",
    active: "You have no contracts to fulfil. Take one of the offers.",
    ended: "You have finished no contracts yet.",
};

/** The dock's Contracts panel: what neighbours and markets offer, what the player took on, and how that ended. */
export function contractsPanel(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Contracts);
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
            if (tab === "offered") lookedAt(world);
            const contracts = state.list.filter((c) => c.state === tab).sort((a, b) => (tab === "ended" ? b.ended - a.ended : tab === "active" ? a.by - b.by : a.until - b.until));
            const key = `${tab}:${state.version}:${dayOf(world)}:${contracts.map((c) => keyOf(world, c)).join()}`;
            if (key === shown) return;
            shown = key;
            for (const { name, button } of tabs) {
                const count = name === "ended" ? 0 : state.list.filter((c) => c.state === name).length;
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
    const state = world.resource(Contracts);
    const dock = world.resource(Dock);
    const text = element("span", { className: "auction-text contract-text" });
    const show = element("button", { className: "button" }, "Contracts");
    show.addEventListener("click", () => (dock.panel = "contracts"));
    const close = element("button", { className: "button", ariaLabel: "Close" }, "×");
    close.addEventListener("click", () => (state.news = ""));
    const node = element("div", { className: "sheet auction-note contracts-news", hidden: true, role: "status" }, text, show, close);
    let shown = "";
    let since = 0;
    return {
        node,
        update() {
            refreshLines(world);
            const { news } = state;
            if (news !== shown) {
                shown = news;
                since = world.time.realElapsed;
                node.hidden = !news;
                text.textContent = `${news}.`;
            }
            if (news && world.time.realElapsed - since > NEWS_FOR) state.news = "";
        },
    };
}

/** What changes on the card of a neighbour's field with its contract. */
export function contractKey(world: World, field: Field): string {
    const contract = field.owner ? contractOn(world, field.id) : null;
    return contract ? `${keyOf(world, contract)}${dayOf(world)}${world.resource(FieldWorks).map((work) => (work.crew(world, field.id).length ? work.helpProblem(world, field.id) : ""))}` : "";
}

/** Rows on the card of a neighbour's field for what the player can do, or does, there. */
export function contractRows(world: World, field: Field): HTMLElement[] {
    const contract = contractOn(world, field.id);
    if (!contract) return [];
    const now = today(world);
    const rows = [element("div", { className: "card-section" }, "Contract"), row(contractTitle(contract), formatMoney(contract.pay))];
    if (contract.state === "offered") {
        rows.push(row("Offer ends", inDays(contract.until - now)), row("Time for it", durationText(contract.months)));
        if (contract.market) rows.push(row("Grain goes to", contract.market.name, "It is your neighbour’s"));
        return [...rows, element("div", { className: "field-hint muted" }, `${needsText(contract)}.`), element("div", { className: "contract-buttons" }, ...offerButtons(world, contract))];
    }
    const problem = heldUp(world, contract);
    rows.push(row("Until", `${dayText(contract.by)}, ${inDays(contract.by - now)}`));
    if (contract.market) rows.push(row("Grain goes to", contract.market.name, "It is your neighbour’s"));
    rows.push(progressLine(world, contract));
    if (field.note) rows.push(hint(field.note));
    if (problem) rows.push(hint(problem));
    return [...rows, ...helpRows(world, field.id), element("div", { className: "contract-buttons" }, ...workButtons(world, contract))];
}
