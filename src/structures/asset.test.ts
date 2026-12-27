import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import type { Gltf } from "@dylanebert/shallot/gltf";
import { ModelAssets } from "../assets";
import { axisAngle, type Quat } from "../vehicles/rig";
import type { RigNode } from "../vehicles/vehicle";
import { Shed } from "./farm";
import { setConstruction } from "./index";
import type { StructurePart } from "./structure";

/** A shed with a model of its own: a house, and a fan on its roof that turns. */
class ModelShed extends Shed {
    override readonly asset = "models/shed-with-fan.glb";
    turn = 0;
    override parts(): StructurePart[] {
        return [0, 1, 2, 3].map((y): StructurePart => ({ offset: [0, y + 0.5, 0], size: [6, 1, 4], color: [0.5, 0.3, 0.2] }));
    }
    protected override nodeMotion({ name }: RigNode): Quat | null {
        return name === "Fan" ? axisAngle([0, 1, 0], this.turn) : null;
    }
}

const node = (name: string, parent: number, translation: [number, number, number]) => ({ name, parent, translation, rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
/** What the loader would give for its file. */
const model = {
    nodes: [node("House", -1, [0, 0, 0]), node("Fan", 0, [1, 5, 2])],
    primitives: [{ nodeIndex: 0 }, { nodeIndex: 1 }, { nodeIndex: 1 }],
} as unknown as Gltf;

async function inWorld(check: (world: World) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        check(app.world);
    } finally {
        app.dispose();
    }
}

const stand = (shed: ModelShed) => Object.assign(shed, { position: [10, 20], heading: Math.PI / 2 });

test("a finished building is drawn from its model, with its named nodes to be found and turned", () =>
    inWorld((world) => {
        world.resource(ModelAssets).models.set("models/shed-with-fan.glb", model);
        const shed = stand(new ModelShed()).spawn(world);
        expect(shed.entities).toHaveLength(3);
        const fan = shed.nodePose("Fan")!;
        // 1 to its left and 2 out of its front, which faces +x.
        expect(fan.translation).toEqual([12, shed.floor + 5, 19].map((v) => expect.closeTo(v, 6)) as never);
        expect(shed.nodePose("Door")).toBeNull();
        shed.turn = 1;
        shed.sync(world);
        expect(shed.nodePose("Fan")!.rotation).not.toEqual(fan.rotation);
        expect(shed.nodePose("House")!.translation).toEqual([10, shed.floor, 20]);
        shed.despawn(world);
        expect(shed.nodePose("Fan")).toBeNull();
    }));

test("it is drawn from its parts while it is placed or built, and when the file is missing", () =>
    inWorld((world) => {
        const parts = new ModelShed().parts().length;
        expect(stand(new ModelShed()).spawn(world).entities).toHaveLength(parts);
        world.resource(ModelAssets).models.set("models/shed-with-fan.glb", model);
        const ghost = stand(new ModelShed());
        ghost.ghost = { valid: true };
        expect(ghost.spawn(world).entities).toHaveLength(parts);
        ghost.setGhostValid(world, false);
        const site = stand(new ModelShed());
        site.construction = 0.3;
        expect(site.spawn(world).entities).toHaveLength(parts);
        setConstruction(world, site, 0.7);
        expect(site.entities).toHaveLength(parts);
        setConstruction(world, site, null);
        expect(site.entities).toHaveLength(3);
    }));
