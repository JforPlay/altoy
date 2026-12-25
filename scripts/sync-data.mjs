import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');

const MAPPINGS = [
    { src: 'src/data/kr_event_timeline.json',   dest: 'public/data/kr_event_timeline.json' },
    { src: 'src/data/shipgirl_birthday_data.json', dest: 'public/data/shipgirl/shipgirl_birthday_data.json' },
    // Root of public/data on purpose: public/data/sim/ and public/data/shipgirl/
    // are WSL-generated trees, and a hand-maintained file is safer outside them.
    { src: 'src/data/fleet_sim_presets.json',   dest: 'public/data/fleet_sim_presets.json' },
    // Root of public/data for the same reason: event-timeline/ holds the WSL-generated banners.
    { src: 'src/data/remaster_banner_notes.json', dest: 'public/data/remaster_banner_notes.json' },
    { src: 'src/data/recap/recap_2026.json',    dest: 'public/data/recap/recap_2026.json' },
];

let copied = 0;
for (const { src, dest } of MAPPINGS) {
    const srcPath = join(ROOT, src);
    const destPath = join(ROOT, dest);

    if (!existsSync(srcPath)) {
        console.error(`[sync-data] MISSING source: ${src}`);
        process.exit(1);
    }

    mkdirSync(dirname(destPath), { recursive: true });
    copyFileSync(srcPath, destPath);
    copied++;
    console.log(`[sync-data] ${src} → ${dest} (${statSync(destPath).size} bytes)`);
}

console.log(`[sync-data] ${copied}/${MAPPINGS.length} file(s) synced.`);
