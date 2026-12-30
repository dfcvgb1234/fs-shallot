import type { About } from "./sim/save-file";

/** The farms that are kept in the browser. What is said of each is apart from the farm itself, which is large, so that the list is there at once. */

export interface Saved {
    id: string;
    about: About;
    /** whether the game made it by itself, and may take it away for a newer one */
    auto: boolean;
    /** bytes, about */
    size: number;
}

/** How many the game keeps of those it made by itself, for each farm. */
export const KEEP = 3;
/** Milliseconds: of two that are closer together than this one is as good as the other. */
const CLOSE = 4 * 60_000;

/** Those the game takes away now that there is a newer one: the oldest, but first one that was made just before another, or with no time passing in the game between them. The last always stays. */
export function tooMany(saves: readonly Saved[], farm: string): Saved[] {
    const own = saves.filter((s) => s.auto && s.about.farm === farm).sort((a, b) => b.about.savedAt - a.about.savedAt);
    const gone: Saved[] = [];
    while (own.length > KEEP) {
        const close = own.findIndex((s, i) => i > 0 && (own[i - 1]!.about.savedAt - s.about.savedAt < CLOSE || own[i - 1]!.about.elapsed === s.about.elapsed));
        gone.push(...own.splice(close < 0 ? own.length - 1 : close, 1));
    }
    return gone;
}

const LIST = "list";
const FILES = "files";

const done = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("the browser's storage failed"));
    });

let opened: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
    if (typeof indexedDB === "undefined") return Promise.reject(new Error("this browser has nowhere to keep it"));
    opened ??= (async () => {
        const request = indexedDB.open("farm-saves", 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore(LIST, { keyPath: "id" });
            request.result.createObjectStore(FILES);
        };
        const db = await done(request);
        // Another tab may take it down or need another version of it; the next one that asks opens it again.
        db.onversionchange = () => db.close();
        db.onclose = () => (opened = null);
        return db;
    })();
    // Not for good: storage can be allowed later.
    opened.catch(() => (opened = null));
    return opened;
}

/** Do something with what is kept, all of it or, when anything fails, nothing. */
async function change(act: (list: IDBObjectStore, files: IDBObjectStore) => void): Promise<void> {
    const transaction = (await database()).transaction([LIST, FILES], "readwrite", { durability: "strict" });
    const finished = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error("the browser's storage failed"));
    });
    act(transaction.objectStore(LIST), transaction.objectStore(FILES));
    return finished;
}

/** All that is kept, the last one first. */
export async function listSaves(): Promise<Saved[]> {
    const saves = await done<Saved[]>((await database()).transaction(LIST).objectStore(LIST).getAll());
    return saves.sort((a, b) => b.about.savedAt - a.about.savedAt);
}

/** Keep a farm, and take away what is too many of those the game made. It is only there once this resolves. */
export async function keepSave(about: About, auto: boolean, file: string): Promise<Saved> {
    const saved: Saved = { id: `${about.savedAt.toString(36)}-${Math.random().toString(36).slice(2, 10)}`, about, auto, size: file.length };
    const gone = auto ? tooMany([...(await listSaves()), saved], about.farm) : [];
    await change((list, files) => {
        list.put(saved);
        files.put(file, saved.id);
        for (const { id } of gone) {
            list.delete(id);
            files.delete(id);
        }
    });
    // Or the browser may clear it when the disk gets full.
    void navigator.storage?.persist?.();
    return saved;
}

/** The file of a farm that is kept. */
export async function readFile(id: string): Promise<string> {
    const file = await done<string | undefined>((await database()).transaction(FILES).objectStore(FILES).get(id));
    if (file === undefined) throw new Error("it is no longer there");
    return file;
}

export const removeSave = (id: string): Promise<void> =>
    change((list, files) => {
        list.delete(id);
        files.delete(id);
    });

/** What went wrong with the storage, for the player. */
export function storageProblem(error: unknown): string {
    if (error instanceof DOMException && error.name === "QuotaExceededError") return "There is no room left for it on this computer. Delete some saves, or free up space";
    return `The browser can't keep it: ${error instanceof Error ? error.message : String(error)}`;
}
