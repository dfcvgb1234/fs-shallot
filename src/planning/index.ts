import type { Plugin, World } from "@dylanebert/shallot";
import { Areas, AreasPlugin, createArea, setSurface, SURFACE_LABELS } from "../areas";
import { addBarrier, addGate, type Barrier, Barriers, BarriersPlugin } from "../barriers";
import { Land, landProblem, PLAYER } from "../countryside/land";
import { ClockPlugin, gameDelta, MONTH } from "../economy/clock";
import { refund, shortage, spend } from "../economy/money";
import { createField, drapedLine, Fields, FieldsPlugin, post, postSize } from "../fields";
import type { Point2 } from "../fields/geometry";
import { ploughProblem, startTilling, TillagePlugin } from "../fields/tillage";
import { addRoad, bridgeBetween, drawDeck, Roads, RoadsPlugin, spanProblem } from "../roads";
import { addStructure, makeStructure, placementProblem, setConstruction, STRUCTURE_LIST, type Structure, Structures, StructuresPlugin } from "../structures";
import {
    type Earthwork,
    type Heightmap,
    moveEarth,
    previewTerrain,
    RESOLUTION,
    settleTerrain,
    shownMap,
    type Surface,
    Terrain,
    TerrainPlugin,
} from "../terrain";
import { addPlant, clearPlanned, showPlannedPlants, VegetationPlugin } from "../vegetation";
import { Vehicles } from "../vehicles";
import { Intake, type Spec } from "./intake";
import { earthVolume, type Job, jobsOf, joinsRoad, type Labels, linesOf, type PlanItem, sparse, standsOn, type Work } from "./jobs";

export * from "./intake";
export * from "./jobs";

/** A paid job on its way to being finished. */
export interface Project extends Omit<Job, "items"> {
    id: number;
    /** 0 to 1 */
    progress: number;
    /** projects that have to be finished before this one starts */
    after: number[];
    /** its building site, for a building */
    structure: Structure | null;
    /** share of its earth moved so far, for earthworks */
    moved: number;
    /** the loan it is built on, if any */
    loan?: number;
}

export const Planning = {
    create: () => ({
        /** whether the plan is open: the tools draw into it, and the ground shows as planned */
        active: false,
        items: [] as PlanItem[],
        projects: [] as Project[],
        nextId: 1,
        /** the press of the button that made the last item (see Intake.gesture) */
        gesture: 0,
        /** bumped on any change of the plan or of what is being built */
        version: 0,
        /** meters each sample still has to move for the earthworks under way, and what the plan's strokes add to that */
        remaining: new Float32Array(RESOLUTION * RESOLUTION),
        draft: new Float32Array(RESOLUTION * RESOLUTION),
        /** what the caches below were last worked out for */
        jobsFor: -1,
        jobs: [] as Job[],
        checkedFor: "",
        roadsFor: "",
        shape: -1,
        /** the seed and size of the map planned on */
        map: null as { seed: number; size: number } | null,
    }),
};

const LABELS: Labels = {
    structure: (kind) => STRUCTURE_LIST.find((s) => s.kind === kind)?.label ?? kind,
    surface: (kind) => SURFACE_LABELS[kind as Surface],
};

const mapSize = (world: World) => world.resource(Terrain).map?.settings.size ?? 1024;

/** Open the plan, or close it: what is in it stays, hidden, for the next time. Close through `leavePlanning` in ../build. */
export function setPlanning(world: World, active: boolean): void {
    const state = world.resource(Planning);
    if (state.active === active || (active && world.resource(Intake).sandbox)) return;
    state.active = active;
    world.resource(Intake).take = active ? (spec) => take(world, spec) : null;
    for (const { structure } of state.items) {
        if (active) structure?.spawn(world);
        else structure?.despawn(world);
    }
    changed(world);
    refreshGround(world);
}

function changed(world: World): void {
    world.resource(Planning).version++;
    syncIntake(world);
    showPlants(world);
}

/** Put what a tool made into the plan. */
function take(world: World, spec: Spec): void {
    const state = world.resource(Planning);
    const last = state.items.at(-1);
    if (spec.kind === "clear" && last?.spec.kind === "clear" && state.gesture === world.resource(Intake).gesture) {
        // One sweep of the brush is one thing to undo.
        for (const [key, at] of spec.plants) last.spec.plants.set(key, at);
        changed(world);
        return;
    }
    // An area gets one new surface.
    if (spec.kind === "resurface") state.items = state.items.filter(({ spec: s }) => s.kind !== "resurface" || s.area !== spec.area);
    let structure: Structure | null = null;
    if (spec.kind === "structure") {
        structure = makeStructure(spec.structure);
        structure.position = [...spec.position];
        structure.heading = spec.heading;
        structure.ghost = { valid: true, planned: true };
        structure.spawn(world);
    }
    state.gesture = world.resource(Intake).gesture;
    state.items.push({ id: state.nextId++, spec, structure, problem: "" });
    changed(world);
}

/** Plan another surface for an area. The one it has takes the item out of the plan again. */
export function planSurface(world: World, id: number, surface: Surface): void {
    if (world.resource(Intake).sandbox) return setSurface(world, id, surface);
    const area = world.resource(Areas).list.find((a) => a.id === id);
    if (!area) return;
    setPlanning(world, true);
    if (area.surface !== surface) return take(world, { kind: "resurface", area: id, surface, points: area.points });
    const { items } = world.resource(Planning);
    removeItems(world, items.filter(({ spec }) => spec.kind === "resurface" && spec.area === id));
}

/** The surface an area has, or will have. */
export function plannedSurface(world: World, id: number, now: Surface): Surface {
    const { items, projects } = world.resource(Planning);
    for (const spec of [...items.map((i) => i.spec).reverse(), ...projects.map((p) => p.work).reverse()])
        if (spec.kind === "resurface" && spec.area === id) return spec.surface;
    return now;
}

/** Keep the terrain stroke that just ended: what the ground on show has over the plan so far. */
export function keepStroke(world: World): void {
    const state = world.resource(Planning);
    if (!state.active) return;
    const earth = sparse(strokeChange(world));
    if (earth.index.length === 0) return;
    addEarth(state.draft, earth, 1);
    state.items.push({ id: state.nextId++, spec: { kind: "stroke", earth }, structure: null, problem: "" });
    changed(world);
}

function strokeChange(world: World): Float32Array {
    const { remaining, draft } = world.resource(Planning);
    return world.resource(Terrain).planned.map((h, k) => h - remaining[k]! - draft[k]!);
}

/** m³ the plan moves, with the stroke in progress. */
export function plannedVolume(world: World): number {
    const { remaining, active, draft } = world.resource(Planning);
    const { planned, shown } = world.resource(Terrain);
    return earthVolume(active && shown ? planned.map((h, k) => h - remaining[k]!) : draft, mapSize(world));
}

function addEarth(to: Float32Array, { index, change }: Earthwork, share: number): void {
    for (let n = 0; n < index.length; n++) to[index[n]!] = to[index[n]!]! + change[n]! * share;
}

/** Show the ground as it will be while planning, or as it is. */
function refreshGround(world: World): void {
    const { active, remaining, draft } = world.resource(Planning);
    previewTerrain(world, active ? remaining.map((h, k) => h + draft[k]!) : null);
}

/** Add up the strokes and unfinished earthworks again. */
function recountEarth(world: World): void {
    const state = world.resource(Planning);
    state.draft.fill(0);
    for (const { spec } of state.items) if (spec.kind === "stroke") addEarth(state.draft, spec.earth, 1);
    state.remaining.fill(0);
    for (const { work, moved } of state.projects) if (work.kind === "earthworks") addEarth(state.remaining, work.earth, 1 - moved);
    refreshGround(world);
}

/** Take things out of the plan, and the gates of a hedge or fence with it. */
export function removeItems(world: World, items: readonly PlanItem[]): void {
    const state = world.resource(Planning);
    const gone = new Set(items);
    const barriers = new Set(items.map(({ spec }) => (spec.kind === "barrier" ? spec.barrier.id : 0)));
    for (const item of state.items) if (item.spec.kind === "gate" && barriers.has(item.spec.barrier)) gone.add(item);
    if (gone.size === 0) return;
    for (const { structure } of gone) if (state.active) structure?.despawn(world);
    state.items = state.items.filter((item) => !gone.has(item));
    if ([...gone].some(({ spec }) => spec.kind === "stroke")) recountEarth(world);
    changed(world);
}

/** Take back the last thing drawn into the plan: a road with the bridges on it. */
export function undoPlan(world: World): void {
    const { items } = world.resource(Planning);
    const last = items.at(-1);
    const group = last?.spec.kind === "road" ? last.spec.group : undefined;
    removeItems(world, items.filter((item) => item === last || (group !== undefined && item.spec.kind === "road" && item.spec.group === group)));
}

export function discardPlan(world: World): void {
    removeItems(world, world.resource(Planning).items);
}

/** The lines of the plan, with their prices. */
export function planJobs(world: World): readonly Job[] {
    const state = world.resource(Planning);
    if (state.jobsFor !== state.version) {
        state.jobsFor = state.version;
        state.jobs = jobsOf(state.items, state.draft, mapSize(world), LABELS);
    }
    return state.jobs;
}

export const planCost = (world: World) => planJobs(world).reduce((sum, job) => sum + job.price.cost, 0);

/** Why something in the plan can't be built as things stand, or "". */
function itemProblem(world: World, { spec, structure }: PlanItem): string {
    if (structure) return placementProblem(world, structure) ?? "";
    if (spec.kind === "gate" && !barrierOf(world, spec.barrier)) return "Its hedge or fence is gone";
    if (spec.kind === "resurface" && !world.resource(Areas).list.some((a) => a.id === spec.area)) return "The area is gone";
    // Land can be lost again.
    if (spec.kind === "field") return landProblem(world, spec.points, true) || (ploughProblem(world) ?? "");
    if (spec.kind === "area") return landProblem(world, spec.points, true);
    const map = shownMap(world);
    if (spec.kind === "road" && spec.bridge && map) return spanProblem(map, spec.points[0]!, spec.points.at(-1)!);
    return "";
}

/** Look again at whether everything planned still fits, after anything it depends on changed. */
function checkItems(world: World, now = false): void {
    const state = world.resource(Planning);
    const terrain = world.resource(Terrain);
    const checkedFor = [
        state.version,
        terrain.version,
        terrain.settled,
        world.resource(Structures).version,
        world.resource(Fields).version,
        world.resource(Roads).graph.version,
        world.resource(Barriers).version,
        world.resource(Areas).version,
        // What there is to plough a field with.
        world.resource(Vehicles).list.map((v) => v.model).join("+"),
        world.resource(Land).plots.filter((p) => p.owner === PLAYER).length,
    ].join();
    if (!state.active || (!now && checkedFor === state.checkedFor)) return;
    state.checkedFor = checkedFor;
    for (const item of state.items) {
        item.problem = itemProblem(world, item);
        item.structure?.setGhostValid(world, item.problem === "");
    }
}

/** A hedge or fence that stands, is being put up, or is planned. */
function barrierOf(world: World, id: number): Barrier | null {
    const { items, projects } = world.resource(Planning);
    const real = world.resource(Barriers).list.find((b) => b.id === id);
    if (real) return real;
    for (const work of [...projects.map((p) => p.work), ...items.map((i) => i.spec)]) if (work.kind === "barrier" && work.barrier.id === id) return work.barrier;
    return null;
}

/** Tell the tools what is planned and being built, so that new things fit in with it. */
function syncIntake(world: World): void {
    const { active, items, projects } = world.resource(Planning);
    const intake = world.resource(Intake);
    const drawn = active ? items : [];
    const works: (Work | PlanItem["spec"])[] = [...projects.map((p) => p.work), ...drawn.map((i) => i.spec)];
    intake.structures = drawn.flatMap((i) => i.structure ?? []);
    intake.fields = works.filter((w) => w.kind === "field");
    intake.areas = works.filter((w) => w.kind === "area");
    intake.barriers = works.flatMap((w) => (w.kind === "barrier" ? [w.barrier] : []));
    intake.gates = works.filter((w) => w.kind === "gate");
    intake.cleared = new Set(works.flatMap((w) => (w.kind === "clear" ? [...w.plants.keys()] : [])));
    const roads = works.filter((w) => w.kind === "road");
    intake.roads = roads.length ? world.resource(Roads).graph.clone() : null;
    const map = shownMap(world);
    for (const { points, type, curve, bridge } of roads) intake.roads!.addRoad(points, type, curve, bridge && map ? bridgeBetween(map, points[0]!, points.at(-1)!) : undefined);
    world.resource(Planning).roadsFor = String(world.resource(Roads).graph.version);
}

function showPlants(world: World): void {
    const { active, items } = world.resource(Planning);
    showPlannedPlants(world, active ? items.flatMap(({ spec }) => (spec.kind === "plant" ? [spec] : [])) : []);
}

/** Why the plan can't be built, whatever it costs, or null. */
export function planProblem(world: World): string | null {
    checkItems(world);
    const jobs = planJobs(world);
    if (jobs.length === 0) return "Nothing is planned yet";
    const wrong = jobs.flatMap((job) => job.items).filter((item) => item.problem);
    const noPlough = ploughProblem(world);
    if (wrong.some(({ spec, problem }) => spec.kind !== "field" || problem !== noPlough)) return "Something in the plan doesn't fit";
    if (wrong.length) return `A field has to be ploughed. ${noPlough}`;
    return null;
}

/** Why the plan can't be confirmed, or null. */
export const confirmProblem = (world: World): string | null => planProblem(world) ?? shortage(world, planCost(world));

/** Pay for the plan and start building it, on a `loan` or not. Returns false, changing nothing, when it can't be (see `confirmProblem`). */
export function confirmPlan(world: World, loan?: number): boolean {
    const state = world.resource(Planning);
    if (!state.active) return false;
    checkItems(world, true);
    if (confirmProblem(world) || !spend(world, planCost(world))) return false;
    const size = mapSize(world);
    for (const { items, ...job } of planJobs(world)) {
        const { work } = job;
        const plan = items[0]!.structure;
        const after = state.projects.filter((p) => mustWait(world, work, plan, p, size)).map((p) => p.id);
        // The building site stands where the plan showed it.
        plan?.despawn(world);
        const structure = work.kind === "structure" ? addStructure(world, work.structure, work.position, work.heading, 0) : null;
        if (structure) structure.loan = loan;
        state.projects.push({ ...job, id: state.nextId++, progress: 0, after, structure, moved: 0, loan });
    }
    state.items = [];
    recountEarth(world);
    changed(world);
    advanceProjects(world, 0);
    return true;
}

/** Whether some work can only start once another project is done. */
function mustWait(world: World, work: Work, structure: Structure | null, { work: other }: Project, size: number): boolean {
    if (other.kind === "earthworks") return standsOn(work, structure, other.earth, size);
    if (other.kind === "road") return work.kind === "road" && joinsRoad(work, other);
    if (other.kind === "barrier") return work.kind === "gate" && work.barrier === other.barrier.id;
    return false;
}

/** What cancelling a project pays back: the share not built yet. */
export const refundFor = (project: Project) => Math.round(project.price.cost * (1 - project.progress));

/** Whether a project waits for another to finish. */
export function waitingFor(world: World, project: Project): Project | null {
    return world.resource(Planning).projects.find((p) => project.after.includes(p.id)) ?? null;
}

/** Stop a project and pay back what isn't done. Earth moved so far stays moved. */
export function cancelProject(world: World, id: number): void {
    const state = world.resource(Planning);
    const project = state.projects.find((p) => p.id === id);
    if (!project) return;
    state.projects = state.projects.filter((p) => p !== project);
    refund(world, refundFor(project), project.loan);
    if (project.structure) removeSite(world, project.structure);
    if (project.work.kind === "earthworks") {
        if (project.moved > 0) settleTerrain(world);
        recountEarth(world);
        // Buildings that counted on the ground being levelled can't go up without it.
        for (const p of [...state.projects])
            if (p.structure && p.progress === 0 && p.after.includes(id) && placementProblem(world, p.structure)) cancelProject(world, p.id);
    }
    changed(world);
}

function removeSite(world: World, structure: Structure): void {
    const structures = world.resource(Structures);
    if (!structures.list.includes(structure)) return;
    structure.despawn(world);
    structures.list = structures.list.filter((s) => s !== structure);
    if (structures.selected === structure.id) structures.selected = 0;
    structures.version++;
}

/** Whether what a project works on is still there. */
function stands(world: World, { work, structure }: Project): boolean {
    if (structure) return world.resource(Structures).list.includes(structure);
    if (work.kind === "gate") return barrierOf(world, work.barrier) !== null;
    if (work.kind === "resurface") return world.resource(Areas).list.some((a) => a.id === work.area);
    return true;
}

/** Build for `seconds` of game time. */
export function advanceProjects(world: World, seconds: number): void {
    const state = world.resource(Planning);
    // In the order they were confirmed, so work freed by a finished job can start in the same step.
    for (const project of [...state.projects]) {
        if (!stands(world, project)) {
            cancelProject(world, project.id);
            continue;
        }
        if (!state.projects.includes(project) || waitingFor(world, project)) continue;
        const { months } = project.price;
        project.progress = months > 0 ? Math.min(1, project.progress + seconds / (months * MONTH)) : 1;
        const done = project.progress >= 1 - 1e-9;
        const { work, structure } = project;
        if (work.kind === "earthworks") {
            const share = (done ? 1 : project.progress) - project.moved;
            if (done || share >= 0.005) {
                moveEarth(world, work.earth, share);
                addEarth(state.remaining, work.earth, -share);
                project.moved += share;
            }
        } else if (structure && !done) setConstruction(world, structure, project.progress);
        if (!done) continue;
        state.projects = state.projects.filter((p) => p !== project);
        finish(world, project);
        changed(world);
    }
}

function finish(world: World, { work, structure }: Project): void {
    switch (work.kind) {
        case "structure":
            return setConstruction(world, structure!, null);
        case "field":
            // It is meadow until a tractor has ploughed it, as soon as one is free.
            startTilling(world, createField(world, work.points, { soil: "unbroken" }).id, "plough");
            return;
        case "area":
            createArea(world, work.surface, work.points, work.id);
            return;
        case "resurface":
            return setSurface(world, work.area, work.surface);
        case "road":
            addRoad(world, work.type, work.points, work.curve, work.bridge);
            return;
        case "barrier":
            return addBarrier(world, work.barrier);
        case "gate":
            addGate(world, work.barrier, work.gate);
            return;
        case "planting":
            for (const plant of work.plants) addPlant(world, plant);
            return;
        case "clear":
            return clearPlanned(world, work.plants.keys());
        case "earthworks":
            settleTerrain(world);
    }
}

/** A new seed or map size is other ground: what was planned to be done to the old one goes, and is paid back. */
function checkMap(world: World): void {
    const state = world.resource(Planning);
    const { editsFor } = world.resource(Terrain);
    if (state.map === editsFor) return;
    const first = state.map === null;
    state.map = editsFor;
    if (first) return;
    const lost = (kind: string) => kind === "stroke" || kind === "clear";
    removeItems(world, state.items.filter(({ spec }) => lost(spec.kind)));
    for (const { id, work } of [...state.projects]) if (work.kind === "earthworks" || work.kind === "clear") cancelProject(world, id);
}

const PLANNED = 0x5fb0ff;
const PROBLEM = 0xff6a5a;
const BUILDING = 0xf2a541;
const CLEARING = 0xe5533d;

/** Outline what is planned, and what is being built. */
function draw(world: World, map: Heightmap): void {
    const { active, items, projects } = world.resource(Planning);
    const height = postSize(world) * 0.6;
    const show = (work: Work, color: number) => {
        for (const { points, closed } of linesOf(work, (id) => barrierOf(world, id))) {
            for (let i = 0; i + 1 < points.length; i++) drapedLine(world, map, points[i]!, points[i + 1]!, color, 2);
            if (closed && points.length > 2) drapedLine(world, map, points.at(-1)!, points[0]!, color, 2);
            if (work.kind !== "road") for (const p of points) post(world, map, p, color, height, 2);
        }
        if (work.kind === "road" && work.bridge) drawDeck(world, map, work.points, work.type, color, 2);
        const stakes: Iterable<Point2> = work.kind === "clear" ? work.plants.values() : [];
        for (const p of stakes) post(world, map, p, CLEARING, height, 3);
    };
    for (const { work, structure } of projects) {
        show(work, BUILDING);
        if (structure) loop(world, map, structure.footprint(), BUILDING);
        if (work.kind === "planting") for (const { x, z } of work.plants) post(world, map, [x, z], BUILDING, height, 2);
    }
    if (!active) return;
    for (const { spec, problem, structure } of items) {
        if (spec.kind === "stroke" || spec.kind === "plant") continue;
        show(spec, problem ? PROBLEM : PLANNED);
        if (structure) loop(world, map, structure.footprint(), problem ? PROBLEM : PLANNED);
    }
}

function loop(world: World, map: Heightmap, points: readonly Point2[], color: number): void {
    for (const [i, p] of points.entries()) drapedLine(world, map, p, points[(i + 1) % points.length]!, color, 2);
}

export const PlanningPlugin: Plugin = {
    name: "Planning",
    dependencies: [ClockPlugin, TerrainPlugin, FieldsPlugin, TillagePlugin, AreasPlugin, RoadsPlugin, StructuresPlugin, BarriersPlugin, VegetationPlugin],
    systems: [
        {
            name: "Planning/Construct",
            update(world) {
                checkMap(world);
                const seconds = gameDelta(world);
                if (seconds > 0) advanceProjects(world, seconds);
            },
        },
        {
            name: "Planning/Show",
            update(world) {
                const state = world.resource(Planning);
                const { shape } = world.resource(Terrain);
                const map = shownMap(world);
                if (!map) return;
                // A road built or removed changes what planned ones join.
                if (world.resource(Intake).roads && state.roadsFor !== String(world.resource(Roads).graph.version)) syncIntake(world);
                if (state.active && state.shape !== shape) {
                    state.shape = shape;
                    for (const { structure } of state.items) structure?.sync(world);
                }
                checkItems(world);
                draw(world, map);
            },
        },
    ],
};
