// Playwright config for the smoke layer (tests/smoke/) — see that spec for scope.
// Serves the BUILT site via `astro preview`, so `npm run build` (or
// build:no-minify) must have produced dist/ first. CI runs it in deploy.yml
// between build and artifact upload.
import { defineConfig } from '@playwright/test';

// 4321 is `astro preview`'s own default and the port CI uses. $SMOKE_PORT moves
// the whole run elsewhere — 4399 for an agent — so a suite can be trusted while
// the user's own `astro dev` keeps :4321. Without it the only way to run the
// suite is to stop their server, and reuseExistingServer below would otherwise
// silently adopt it (which is what assert-built-server.mjs exists to catch).
const PORT = Number(process.env.SMOKE_PORT) || 4321;
const BASE_URL = `http://localhost:${PORT}/altoy/`;

export default defineConfig({
    testDir: 'tests/smoke',
    // Fails the run if a dev server has been adopted via reuseExistingServer
    // below, instead of letting the whole suite silently test the dev pipeline.
    globalSetup: './tests/smoke/assert-built-server.mjs',
    fullyParallel: true,
    // The default (half the cores) opened 16 browsers and 328 processes on the dev
    // machine and was no faster than 8. CI keeps Playwright's own default.
    workers: process.env.CI ? undefined : 8,
    forbidOnly: !!process.env.CI,
    // One retry absorbs transient flake (slow first paint, OS hiccup);
    // a page that genuinely fails to boot still blocks the deploy.
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? 'github' : 'list',
    // The 5 s default is shorter than a cold boot on a loaded machine.
    expect: { timeout: 15_000 },
    use: {
        baseURL: BASE_URL,
        // Full Chromium in new-headless mode — the default headless shell has
        // no GL at all, and pixi.js pages (skin-sd-viewer) need WebGL to boot.
        channel: 'chromium',
        // The SW (sw.js) would stale-while-revalidate-cache responses across
        // tests and mask 404s — smoke must always hit the real dist/ files.
        serviceWorkers: 'block',
        // Tracing snapshots the whole DOM on every action, which about doubles the
        // time of a big page. Debug one local failure with `--trace on`.
        trace: 'on-first-retry',
        // Headless Chromium has no GPU; allow software (SwiftShader) WebGL so
        // pixi.js pages (skin-sd-viewer) boot like they do in real browsers.
        launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    },
    webServer: {
        command: `npm run preview -- --port ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
    },
});
