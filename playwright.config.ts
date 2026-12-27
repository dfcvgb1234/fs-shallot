import { BROWSER_CEILING, BROWSER_CONFIG, WEB_SERVER_CONFIG } from "@dylanebert/shallot/testing";
import { existsSync } from "node:fs";
import { chromium, type PlaywrightTestConfig } from "playwright/test";

// Claude's cloud machines come with a Chromium that is often not the build this Playwright asks for, and can't download another.
const PREINSTALLED = "/opt/pw-browsers/chromium";
const executablePath = !existsSync(chromium.executablePath()) && existsSync(PREINSTALLED) ? PREINSTALLED : undefined;

export const config = {
    testDir: ".",
    ...BROWSER_CONFIG,
    // Locally too: these allow for a machine without a GPU.
    timeout: BROWSER_CEILING.test,
    expect: { timeout: BROWSER_CEILING.expect },
    use: {
        ...BROWSER_CONFIG.use,
        launchOptions: { ...BROWSER_CONFIG.use.launchOptions, ...(executablePath && { executablePath }) },
        baseURL: "http://127.0.0.1:4175",
    },
    webServer: {
        command: "bunx vite build && bunx vite preview --host 127.0.0.1 --port 4175 --strictPort",
        url: "http://127.0.0.1:4175",
        ...WEB_SERVER_CONFIG,
    },
} satisfies PlaywrightTestConfig;

export default config;
