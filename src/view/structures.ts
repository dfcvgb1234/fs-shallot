import { MeshInstance, MeshMaterial, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { loadModels, ModelAssets } from "../assets";
import { boxMaterial, type Color, setMaterial } from "../boxes";
import { Intake } from "../planning/intake";
import { Placing } from "../structures/placing";
import { type PartShape, STRUCTURE_TYPES, type Structure, type StructurePart, Structures } from "../structures";
import { compose, IDENTITY, multiply, type Pose } from "../vehicles/rig";
import { buildRig, type Rig } from "../vehicles/vehicle";
import { partMesh } from "./shapes";
import { ConnectPlugin } from "../protocol/local";

/** Ghost colors while placing. */
const GHOST_OK: Color = [0.35, 0.85, 0.4];
/** Part of the plan, waiting for it to be confirmed. */
const GHOST_PLANNED: Color = [0.3, 0.6, 0.95];
const GHOST_BAD: Color = [0.9, 0.25, 0.2];
const GHOST_OPACITY = 0.45;

/** What a structure is drawn with. The structure itself knows nothing of it. */
interface StructureView {
    entities: number[];
    /** its look when it was made: another one can have other parts */
    look: number;
    /** the glTF model it is drawn from, or null for its parts */
    model: string | null;
    rig: Rig | null;
    nodePoses: Pose[];
    /** the ghost's color, or null */
    color: Color | null;
    /** what it was when it was last posed: see `stateOf` */
    drawn: readonly (number | null)[];
}

/** What each structure on the map, in the plan or under the cursor is drawn with. */
export const StructureViews = { create: () => new Map<Structure, StructureView>() };

/** All that decides how a structure is posed. */
const stateOf = (s: Structure) => [s.position[0], s.position[1], s.heading, s.floor, s.construction, s.look] as const;

const colorOf = ({ ghost }: Structure): Color | null => (!ghost ? null : !ghost.valid ? GHOST_BAD : ghost.planned ? GHOST_PLANNED : GHOST_OK);

/** A finished building is drawn from its model, if it has one that loaded. */
const modelOf = (world: World, { asset, ghost, construction }: Structure): string | null =>
    asset && !ghost && construction === null && world.resource(ModelAssets).models.has(asset) ? asset : null;

const materialOf = (world: World, part: StructurePart, color: Color | null) =>
    color ? boxMaterial(world, color, GHOST_OPACITY) : boxMaterial(world, part.color, part.opacity);

function makeView(world: World, structure: Structure): StructureView {
    const model = modelOf(world, structure);
    const gltf = model === null ? undefined : world.resource(ModelAssets).models.get(model);
    const view: StructureView = { entities: [], look: structure.look, model, rig: gltf ? buildRig(gltf) : null, nodePoses: [], color: colorOf(structure), drawn: [] };
    const add = (mesh: { mesh?: number }, material: Parameters<typeof setMaterial>[2]) => {
        const entity = world.create();
        world.add(entity, Transform);
        world.add(entity, MeshInstance, mesh as ReturnType<typeof partMesh>);
        world.add(entity, MeshMaterial, material);
        view.entities.push(entity);
    };
    if (gltf) for (const { mesh, material } of gltf.primitives) add({ mesh }, material);
    else for (const part of structure.parts()) add(partMesh(world, part.shape), materialOf(world, part, view.color));
    return view;
}

function destroyView(world: World, view: StructureView): void {
    for (const entity of view.entities) world.destroy(entity);
}

/** Write every part's pose. */
function pose(world: World, structure: Structure, view: StructureView): void {
    const root = structure.pose();
    const transform = world.storage(Transform);
    view.drawn = stateOf(structure);
    if (view.rig) {
        const poses: Pose[] = [];
        for (const node of view.rig.nodes) {
            const motion = structure.nodeMotion(node);
            poses.push(compose(node.parent < 0 ? root : poses[node.parent]!, { ...node, rotation: motion ? multiply(node.rotation, motion) : node.rotation }));
        }
        view.nodePoses = poses;
        for (const [i, entity] of view.entities.entries()) {
            const node = view.rig.primitiveNodes[i]!;
            const { translation, rotation, scale } = poses[node]!;
            const [x, y, z] = structure.nodeScale(view.rig.nodes[node]!) ?? [1, 1, 1];
            transform.translation.set(entity, ...translation);
            transform.rotation.set(entity, ...rotation);
            transform.scale.set(entity, scale * x, scale * y, scale * z);
        }
        return;
    }
    const parts = structure.parts();
    const standing = structure.standing(parts);
    for (const [i, entity] of view.entities.entries()) {
        const part = parts[i]!;
        const { translation, rotation } = compose(root, { translation: part.offset, rotation: part.rotation ?? IDENTITY, scale: 1 });
        transform.translation.set(entity, translation[0], standing.has(i) ? translation[1] : -1e4, translation[2]);
        transform.rotation.set(entity, ...rotation);
        transform.scale.set(entity, ...part.size);
    }
}

/** What a structure is drawn with, as it is now: made, recolored or posed again where it changed. */
export function structureView(world: World, structure: Structure): StructureView {
    const views = world.resource(StructureViews);
    let view = views.get(structure);
    if (view && view.model !== modelOf(world, structure)) {
        // From the parts it was built of to its model.
        destroyView(world, view);
        view = undefined;
    } else if (view && !view.rig && view.look !== structure.look) {
        view.look = structure.look;
        if (structure.parts().length !== view.entities.length) {
            destroyView(world, view);
            view = undefined;
        }
    }
    if (!view) views.set(structure, (view = makeView(world, structure)));
    const color = colorOf(structure);
    if (view.color !== color) {
        view.color = color;
        const parts = structure.parts();
        for (const [i, entity] of view.entities.entries()) setMaterial(world, entity, materialOf(world, parts[i]!, color));
    }
    const { drawn } = view;
    if (drawn.length === 0 || stateOf(structure).some((value, i) => value !== drawn[i])) pose(world, structure, view);
    return view;
}

/** Where a node of a structure's model is in the world, or null (no such node, or drawn from its parts). */
export function structureNode(world: World, structure: Structure, name: string): Pose | null {
    const { rig, nodePoses } = structureView(world, structure);
    const i = rig?.nodes.findIndex((node) => node.name === name) ?? -1;
    return nodePoses[i] ?? null;
}

/** Draw every structure there is, those in the plan and the one being placed, and nothing else. */
export function drawStructures(world: World): void {
    const { list } = world.resource(Structures);
    const { ghost } = world.resource(Placing);
    const shown = new Set([...list, ...world.resource(Intake).structures]);
    if (ghost) shown.add(ghost);
    const views = world.resource(StructureViews);
    for (const [structure, view] of views) {
        if (shown.has(structure)) continue;
        destroyView(world, view);
        views.delete(structure);
    }
    for (const structure of shown) structureView(world, structure);
}

export const StructureViewPlugin: Plugin = {
    name: "StructureView",
    dependencies: [ConnectPlugin],
    initialize(world) {
        // Register the materials and meshes now, so their pipelines compile at warm-up rather than when the
        // first building or ghost appears.
        const shapes = new Set<PartShape>(["box"]);
        for (const Type of STRUCTURE_TYPES)
            for (const part of new Type().parts()) {
                boxMaterial(world, part.color, part.opacity);
                shapes.add(part.shape ?? "box");
            }
        for (const color of [GHOST_OK, GHOST_PLANNED, GHOST_BAD]) {
            const material = boxMaterial(world, color, GHOST_OPACITY);
            for (const shape of shapes) {
                const warm = world.create();
                world.add(warm, Transform, { translation: [0, -1000, 0], scale: [0.01, 0.01, 0.01] });
                world.add(warm, MeshInstance, partMesh(world, shape));
                world.add(warm, MeshMaterial, material);
            }
        }
        return loadModels(world, STRUCTURE_TYPES.map((Type) => new Type().asset), "building");
    },
    systems: [{ name: "Structures/Show", update: drawStructures }],
};
