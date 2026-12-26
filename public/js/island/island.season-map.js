'use strict';

export const THEME_ID_RANGES = [
    { theme: 'fall',   min: 4001, max: 4014 },
    { theme: 'spring', min: 4015, max: 4028 },
    { theme: 'summer', min: 4029, max: 4042 },
    { theme: 'winter', min: 4043, max: 4056 },
];

export const SEASON_THEMES = {
    1: 'fall',   // 2025-11-20 ~ 2026-02-26
    2: 'spring', // 2026-02-26 ~ 2026-05-21
    3: 'summer', // 2026-05-21 ~ 2026-08-20
    4: 'fall',
    5: 'winter', // 2026-11-19 ~ 2027-02-17
};

/** Theme → the in-game title (island_task `series`, minus its brackets). */
export const THEME_NAMES = {
    fall: '가을 특산품 경영',
    spring: '봄 특산품 경영',
    summer: '여름 특산품 경영',
    winter: '겨울 특산품 경영',
};

/** The game schedule is published in KST (UTC+9). */
export function krWindowToMs([[Y, M, D], [h, m, s]]) {
    return Date.UTC(Y, M - 1, D, h - 9, m, s);
}

/**
 * `timeArr` is a flat pair list `[[startDate, startTime], [endDate, endTime], ...]`: the Lua schema allows
 * paused/resumed seasons, so check every (start, end) pair.
 */
export function isWithinAnyWindow(timeArr, nowMs) {
    for (let i = 0; i + 1 < timeArr.length; i += 2) {
        const start = krWindowToMs(timeArr[i]);
        const end = krWindowToMs(timeArr[i + 1]);
        if (nowMs >= start && nowMs <= end) return true;
    }
    return false;
}

export function formatUnlockTime(time) {
    if (time === 'always') return '상시';
    if (time === 'stop') return '비활성';
    if (!Array.isArray(time)) return String(time);
    return time.map(([[y, m, d]]) => `${y}.${String(m).padStart(2, '0')}.${String(d).padStart(2, '0')}`).join(' ~ ');
}

/** Null for what has no schedule. */
export function windowStatus(unlockTime, nowMs) {
    if (unlockTime === 'stop') return { label: '비활성', isLive: false };
    if (!Array.isArray(unlockTime)) return null;
    if (isWithinAnyWindow(unlockTime, nowMs)) return { label: '진행중', isLive: true };
    return { label: nowMs < krWindowToMs(unlockTime[0]) ? '예정' : '종료', isLive: false };
}

export function findCurrentSeasonId(seasonsData, nowMs) {
    for (const key of Object.keys(seasonsData)) {
        if (key === 'all') continue;
        const season = seasonsData[key];
        if (!season || !Array.isArray(season.time)) continue;
        if (isWithinAnyWindow(season.time, nowMs)) return season.id;
    }
    return null;
}

export function lookupItemTheme(itemId) {
    for (const range of THEME_ID_RANGES) {
        if (itemId >= range.min && itemId <= range.max) return range.theme;
    }
    return null;
}

export function seasonsForTheme(theme) {
    return Object.keys(SEASON_THEMES)
        .filter((id) => SEASON_THEMES[id] === theme)
        .map(Number)
        .sort((a, b) => a - b);
}

let _state = null;

export function initSeasonMap(seasonsData, opts = {}) {
    const nowMs = opts.nowMs ?? Date.now();
    const items = opts.items || {};

    const currentSeasonId = findCurrentSeasonId(seasonsData, nowMs);

    const orphans = [];
    for (const key of Object.keys(items)) {
        const id = Number(key);
        if (!Number.isFinite(id)) continue;
        if (id < 4001 || id > 4999) continue;
        if (lookupItemTheme(id) === null) orphans.push(id);
    }
    if (orphans.length > 0) {
        console.warn(
            `[island.season-map] ${orphans.length} item id(s) in 4xxx range are missing from THEME_ID_RANGES — ` +
            `update the table per .claude/rules/island.md. Orphans: ${orphans.join(', ')}`
        );
    }

    _state = { seasonsData, currentSeasonId, nowMs };
}

export function getItemSeason(itemId) {
    if (!_state) return null;
    const theme = lookupItemTheme(itemId);
    if (theme === null) return null;

    const seasons = seasonsForTheme(theme);
    const isCurrent = seasons.includes(_state.currentSeasonId);
    const dated = seasons.filter((id) => _state.seasonsData[String(id)]?.time?.length > 0);
    const started = dated.filter((id) => krWindowToMs(_state.seasonsData[String(id)].time[0]) <= _state.nowMs);
    const seasonId = isCurrent
        ? _state.currentSeasonId
        : (started[started.length - 1] ?? seasons[0]);
    const label = _state.seasonsData[String(seasonId)]?.name_short || `시즌 ${seasonId}`;
    return { theme, seasonId, seasons, label, isCurrent, isUpcoming: dated.length > 0 && !started.length };
}

export function renderSeasonBadge(itemId) {
    const season = getItemSeason(itemId);
    if (!season) return '';
    const cls = season.isCurrent
        ? 'badge--success season-badge--current'
        : 'badge--neutral season-badge--past';
    const status = season.isCurrent ? '진행중' : season.isUpcoming ? '예정' : '종료';
    return `<span class="badge season-badge ${cls}"><span class="season-badge__dot"></span>${season.label} · ${status}</span>`;
}

export function getSeasonThematicName(seasonId) {
    return THEME_NAMES[SEASON_THEMES[seasonId]] ?? null;
}

export function _resetForTests() {
    _state = null;
}
