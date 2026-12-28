import type { World } from "@dylanebert/shallot";
import { type Gltf, loadGltfScene } from "@dylanebert/shallot/gltf";

/**
 * Loaded glTF models of machines and buildings by asset path, and where asset paths are resolved from: the page's
 * base URL in the browser, `public/` when run outside one (tests).
 */
export const ModelAssets = {
    create: () => ({
        base:
            typeof document !== "undefined"
                ? document.baseURI
                : new URL(PUBLIC_DIR, import.meta.url).href,
        models: new Map<string, Gltf>(),
    }),
};
const PUBLIC_DIR = "../public/";

/**
 * Load the models at some paths; null stands for something without one. A model that fails to load is reported and
 * drawn as boxes, so a missing file never stops the game.
 */
export async function loadModels(world: World, paths: Iterable<string | null>, what: string): Promise<void> {
    const { base, models } = world.resource(ModelAssets);
    await Promise.all(
        [...new Set(paths)].map(async (path) => {
            if (path === null || models.has(path)) return;
            try {
                models.set(path, await loadGltfScene(world, new URL(path, base)));
            } catch (error) {
                console.warn(`${what} model ${path} failed to load; drawing boxes`, error);
            }
        }),
    );
}
