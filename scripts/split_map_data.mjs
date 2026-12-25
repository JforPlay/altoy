/**
 * Write maps/map_chapters.json (git-ignored): map_data_full.json without the fields the
 * map viewer never reads. Halves the download behind the first map click.
 * A field the pipeline adds later passes through until it is listed here.
 *
 * Usage: node scripts/split_map_data.mjs
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const MAPS = new URL('../public/data/maps/', import.meta.url);
export const UNREAD = new Set([
    'award_display', 'exp_commander_ratio', 'awards', 'profiles', 'enemy_refresh', 'pre_chapter', 'best_air_dominance',
    'star_require_1', 'star_require_2', 'star_require_3', 'num_1', 'num_2', 'num_3', 'expedition_map_id', 'theme', 'port_id',
]);

/** One fleet row as the viewer shows it: name, level, EXP. */
const fleet = ({ name, level, exp, exp_commander, type }) => ({ name, level, exp, exp_commander, type });

export function slimChapters(chapters) {
    const slim = JSON.parse(JSON.stringify(chapters, (key, value) => (UNREAD.has(key) ? undefined : value)));
    for (const chapter of Object.values(slim)) {
        for (const [kind, fleets] of Object.entries(chapter.expeditions || {})) chapter.expeditions[kind] = fleets.map(fleet);
    }
    return slim;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const json = JSON.stringify(slimChapters(JSON.parse(fs.readFileSync(new URL('map_data_full.json', MAPS), 'utf-8'))));
    fs.writeFileSync(new URL('map_chapters.json', MAPS), json);
    console.log(`Map data: map_chapters.json, ${(json.length / 1048576).toFixed(1)} MB`);
}
