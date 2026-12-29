import type { World } from "@dylanebert/shallot";
import { leavePlanning, setTool } from "./build";
import { formatMoney } from "./economy/money";
import { look, send } from "./protocol";
import { confirmRemoval, removalAsked } from "./removal";
import { element } from "./ui-fields";
import { loanButton, loanFits } from "./ui-loan";
import { inUnits, landUnit } from "./units";

const priceText = (cost: number) => (cost > 0 ? formatMoney(cost) : "Free");

/** The panels for the plan in hand and for what is being built, on the right. */
export function planPanel(world: World): { node: HTMLElement; update(): void } {
    const list = element("div", { className: "plan-list" });
    const empty = element("div", { className: "hint" }, "Take a tool from Build and draw. Nothing is built or paid until you confirm.");
    const total = element("span", { className: "plan-total" });
    const rest = element("span", { className: "plan-rest" });
    const problem = element("div", { className: "plan-problem" });
    const undo = element("button", { className: "button plan-undo", title: "Take back the last thing you drew" }, "Undo");
    undo.addEventListener("click", () => send(world, { type: "undoPlan" }));
    const discard = element("button", { className: "button danger", title: "Empty the plan" }, "Discard");
    discard.addEventListener("click", () => {
        if (confirmRemoval(world, "plan")) send(world, { type: "discardPlan" });
    });
    const confirm = element("button", { className: "button primary plan-confirm" }, "Confirm");
    confirm.addEventListener("click", async () => {
        setTool(world, null);
        if ((await send(world, { type: "confirmPlan" })) === null) leavePlanning(world);
    });
    const loan = loanButton(world, () => {
        setTool(world, null);
        return { purchase: { what: "plan" }, bought: () => leavePlanning(world) };
    });
    const plan = element(
        "div",
        { className: "plan-panel" },
        element("div", { className: "plan-title" }, "Plan"),
        empty,
        list,
        element("div", { className: "stat-row" }, element("span", { className: "stat-label" }, "Total"), total),
        element("div", { className: "stat-row" }, element("span", { className: "stat-label" }, "Money left after"), rest),
        problem,
        element("div", { className: "plan-actions" }, undo, discard, confirm),
        loan,
    );

    const projects = element("div", { className: "plan-list" });
    const building = element("div", { className: "plan-panel construction" }, element("div", { className: "plan-title" }, "Under construction"), projects);
    const node = element("div", { className: "plan-side" }, plan, building);
    // Until it is known what is in them.
    plan.hidden = building.hidden = confirm.disabled = true;

    let shownPlan = "";
    let shownProjects = "";
    let lines: { fill: HTMLElement; status: HTMLElement; cancel: HTMLElement }[] = [];
    return {
        node,
        update() {
            const [now, going] = [look(world, "plan"), look(world, "projects")];
            if (now === undefined || !going) return;
            plan.hidden = !now;
            const asked = removalAsked(world, "plan");
            const key = `${JSON.stringify(now)}:${asked}:${landUnit(world)}`;
            if (now && key !== shownPlan) {
                shownPlan = key;
                const { jobs, cost, left, problem: why } = now;
                empty.hidden = !now.empty;
                list.replaceChildren(
                    ...jobs.map(({ items, label, detail, cost: price, wrong, time }) => {
                        const remove = element("button", { className: "button plan-remove", title: "Take this out of the plan" }, "×");
                        remove.addEventListener("click", () => send(world, { type: "unplan", items }));
                        return element(
                            "div",
                            { className: `plan-row${wrong ? " wrong" : ""}` },
                            element("span", { className: "plan-name" }, label, ...(detail ? [element("span", { className: "muted" }, ` ${inUnits(world, detail)}`)] : [])),
                            element("span", { className: "plan-cost" }, priceText(price)),
                            remove,
                            element("span", { className: "plan-note" }, wrong || time),
                        );
                    }),
                );
                total.textContent = formatMoney(cost);
                rest.textContent = formatMoney(left);
                rest.classList.toggle("short", left < 0);
                rest.title = now.onCredit ? "Below zero you are on your credit line, and pay interest" : "";
                problem.textContent = jobs.length ? (why ?? "") : "";
                problem.hidden = !problem.textContent;
                confirm.disabled = why !== null;
                confirm.title = why ?? "Pay and start building";
                loan.hidden = !loanFits(world, cost);
                loan.disabled = now.unfit;
                undo.disabled = discard.disabled = now.empty;
                discard.textContent = asked ? "Sure?" : "Discard";
            }
            building.hidden = going.length === 0;
            const ids = [landUnit(world), ...going.map(({ id }) => id)].join();
            if (ids !== shownProjects) {
                shownProjects = ids;
                lines = going.map(({ id }) => {
                    const cancel = element("button", { className: "button plan-remove" }, "×");
                    cancel.addEventListener("click", () => {
                        if (confirmRemoval(world, `project ${id}`)) send(world, { type: "cancelProject", project: id });
                    });
                    return { fill: element("span", {}), status: element("span", { className: "plan-note" }), cancel };
                });
                projects.replaceChildren(
                    ...going.map(({ label, detail }, i) => {
                        const { fill, status, cancel } = lines[i]!;
                        return element(
                            "div",
                            { className: "plan-row" },
                            element("span", { className: "plan-name" }, label, ...(detail ? [element("span", { className: "muted" }, ` ${inUnits(world, detail)}`)] : [])),
                            element("span", {}),
                            cancel,
                            status,
                            element("div", { className: "progress" }, fill),
                        );
                    }),
                );
            }
            // Written in place, so the buttons stay put while the work goes on.
            for (const [i, { id, progress, left, waitsFor, refund }] of going.entries()) {
                const { fill, status, cancel } = lines[i]!;
                const text = waitsFor ? `Waits for: ${waitsFor.toLowerCase()}` : `${left} left`;
                if (status.textContent !== text) status.textContent = text;
                fill.style.width = `${progress * 100}%`;
                cancel.title = `Stop, and get ${formatMoney(refund)} back`;
                const face = removalAsked(world, `project ${id}`) ? "Sure?" : "×";
                if (cancel.textContent !== face) cancel.textContent = face;
            }
        },
    };
}
