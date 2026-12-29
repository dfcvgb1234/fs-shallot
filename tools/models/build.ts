import { longHeaderWagon, shortHeaderWagon } from "./header-wagon";
import { frontLoader, wheelLoader } from "./loaders";
import { boxTrailer, largeSemiTruck, longTipper, milkTrailer, shortTipper, smallSemiTruck } from "./semis";
import { glb, type Part, withPart } from "./shapes";
import { largeSpreader, mediumSpreader, smallSpreader } from "./spreaders";
import { largeSprayer, mediumSprayer, smallSprayer } from "./sprayers";

// Writes the models of the spreaders, the sprayers, the header wagons, the semi-trucks with their trailers, and the loaders: `bun tools/models/build.ts`.

const MODELS: [file: string, name: string, make: () => Part][] = [
    ["spreader-small", "Fertilizer spreader, 12 m", smallSpreader],
    ["spreader-medium", "Fertilizer spreader, 24 m", mediumSpreader],
    ["spreader-large", "Fertilizer spreader, 36 m", largeSpreader],
    ["sprayer-small", "Field sprayer, 12 m", smallSprayer],
    ["sprayer-medium", "Field sprayer, 24 m", mediumSprayer],
    ["sprayer-large", "Self-propelled sprayer, 36 m", largeSprayer],
    ["header-wagon-short", "Header wagon, 9 m", shortHeaderWagon],
    ["header-wagon-long", "Header wagon, 12 m", longHeaderWagon],
    ["semi-small", "Small semi-truck", smallSemiTruck],
    ["semi-large", "Large semi-truck", largeSemiTruck],
    ["semi-tipper-short", "Short grain semi-trailer", shortTipper],
    ["semi-tipper-long", "Long grain semi-trailer", longTipper],
    ["semi-milk", "Milk semi-trailer", milkTrailer],
    ["semi-box", "Box semi-trailer", boxTrailer],
    ["wheel-loader", "Wheel loader", wheelLoader],
];

const at = (file: string) => new URL(`../../public/models/${file}.glb`, import.meta.url);
async function write(file: string, data: Uint8Array): Promise<void> {
    await Bun.write(at(file), data);
    console.log(`${file}.glb  ${Math.round(data.length / 1024)} KB`);
}

for (const [file, name, make] of MODELS) await write(file, glb(name, make()));
// The tractor itself is a design from 3D Builds: only the loader on it is made here.
await write("tractor-medium-loader", withPart(await Bun.file(at("tractor-medium")).bytes(), "Row-crop tractor with loader", frontLoader()));
