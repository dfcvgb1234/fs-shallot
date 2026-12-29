import { createApp } from "@dylanebert/shallot";
import { expect, test } from "bun:test";
import { setTool } from "./build";
import { Dock, DockPlugin, togglePanel } from "./dock";
import { connect, type Transport } from "./protocol";
import { inProcess } from "./sim/serve";

test("a panel opened right after the plan was left stays open, however late the rules answer", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    const { world } = app;
    const rules = inProcess(world);
    const late: (() => void)[] = [];
    // What the page knows is as old as the last answer.
    let known = rules.look("dock");
    const slow = {
        ...rules,
        look: (...asked: Parameters<Transport["look"]>) => (asked[0] === "dock" ? known : rules.look(...asked)),
        send: (command: Parameters<Transport["send"]>[0]) =>
            new Promise((done) => {
                late.push(() => {
                    const answer = rules.send(command);
                    known = rules.look("dock");
                    done(answer);
                });
            }),
    } as Transport;
    connect(world, slow);
    const dock = world.resource(Dock);
    const frame = () => DockPlugin.systems!.forEach((system) => system.update!(world));
    const panels: unknown[] = [];
    frame();
    setTool(world, "field");
    frame();
    panels.push(dock.panel);
    setTool(world, null);
    togglePanel(world, "land");
    frame();
    panels.push(dock.panel);
    while (late.length) {
        late.shift()!();
        await Promise.resolve();
        frame();
        await Bun.sleep(0);
        frame();
        panels.push(dock.panel);
    }
    app.dispose();
    expect(panels[0]).toBe("build");
    expect(new Set(panels.slice(1))).toEqual(new Set(["land"]));
});
