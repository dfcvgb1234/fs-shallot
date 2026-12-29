import type { World } from "@dylanebert/shallot";
import type { PanelData, PanelName, PanelSubject } from "../sim/panels";
import type { Transport } from ".";
import type { Copy } from "./copy";
import type { HostStart } from "./host";
import { type Ask, forgotten, type FromRules, keyOf, type Shown, STANDING, type ToRules } from "./messages";

const ALWAYS: ReadonlySet<string> = new Set(STANDING.map((panel) => keyOf([panel])));

type Stepped = FromRules & { type: "stepped" };

/** Whether an answer is passed on at once, or when the page's copy has what was changed. */
type When = "once" | "copied";

/** The way to rules on a thread of their own. What was looked at comes again with the next step, so what `look` tells is a frame or so old. */
export class Remote implements Transport {
    private readonly worker: Worker;
    private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; at: When }>();
    private nextId = 1;
    /** what panels showed last, by the text of the ask, and when they were last looked at */
    private readonly shown = new Map<string, { data: unknown; at: number; step: number }>();
    private readonly asks = new Map<string, Ask>();
    private steps = 0;
    /** seconds that passed on the page and not yet in the rules */
    private seconds = 0;
    private busy = false;
    /** how many looks at something new haven't been answered */
    private looks = 0;
    answers = 0;
    private arrived: { step: Stepped; /** orders that were answered before it, so that it has what they changed */ answered: (() => void)[] } | null;
    private answered: (() => void)[] = [];

    private constructor(worker: Worker, first: Stepped) {
        this.worker = worker;
        this.arrived = { step: first, answered: [] };
        this.take(first.shown);
        worker.onmessage = ({ data }: MessageEvent<FromRules>) => this.hear(data);
        worker.onerror = (event) => console.error("the thread with the rules of the game failed:", event.message);
    }

    /** Start the rules on another thread. Rejects where that can't be. */
    static start(start: HostStart): Promise<Remote> {
        return new Promise((resolve, reject) => {
            const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
            worker.onmessage = ({ data }: MessageEvent<FromRules>) => {
                if (data.type === "stepped") return resolve(new Remote(worker, data));
                worker.terminate();
                reject(new Error(data.type === "failed" ? data.reason : "no first step"));
            };
            worker.onerror = (event) => {
                worker.terminate();
                reject(new Error(event.message));
            };
            worker.postMessage({ type: "start", start } satisfies ToRules);
        });
    }

    send(command: Parameters<Transport["send"]>[0]): Promise<string | null> {
        return this.request<string | null>((id) => ({ type: "command", id, command }), "copied");
    }

    ask<P extends PanelName>(panel: P, ...subject: PanelSubject<P>): Promise<PanelData<P> | null> {
        return this.request<PanelData<P> | null>((id) => ({ type: "ask", id, ask: [panel, ...subject] }), "once");
    }

    look<P extends PanelName>(panel: P, ...subject: PanelSubject<P>): PanelData<P> | null | undefined {
        const ask: Ask = [panel, ...subject];
        const key = keyOf(ask);
        this.asks.set(key, ask);
        const [now, step] = [performance.now(), this.steps];
        const known = this.shown.get(key);
        // What it showed before it was closed is nothing to go by. The standing ones are always new.
        if (!known || (!ALWAYS.has(key) && forgotten(now - known.at, step - known.step))) {
            this.shown.set(key, { data: undefined, at: now, step });
            // At once, and not with the next step: a panel that opens is waited for.
            this.looks++;
            this.post({ type: "look", ask });
            return undefined;
        }
        Object.assign(known, { at: now, step });
        return known.data as PanelData<P> | null;
    }

    /** Whether something was ordered, or looked at for the first time, that the page has no answer to yet. */
    get unanswered(): boolean {
        return this.looks > 0 || this.waiting.size > 0 || this.answered.length > 0 || (this.arrived?.answered.length ?? 0) > 0;
    }

    /** Let time pass in the rules. While they are still at the last step it adds up. */
    step(seconds: number, timed: boolean): void {
        this.seconds += seconds;
        // Changes build on each other: the last are taken in before there are more.
        if (this.busy || this.arrived) return;
        this.busy = true;
        this.steps++;
        this.post({ type: "step", seconds: this.seconds, asks: [...this.asks.values()], timed });
        this.seconds = 0;
        this.asks.clear();
        const now = performance.now();
        for (const [key, { at, step }] of this.shown) if (!ALWAYS.has(key) && forgotten(now - at, this.steps - step)) this.shown.delete(key);
    }

    /** Bring the page's copy up to date with the last step that was done, if there is one. */
    update(world: World, copy: Copy): void {
        const { arrived } = this;
        if (!arrived) return;
        this.arrived = null;
        copy.apply(arrived.step.changes);
        for (const answer of arrived.answered) answer();
        this.answers += arrived.answered.length;
        const record = world.recordSink;
        if (!record || !arrived.step.timings) return;
        const measurement = new Float64Array([performance.now() / 1000, 0]);
        for (const [name, ms] of arrived.step.timings) {
            measurement[1] = ms;
            record(name ? `Thread/Rules/${name}` : "Thread/Rules", measurement);
        }
    }

    dispose(): void {
        this.worker.terminate();
        this.waiting.clear();
    }

    private post(message: ToRules): void {
        this.worker.postMessage(message);
    }

    private request<T>(make: (id: number) => ToRules, at: When): Promise<T> {
        const id = this.nextId++;
        return new Promise<T>((resolve, reject) => {
            this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject, at });
            this.post(make(id));
        });
    }

    private take(shown: Shown[]): void {
        const now = performance.now();
        for (const [key, data] of shown) {
            const known = this.shown.get(key);
            if (known) known.data = data;
            else this.shown.set(key, { data, at: now, step: this.steps });
        }
    }

    private hear(message: FromRules): void {
        if (message.type === "stepped") {
            this.busy = false;
            this.arrived = { step: message, answered: this.answered };
            this.answered = [];
            return this.take(message.shown);
        }
        if (message.type === "shown") {
            this.looks--;
            this.answers++;
            return this.take(message.shown);
        }
        const asked = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.type === "failed") return asked?.reject(new Error(message.reason));
        this.take(message.shown);
        if (!asked) return;
        if (asked.at === "once") {
            this.answers++;
            asked.resolve(message.value);
        } else this.answered.push(() => asked.resolve(message.value));
    }
}
