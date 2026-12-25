/**
 * audio_for_toy stores a bundle as `<category>/<cue>/<original filename>.opus`, so a cue alone gives no URL:
 * bgm_map.json (WSL build_story_bgm_map.py) maps cue → path.
 * Lookups are lowercased: game data casing is unreliable (`Battle-1`, `airRaidAlarm`), bundle names are
 * lowercase.
 */
import { fetchJSONWithCache } from '../utils.js';

const AUDIO_FOR_TOY_BASE = 'https://raw.githubusercontent.com/JforPlay/audio_for_toy/main/';

let cueMapPromise = null;

function loadCueMap() {
    if (!cueMapPromise) {
        cueMapPromise = fetchJSONWithCache('data/story-viewer/bgm_map.json')
            .catch(e => {
                console.warn('bgm_map.json unavailable — story audio disabled.', e);
                return {};
            });
    }
    return cueMapPromise;
}

export function cueToUrl(map, cue) {
    if (!cue || typeof cue !== 'string') return null;
    const key = cue.trim().toLowerCase();
    if (!key || key.startsWith('event:/')) return null;
    const path = map ? map[key] : null;
    if (!path) return null;
    // Per-segment encoding: extracted filenames keep the original (often CJK)
    // bundle-internal names, and may contain characters encodeURI leaves raw.
    return AUDIO_FOR_TOY_BASE + path.split('/').map(encodeURIComponent).join('/');
}

export async function resolveAudioCueUrl(cue) {
    return cueToUrl(await loadCueMap(), cue);
}
