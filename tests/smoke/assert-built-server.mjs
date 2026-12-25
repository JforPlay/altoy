/**
 * The tell is Vite's HMR client: dev injects it into every page, preview never does. Runs after `webServer`
 * has come up, so it probes whatever actually answered on the port, a reused server included.
 */

const DEV_MARKERS = ['/@vite/client', 'astro-dev-toolbar'];

export default async function assertBuiltServer(config) {
    const baseURL = config.projects?.[0]?.use?.baseURL;
    if (!baseURL) return;

    let html;
    try {
        html = await (await fetch(baseURL)).text();
    } catch (err) {
        // Unreachable server: Playwright's own webServer timeout gives a better message than we can here.
        console.warn(`[smoke] could not probe ${baseURL} (${err.message}); skipping dev-server check`);
        return;
    }

    const marker = DEV_MARKERS.find((m) => html.includes(m));
    if (!marker) return;

    const port = new URL(baseURL).port || '(default)';
    throw new Error(
        `The smoke suite is pointed at an 'astro dev' server, not the built site.\n`
        + `  ${baseURL} served ${marker}, which only a dev server emits.\n\n`
        + `playwright.config.mjs uses reuseExistingServer outside CI, so a dev server\n`
        + `already listening on :${port} is adopted instead of 'npm run preview' over dist/.\n`
        + `Every spec would then test the dev pipeline and pass regardless of the build.\n\n`
        + `Stop the dev server on :${port} and re-run (agents: use :4399 for your own servers).`
    );
}
