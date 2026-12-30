import { fromBase64, type Save, type SavedGround, toBase64 } from "./save";
import { SAVE_FORMAT } from "./saved";

/**
 * A saved farm as a file: JSON text with a part of the game to a line, each with a sum to tell whether it is whole. It
 * can be read by eye and by any program, and up to where it is damaged also when it is cut off. What the ground is made
 * of comes last, packed. `bun tools/save.ts` shows what is in one.
 */

/** What a save is, to tell it from others. */
export interface About {
    /** `SAVE_FORMAT` when it was saved */
    format: number;
    /** the farm it is of, the same in all its saves, and what the player calls that */
    farm: string;
    farmName: string;
    /** what the player calls the save; "" for one the game made by itself */
    name: string;
    /** when it was saved, in milliseconds since 1970 */
    savedAt: number;
    /** the date in the game, as text and in seconds since the start, and the money */
    date: string;
    elapsed: number;
    money: number;
    /** how large the farm is */
    fields: number;
    machines: number;
    buildings: number;
    /** the map's seed and side in meters */
    seed: number;
    size: number;
    /** where the camera was */
    view: { x: number; z: number; yaw: number; distance: number } | null;
}

/** Why a file can't be opened, for the player. */
export class BadSave extends Error {}

type GroundPart = keyof SavedGround;
const GROUND: readonly GroundPart[] = ["base", "heights", "offsets", "pages", "cover"];

/** A short sum of a text: another for nearly any other text. */
export function sumOf(text: string): string {
    let [a, b] = [0xdeadbeef, 0x41c6ce57];
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 2654435761);
        b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return [b, a].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

const through = async (bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> =>
    new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** The first line has these too, so that a part that isn't there is known to be lost. */
type Header = About & { parts: string[] };

const line = (name: string, data: string) => `"${name}": {"sum": "${sumOf(data)}", "data": ${data}}`;

/** Make a file of a save. */
export async function toFile(about: About, { parts, ground }: Save): Promise<string> {
    const packed = await Promise.all(
        GROUND.map(async (name) => {
            const bytes = ground[name];
            return line(name, JSON.stringify(bytes && toBase64(await through(bytes, new CompressionStream("gzip")))));
        }),
    );
    return [
        "{",
        `${line("about", JSON.stringify({ ...about, parts: Object.keys(parts) } satisfies Header))},`,
        `"parts": {`,
        Object.entries(parts).map(([name, data]) => line(name, data)).join(",\n"),
        "},",
        `"ground": {`,
        packed.join(",\n"),
        "}",
        "}",
        "",
    ].join("\n");
}

/** What could be read of a file, whole or not. */
export interface Contents {
    about: About | null;
    /** the parts and the packed pieces of the ground that are whole, as JSON */
    parts: Partial<Record<string, string>>;
    ground: Partial<Record<string, string>>;
    /** the names of those that are there but not as they were written, with what there is of them, and of those that aren't there */
    damaged: Partial<Record<string, string>>;
    missing: string[];
}

/** Read what there is in a file, also in a damaged one. */
export function contentsOf(text: string): Contents {
    const contents: Contents = { about: null, parts: {}, ground: {}, damaged: {}, missing: [] };
    let expected: string[] = [];
    let into: "parts" | "ground" | null = null;
    for (const row of text.split(/\r?\n/)) {
        if (row.startsWith('"parts": {')) into = "parts";
        else if (row.startsWith('"ground": {')) into = "ground";
        const [, name, sum, rest] = /^"(\w+)": \{"sum": "(\w+)", "data": (.*)$/.exec(row) ?? [];
        if (!name) continue;
        const data = rest!.replace(/\},?$/, "");
        if (sumOf(data) !== sum) contents.damaged[name] = rest!;
        else if (name === "about") {
            const { parts, ...about } = JSON.parse(data) as Header;
            expected = parts;
            contents.about = about;
        } else if (into) contents[into][name] = data;
    }
    const { parts, ground, damaged } = contents;
    if (!contents.about) contents.missing = damaged.about ? [] : ["about"];
    else contents.missing = [...expected, ...GROUND].filter((name) => !(name in parts || name in ground || name in damaged));
    return contents;
}

/** What a save is, without looking at the rest. Null when that can't be told. */
export const aboutOf = (text: string): About | null => contentsOf(text.slice(0, 10_000)).about;

/** Why a save can't be opened by this version of the game, or null. */
export const formatProblem = ({ format }: Pick<About, "format">): string | null =>
    format === SAVE_FORMAT ? null : `It was saved with ${format < SAVE_FORMAT ? "an older" : "a newer"} version of the game, and can't be opened with this one`;

/** Read a file that is to be played. Throws a `BadSave` that says why it can't be. */
export async function fromFile(text: string): Promise<{ about: About; save: Save }> {
    const { about, parts, ground, damaged, missing } = contentsOf(text);
    if (!about) throw new BadSave(damaged.about ? "The file is damaged" : "This is not a saved farm");
    const problem = formatProblem(about);
    if (problem) throw new BadSave(problem);
    const wrong = [...Object.keys(damaged), ...missing];
    if (wrong.length) throw new BadSave(`The file is damaged: ${wrong.length > 3 ? `${wrong.length} parts of it are` : `${wrong.join(" and ")} ${wrong.length > 1 ? "are" : "is"}`} not whole`);
    const unpacked = Object.fromEntries(
        await Promise.all(
            GROUND.map(async (name) => {
                const packed = JSON.parse(ground[name]!) as string | null;
                return [name, packed === null ? null : await through(fromBase64(packed), new DecompressionStream("gzip"))] as const;
            }),
        ),
    ) as unknown as SavedGround;
    return { about, save: { format: about.format, parts: parts as Record<string, string>, ground: unpacked } };
}
