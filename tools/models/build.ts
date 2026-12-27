import { glb, type Part } from "./shapes";
import { largeSpreader, mediumSpreader, smallSpreader } from "./spreaders";
import { largeSprayer, mediumSprayer, smallSprayer } from "./sprayers";

// Writes the spreaders' and sprayers' models: `bun tools/models/build.ts`.

const MODELS: [file: string, name: string, make: () => Part][] = [
    ["spreader-small", "Fertilizer spreader, 12 m", smallSpreader],
    ["spreader-medium", "Fertilizer spreader, 24 m", mediumSpreader],
    ["spreader-large", "Fertilizer spreader, 36 m", largeSpreader],
    ["sprayer-small", "Field sprayer, 12 m", smallSprayer],
    ["sprayer-medium", "Field sprayer, 24 m", mediumSprayer],
    ["sprayer-large", "Self-propelled sprayer, 36 m", largeSprayer],
];

for (const [file, name, make] of MODELS) {
    const data = glb(name, make());
    await Bun.write(new URL(`../../public/models/${file}.glb`, import.meta.url), data);
    console.log(`${file}.glb  ${Math.round(data.length / 1024)} KB`);
}
