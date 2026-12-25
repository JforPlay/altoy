import { rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { defineConfig } from 'astro/config';

const isCloudflare = !!process.env.CF_PAGES;

/**
 * Build inputs that only scripts/ reads, dropped from dist/. They sit in public/ because the WSL pipeline
 * deploys there. Add a file only if nothing in src/ or public/js/ fetches it and nothing outside the repo
 * fetches its Pages URL (the Google Sheets read hearing_catalog.csv and skin_label_worklist.csv from
 * raw.githubusercontent on main).
 */
const BUILD_ONLY_DATA = [
    'data/story-viewer/main_story_data.json',
    'data/story-viewer/event_story_data.json',
    'data/story-viewer/secretary_story_data.json',
    'data/maps/map_data_full.json',
    'data/sim/weapon_property.json',
    'data/sim/barrage_template.json',
    'data/sim/bullet_template.json',
    'data/skin/skin_voiceline_data.json',
    // NOT data/skin/skin_labels.json: skin-list-viewer fetches it (외형 특성 filters).
    'data/skin/skin_label_worklist.csv',
    'data/skin/skin_labels_attributes.csv',
    'data/equip/hearing_catalog.csv',
];

const pruneBuildOnlyData = () => ({
    name: 'altoy:prune-build-only-data',
    hooks: {
        'astro:build:done': async ({ dir, logger }) => {
            const root = fileURLToPath(dir);
            let freed = 0;
            for (const rel of BUILD_ONLY_DATA) {
                const path = join(root, rel);
                try {
                    freed += (await stat(path)).size;
                    await rm(path);
                } catch {
                    // Absent is fine: a build:no-minify run skips data:split, and
                    // the sheet CSVs only exist after their sync script has run.
                }
            }
            logger.info(`pruned ${(freed / 1e6).toFixed(1)} MB of build-input data from dist/`);
        },
    },
});

export default defineConfig({
    integrations: [pruneBuildOnlyData()],

    site: isCloudflare ? 'https://altoy.pages.dev' : 'https://jforplay.github.io',
    base: isCloudflare ? '/' : '/altoy',

    // Astro does not prefix a redirect destination with `base`, so it is spelled out here.
    redirects: {
        '/skin/skin-poll': `${isCloudflare ? '' : '/altoy'}/recap/`,
    },

    build: {
        assets: '_assets'
    },

    server: {
        port: 4321
    },

    output: 'static'
});
