import { Materials, MeshMaterial, StandardMaterial, type World } from "@dylanebert/shallot";
import { AlphaMode, type MaterialHandle } from "@dylanebert/shallot/standard/rendering";

/** sRGB 0–1 */
export type Color = [number, number, number];

/** One material per color and opacity, shared by every box-built vehicle and structure. */
export const BoxMaterials = {
    create: () => new Map<string, MaterialHandle>(),
};

/** The shared material for a box color; translucent (blended) below opacity 1. */
export function boxMaterial(world: World, color: Color, opacity = 1, roughness = 0.6): MaterialHandle {
    const cache = world.resource(BoxMaterials);
    const key = `${color.join(",")}/${opacity}/${roughness}`;
    let material = cache.get(key);
    if (!material) {
        material = world.resource(Materials).add(
            StandardMaterial({ baseColor: [...color, opacity], perceptualRoughness: roughness }),
            opacity < 1 ? { alphaMode: AlphaMode.Blend } : undefined,
        );
        cache.set(key, material);
    }
    return material;
}

/** Point an entity at another material. */
export function setMaterial(world: World, entity: number, material: MaterialHandle): void {
    const storage = world.storage(MeshMaterial);
    storage.type.set(entity, material.type);
    storage.material.set(entity, material.material);
    storage.alphaMode.set(entity, material.alphaMode);
    storage.alphaCutoff.set(entity, material.alphaCutoff);
    storage.cullMode.set(entity, material.cullMode);
}
