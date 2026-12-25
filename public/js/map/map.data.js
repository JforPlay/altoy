import { fetchJSON, fetchJSONWithCache, RARITY_ORDER } from '../utils.js';

let state;

/** Reverse mapping: world_chapter_template ID → { randomId, name, hazard_level } */
let explorationMap = null;

let worldTargetData = null;

export function setup(stateRef) {
    state = stateRef;
}

export async function loadLiteData() {
    const raw = await fetchJSON('data/maps/map_data_lite.json');
    if (!raw) return;

    const randomData = await fetchJSON('data/maps/world_chapter_random.json');
    if (randomData) {
        explorationMap = {};
        for (const [id, entry] of Object.entries(randomData)) {
            if (!entry || !entry.name) continue;
            for (const tmpl of entry.template_id || []) {
                explorationMap[tmpl[0]] = {
                    randomId: parseInt(id),
                    name: entry.name,
                    hazard_level: entry.hazard_level,
                };
            }
        }
    }

    if (raw.world && explorationMap) {
        raw.world = raw.world
            .filter(w => explorationMap[w.id])
            .map(w => ({
                ...w,
                name: explorationMap[w.id].name,
                hazard_level: explorationMap[w.id].hazard_level,
                randomId: explorationMap[w.id].randomId,
            }));
    }

    state.liteData = raw;
}

/** World keys use a "w_" prefix (e.g. "w_1001"); other categories use string IDs. */
export async function loadFullData() {
    try {
        state.fullData = await fetchJSONWithCache(
            'data/maps/map_chapters.json',
            { maxAge: 86400000 }
        );

        if (state.fullData && explorationMap) {
            for (const [key, chapter] of Object.entries(state.fullData)) {
                if (!key.startsWith('w_')) continue;
                const id = parseInt(key.slice(2));
                if (explorationMap[id]) {
                    chapter.name = explorationMap[id].name;
                    chapter.randomId = explorationMap[id].randomId;
                    chapter.hazard_level = explorationMap[id].hazard_level;
                }
            }
        }

        return state.fullData;
    } catch (error) {
        console.warn('Failed to load full map data:', error);
    }
    return null;
}

let gidToId = null;

/** War archive drops list gids (group IDs), not ship IDs, hence gidToId. */
export async function loadShipInfo() {
    if (state.shipInfo) return state.shipInfo;
    try {
        const data = await fetchJSON('data/ship_info_lite.json');
        if (!Array.isArray(data) || !data.length) {
            throw new Error('ship_info_lite.json is empty or not an array');
        }
        // Publish only once the whole file is parsed: a partially-built state.shipInfo satisfies the cache
        // guard above, so later attempts would never retry.
        const info = {};
        const gids = {};
        for (const ship of data) {
            info[ship.id] = {
                gid: ship.gid,
                name: ship.name,
                rarity: ship.rarity,
                shipyard: ship.shipyard || '',
                maps: ship.maps || [],
            };
            if (ship.gid) gids[ship.gid] = ship.id;
        }
        // The KR 236/155 map drop swap is already applied in ship_info_process.py.
        state.shipInfo = info;
        gidToId = gids;
        return state.shipInfo;
    } catch (error) {
        console.warn('Failed to load ship info:', error);
    }
    return null;
}

export function getShipInfo(shipId) {
    return state.shipInfo?.[shipId] || null;
}

export function getShipInfoByGid(gid) {
    if (!gidToId || !state.shipInfo) return null;
    const id = gidToId[gid];
    return id != null ? state.shipInfo[id] : null;
}

export function getShipDropsForChapter(chapterId) {
    if (!state.shipInfo) return [];
    const cid = parseInt(chapterId);
    if (cid < 100 || cid > 1999) return [];
    const chapterNum = Math.floor(cid / 100);
    const stageNum = cid % 100;
    const areaIdx = chapterNum - 1;

    const result = [];
    for (const [id, ship] of Object.entries(state.shipInfo)) {
        if (!ship.maps || areaIdx >= ship.maps.length) continue;
        const area = ship.maps[areaIdx];
        if (!area) continue;
        for (const drop of area) {
            if (drop.map === stageNum) {
                result.push({
                    id: parseInt(id),
                    gid: ship.gid,
                    name: ship.name,
                    rarity: ship.rarity,
                    shipyard: ship.shipyard,
                    bossOnly: drop.type === 1,
                });
                break;
            }
        }
    }
    result.sort((a, b) => {
        const ra = RARITY_ORDER[a.rarity] ?? 5;
        const rb = RARITY_ORDER[b.rarity] ?? 5;
        if (ra !== rb) return ra - rb;
        return (b.bossOnly ? 1 : 0) - (a.bossOnly ? 1 : 0);
    });
    return result;
}

export function getChapter(mapId) {
    if (!state.fullData) return null;
    return state.fullData[String(mapId)] || null;
}

/**
 * `world_target_data.json` is a frozen hand-made file: no WSL processor writes it, so new Operation Siren
 * targets will not appear until someone writes a producer.
 */
export async function loadWorldTargetData() {
    if (worldTargetData) return worldTargetData;
    try {
        worldTargetData = await fetchJSON('data/maps/world_target_data.json');
        return worldTargetData;
    } catch (error) {
        console.warn('Failed to load world target data:', error);
    }
    return null;
}

export function getWorldTargets(randomId) {
    if (!worldTargetData) return [];
    const targets = [];
    for (let i = 1; i <= 5; i++) {
        const targetId = String(randomId) + String(i).padStart(2, '0');
        const target = worldTargetData[targetId];
        if (target) {
            targets.push({
                ...target,
                hidden: i > 3,
            });
        }
    }
    return targets;
}

export function getChapterGroup(entry, category) {
    if (category === 'main') {
        return entry.map || Math.floor(entry.id / 100);
    }
    if (category === 'hard') {
        // Hard map field: 201=ch1, 202=ch2, ..., 214=ch14
        return entry.map ? entry.map - 200 : Math.floor((entry.id - 10000) / 100);
    }
    if (category === 'event') {
        return entry.event_name || `이벤트 #${entry.act_id}`;
    }
    if (category === 'archive') {
        return entry.event_name || `작전 문서 #${entry.archive_id}`;
    }
    if (category === 'world') {
        const name = entry.name || '';
        if (name.includes('-안전 해역')) return '안전 해역';
        if (name.includes('세이렌 실험장')) return '세이렌 실험장';
        if (name.includes('세이렌 요새')) return '세이렌 요새';
        if (name.includes('비밀 해역')) return '비밀 해역';
        if (name.includes('심연 해역')) return '심연 해역';
        if (name.includes('파일 해역')) return '파일 해역';
        if (name.includes('파괴된 해역')) return '파괴된 해역';
        if (name.includes('조각난 공간')) return '조각난 공간';
        if (name.includes('아비터') || name.includes('익스큐터') || name.includes('핵심 구역')) return '핵심 구역';
        const suffixMatch = name.match(/^(.+?)([A-H])$/);
        if (suffixMatch) return suffixMatch[1];
        if (entry.hazard_level <= 1) return '항구';
        return name;
    }
    return '';
}
