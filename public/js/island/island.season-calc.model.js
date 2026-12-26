import { findCurrentSeasonId } from './island.season-map.js';
import { questRewards } from './island.quest.model.js';

'use strict';

/** Digits only: a typed "-5" or "1e3" must not become a quantity. */
export function toCount(text) {
    return parseInt(String(text).replace(/\D/g, ''), 10) || 0;
}

/** Between two seasons the newest one stays open. */
export function openSeason(seasons, nowMs) {
    const id = findCurrentSeasonId(seasons, nowMs)
        ?? Math.max(...Object.keys(seasons).filter(key => /^\d+$/.test(key)).map(Number));
    return seasons[id] ?? null;
}

/** `[{ name, icon, rarity, count, target, isFeatured }]`, cheapest first. `ptaward_highvalue` counts from 1. */
export function seasonRewards(season, items) {
    const featured = new Set(season.ptaward_highvalue || []);
    return questRewards({ reward_show: season.ptaward_display }, items)
        .map((reward, i) => ({ ...reward, target: season.target[i], isFeatured: featured.has(i + 1) }));
}

export function materialPoints(quantities, items) {
    return Object.entries(quantities)
        .reduce((sum, [id, count]) => sum + (items[id]?.pt_num > 0 ? items[id].pt_num * count : 0), 0);
}

/**
 * `items` carry `category`, `gain` and `perMinute`; the last two are null for an item no recipe makes. `sort` is
 * `name`, `pt_num`, `gain` or `perMinute`.
 */
export function listItems(items, { category = 'all', query = '', sort = 'pt_num', isDescending = true, quantities = {} } = {}) {
    const needle = query.trim().toLowerCase();
    const direction = isDescending ? -1 : 1;
    const compare = (a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'ko') : a[sort] - b[sort]);
    const lacksFigure = (item) => Number(item[sort] === null);

    return items
        .filter(item => (category === 'all'
            || (category === 'entered' ? quantities[item.id] > 0
                : category === 'season' ? item.isCurrentSeason
                    : item.category === category))
            && (!needle || item.name.toLowerCase().includes(needle)))
        .sort((a, b) => lacksFigure(a) - lacksFigure(b) || direction * compare(a, b));
}
