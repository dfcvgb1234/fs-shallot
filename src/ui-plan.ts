import type { World } from "@dylanebert/shallot";
import { leavePlanning, setTool } from "./build";
import { durationText } from "./economy/clock";
import { formatMoney, Money, spendable } from "./economy/money";
import {
    cancelProject,
    confirmPlan,
    confirmProblem,
    discardPlan,
    planCost,
    planJobs,
    planProblem,
    Planning,
    type Project,
    refundFor,
    removeItems,
    undoPlan,
    waitingFor,
} from "./planning";
import { confirmRemoval, removalAsked } from "./removal";
import { element } from "./ui-fields";
import { loanButton, loanFits } from "./ui-loan";

const priceText = (cost: number) => (cost > 0 ? formatMoney(cost) : "Free");
/** Months left of a project, once it has started. */
const left = ({ price, progress }: Project) => durationText(price.months * (1 - progress));

/** The panels for the plan in hand and for what is being built, on the right. */
export function planPanel(world: World): { node: HTMLElement; update(): void } {
    const planning = world.resource(Planning);
    const money = world.resource(Money);

    const list = element("div", { className: "plan-list" });
    const empty = element("div", { className: "hint" }, "Take a tool from Build and draw. Nothing is built or paid until you confirm.");
    const total = element("span", { className: "plan-total" });
    const rest = element("span", { className: "plan-rest" });
    const problem = element("div", { className: "plan-problem" });
    const undo = element("button", { className: "button plan-undo", title: "Take back the last thing you drew" }, "Undo");
    undo.addEventListener("click", () => undoPlan(world));
    const discard = element("button", { className: "button danger", title: "Empty the plan" }, "Discard");
    discard.addEventListener("click", () => {
        if (confirmRemoval(world, "plan")) discardPlan(world);
    });
    const confirm = element("button", { className: "button primary plan-confirm" }, "Confirm");
    confirm.addEventListener("click", () => {
        setTool(world, null);
        if (confirmPlan(world)) leavePlanning(world);
    });
    const loan = loanButton(world, () => {
        setTool(world, null);
        const jobs = planJobs(world);
        return {
            label: jobs.length === 1 ? `the ${jobs[0]!.label.toLowerCase()}` : `a plan of ${jobs.length} jobs`,
            kind: "property",
            cost: () => planCost(world),
            problem: () => (planning.active ? planProblem(world) : "The plan is closed"),
            buy(id) {
                const built = confirmPlan(world, id);
                if (built) leavePlanning(world);
                return built;
            },
        };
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

    let shownPlan = "";
    let shownProjects = "";
    let lines = new Map<Project, { fill: HTMLElement; status: HTMLElement; cancel: HTMLElement }>();
    return {
        node,
        update() {
            plan.hidden = !planning.active;
            building.hidden = planning.projects.length === 0;
            if (planning.active) {
                const why = confirmProblem(world);
                const asked = removalAsked(world, "plan");
                const problems = planning.items.map((item) => item.problem).join("|");
                const key = `${planning.version}:${Math.round(money.balance)}:${why}:${asked}:${problems}`;
                if (key !== shownPlan) {
                    shownPlan = key;
                    const jobs = planJobs(world);
                    const cost = planCost(world);
                    empty.hidden = planning.items.length > 0;
                    list.replaceChildren(
                        ...jobs.map((job) => {
                            const wrong = job.items.find((item) => item.problem)?.problem ?? "";
                            const remove = element("button", { className: "button plan-remove", title: "Take this out of the plan" }, "×");
                            remove.addEventListener("click", () => removeItems(world, job.items));
                            return element(
                                "div",
                                { className: `plan-row${wrong ? " wrong" : ""}` },
                                element("span", { className: "plan-name" }, job.label, ...(job.detail ? [element("span", { className: "muted" }, ` ${job.detail}`)] : [])),
                                element("span", { className: "plan-cost" }, priceText(job.price.cost)),
                                remove,
                                element("span", { className: "plan-note" }, wrong || (job.work.kind === "field" ? "Ploughed by your tractor" : job.price.months > 0 ? durationText(job.price.months) : "Ready at once")),
                            );
                        }),
                    );
                    total.textContent = formatMoney(cost);
                    rest.textContent = formatMoney(money.balance - cost);
                    rest.classList.toggle("short", Math.round(money.balance - cost) < 0);
                    rest.title = money.balance < cost && spendable(world) >= cost ? "Below zero you are on your credit line, and pay interest" : "";
                    problem.textContent = jobs.length ? (why ?? "") : "";
                    problem.hidden = !problem.textContent;
                    confirm.disabled = why !== null;
                    confirm.title = why ?? "Pay and start building";
                    loan.hidden = !loanFits(world, cost);
                    loan.disabled = planProblem(world) !== null;
                    undo.disabled = discard.disabled = planning.items.length === 0;
                    discard.textContent = asked ? "Sure?" : "Discard";
                }
            }
            const key = planning.projects.map((p) => p.id).join();
            if (key !== shownProjects) {
                shownProjects = key;
                lines = new Map();
                projects.replaceChildren(
                    ...planning.projects.map((project) => {
                        const fill = element("span", {});
                        const status = element("span", { className: "plan-note" });
                        const cancel = element("button", { className: "button plan-remove" }, "×");
                        cancel.addEventListener("click", () => {
                            if (confirmRemoval(world, `project ${project.id}`)) cancelProject(world, project.id);
                        });
                        lines.set(project, { fill, status, cancel });
                        return element(
                            "div",
                            { className: "plan-row" },
                            element("span", { className: "plan-name" }, project.label, ...(project.detail ? [element("span", { className: "muted" }, ` ${project.detail}`)] : [])),
                            element("span", {}),
                            cancel,
                            status,
                            element("div", { className: "progress" }, fill),
                        );
                    }),
                );
            }
            // Written in place, so the buttons stay put while the work goes on.
            for (const [project, { fill, status, cancel }] of lines) {
                const first = waitingFor(world, project);
                const text = first ? `Waits for: ${first.label.toLowerCase()}` : `${left(project)} left`;
                if (status.textContent !== text) status.textContent = text;
                fill.style.width = `${project.progress * 100}%`;
                cancel.title = `Stop, and get ${formatMoney(refundFor(project))} back`;
                const face = removalAsked(world, `project ${project.id}`) ? "Sure?" : "×";
                if (cancel.textContent !== face) cancel.textContent = face;
            }
        },
    };
}
