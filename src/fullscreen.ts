/**
 * The game over the whole screen, or in its window. In the browser that is up to the browser, which wants a click for it: so
 * it is no choice that could be kept for the next visit. The desktop build's window takes messages for it instead.
 */

interface Shell {
    ipc?: { postMessage(message: string): void };
}
interface KeyLock {
    keyboard?: { lock?(keys: string[]): Promise<void>; unlock?(): void };
}

const shell = () => (typeof window === "undefined" ? undefined : (window as Shell).ipc);

export function canFillScreen(): boolean {
    return shell() !== undefined || (typeof document !== "undefined" && document.fullscreenEnabled === true);
}

export function fillsScreen(): boolean {
    // The desktop window doesn't tell, but then it is as large as the screen.
    if (shell()) return window.innerWidth >= screen.width && window.innerHeight >= screen.height;
    return typeof document !== "undefined" && document.fullscreenElement !== null;
}

export async function fillScreen(on: boolean): Promise<void> {
    if (on === fillsScreen()) return;
    const messages = shell();
    if (messages) {
        messages.postMessage(on ? "fullscreen:toggle" : "fullscreen:exit");
        return;
    }
    const { keyboard } = navigator as KeyLock;
    try {
        if (!on) {
            keyboard?.unlock?.();
            await document.exitFullscreen();
            return;
        }
        await document.documentElement.requestFullscreen({ navigationUI: "hide" });
        // Esc closes panels here. Where the browser lets go of it, only holding it down leaves full screen.
        await keyboard?.lock?.(["Escape"]);
    } catch {
        // Not allowed: it stays as it is, and the switch shows that.
    }
}
