import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.SMOKE_PORT) || 4321;
const BASE_URL = `http://localhost:${PORT}/altoy/`;

export default defineConfig({
    testDir: 'tests/smoke',
    globalSetup: './tests/smoke/assert-built-server.mjs',
    fullyParallel: true,
    // The default (half the cores) opens 16 browsers on the dev machine and is no faster than 8.
    workers: process.env.CI ? undefined : 8,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? 'github' : 'list',
    // The 5 s default is shorter than a cold boot on a loaded machine.
    expect: { timeout: 15_000 },
    use: {
        baseURL: BASE_URL,
        channel: 'chromium',
        // The SW would serve cached responses across tests and mask 404s.
        serviceWorkers: 'block',
        // Tracing snapshots the whole DOM on every action, which about doubles the
        // time of a big page. Debug one local failure with `--trace on`.
        trace: 'on-first-retry',
        // Headless Chromium has no GPU: pixi.js pages (skin-sd-viewer) need software WebGL to boot.
        launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    },
    webServer: {
        command: `npm run preview -- --port ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
    },
});
