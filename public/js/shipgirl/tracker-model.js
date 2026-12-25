/**
 * tracker-model.js
 * Pure logic of the 함순이 육성트래커: the roster view model, filter facets with live
 * counts, name search, named lists + saved filters, tech scores and the 요약 ladders.
 * No DOM, no storage — node-tested (tests/shipgirl/tracker-model.test.mjs).
 *
 * A ship's own state is always passed as `stateOf(gid) -> { mask, rec }`:
 * mask = the 3-bit progress mask (get 1, level 2, upgrade 4), rec = investment record.
 */
import { normalizeRomanNumerals, RARITY_TIERS_DESC } from '../utils.js';
import { AFF_LABELS, SKL_LABELS, RUNG_LABELS, progressRung } from './tracker-investment.js';

// ===== Roster =====

/** Comparison key for names: roman numerals unified, case and spaces ignored. */
export const nameKey = (name) => normalizeRomanNumerals(String(name || '').toUpperCase()).replace(/\s+/g, '');

/** Flatten ship_group_data + mappings into the rows every other function reads. */
export function createRoster(ships, { nations, types, attrs }) {
    const bonus = (attr, hulls, value) => (attr
        ? { attr, attrName: attrs[attr]?.condition || '', hulls: hulls || [], value: Number(value) || 0 }
        : null);
    return Object.entries(ships).map(([gid, s]) => {
        const nation = nations[s.nationality];
        const type = types[s.type];
        return {
            gid,
            name: s.name || '',
            key: nameKey(s.name),
            rarity: s.rarity || '',
            nat: String(s.nationality ?? ''),
            natName: nation?.name || '',
            type: String(s.type ?? ''),
            typeName: (type?.type_name || '').trim(),
            typeIcon: type?.icon || '',
            position: type?.position || '',
            icon: s.icon || '',
            pt: { get: Number(s.pt_get) || 0, upgrade: Number(s.pt_upgrage) || 0, level: Number(s.pt_level) || 0 },
            getBonus: bonus(s.add_get_attr, s.add_get_shiptype, s.add_get_value),
            levelBonus: bonus(s.add_level_attr, s.add_level_shiptype, s.add_level_value),
            retrofit: !!s.retrofit,
            spWeapon: !!s.sp_weapon,
            desc: s.description || [],
        };
    });
}

export const maxPt = (s) => s.pt.get + s.pt.upgrade + s.pt.level;
export const earnedPt = (s, mask) => (mask & 1 ? s.pt.get : 0) + (mask & 2 ? s.pt.level : 0) + (mask & 4 ? s.pt.upgrade : 0);

// ===== Facets =====

const labels = (list) => list.map((label, i) => ({ value: String(i), label }));

/**
 * Filter groups. Values inside one facet are OR-ed, facets are AND-ed. Keys and
 * values match the older `shipgirlTrackerFilters` saves wherever one existed.
 * Facets with the same `title` share one block in the sidebar.
 */
export function createFacets(roster, { nations, types, attrs }) {
    const used = (field) => new Set(roster.map((s) => s[field]));
    const usedAttr = (field) => new Set(roster.map((s) => String(s[field]?.attr ?? '')));
    const attrOptions = (set) => Object.values(attrs).filter((a) => set.has(String(a.id))).map((a) => ({ value: String(a.id), label: a.condition }));
    const positions = ['전열', '후열', '잠수'];
    const usedTypes = used('type');
    const usedNations = used('nat');
    const usedRarities = used('rarity');

    return [
        { key: 'getAttr', title: '입수 스탯', chip: '입수: ', options: attrOptions(usedAttr('getBonus')),
            get: (s) => [String(s.getBonus?.attr ?? '')] },
        { key: 'levelAttr', title: '120렙 스탯', chip: '120렙: ', options: attrOptions(usedAttr('levelBonus')),
            get: (s) => [String(s.levelBonus?.attr ?? '')] },
        { key: 'progress', title: '보유 · 풀돌 · 120 체크', options: [
            { value: 'full', label: '전부 체크됨' }, { value: 'partial', label: '하나라도 빠짐' },
            { value: 'checked', label: '하나라도 체크됨' }, { value: 'unchecked', label: '전부 체크 안됨' }],
            get: (s, mask) => [mask === 7 ? 'full' : 'partial', mask ? 'checked' : 'unchecked'] },
        { key: 'rarities', title: '레어도', open: true, options: RARITY_TIERS_DESC.filter((r) => usedRarities.has(r)).map((r) => ({ value: r, label: r })),
            get: (s) => [s.rarity] },
        { key: 'rung', title: '육성 레벨', open: true, options: labels(['미획득', '보유 (120 미달)', 'Lv120', 'Lv125']),
            get: (s, mask, rec) => [String(progressRung(mask, rec.cap))] },
        { key: 'todo', title: '남은 육성', options: [
            { value: 'up', label: '풀돌 미완' }, { value: 'ret', label: '개장 미완' }, { value: 'spw', label: '전장 미완' }],
            get: (s, mask, rec) => [(mask & 5) === 1 && 'up', s.retrofit && !rec.ret && 'ret', s.spWeapon && !rec.spw && 'spw'] },
        { key: 'skl', title: '스작', options: labels(SKL_LABELS), get: (s, mask, rec) => [String(rec.skl || 0)] },
        { key: 'aff', title: '호감작', options: labels(AFF_LABELS), get: (s, mask, rec) => [String(rec.aff || 0)] },
        { key: 'types', title: '함종', open: true,
            options: Object.values(types).filter((t) => usedTypes.has(String(t.ship_type)))
                .map((t) => ({ value: String(t.ship_type), label: t.type_name.trim(), icon: t.icon, group: t.position }))
                .sort((a, b) => positions.indexOf(a.group) - positions.indexOf(b.group) || a.label.localeCompare(b.label)),
            get: (s) => [s.type] },
        { key: 'nationalities', title: '진영', open: true,
            options: Object.values(nations).filter((n) => usedNations.has(String(n.id))).sort((a, b) => a.id - b.id)
                .map((n) => ({ value: String(n.id), label: n.name, icon: n.image })),
            get: (s) => [s.nat] },
        { key: 'retro', title: '개장 · 전장', options: [{ value: 'able', label: '개장 가능' }, { value: 'done', label: '개장 완료' }],
            get: (s, mask, rec) => [s.retrofit && 'able', rec.ret && 'done'] },
        { key: 'spw', title: '개장 · 전장', options: [{ value: 'able', label: '전장 있음' }, { value: 'done', label: '전장 보유' }],
            get: (s, mask, rec) => [s.spWeapon && 'able', rec.spw && 'done'] },
    ];
}

/**
 * Untrusted filter object -> `{ facetKey: string[] }` holding only known values.
 * Also reads the pre-rework shape: single strings with 'all' = off, every rarity
 * selected = off, and 개장/전장 '미완' (now part of 남은 육성).
 */
export function normalizeFilter(raw, facets) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String);
    const todo = list(src.todo);
    if (src.retro === 'todo') todo.push('ret');
    if (src.spw === 'todo') todo.push('spw');
    const out = {};
    for (const f of facets) {
        const wanted = new Set(f.key === 'todo' ? todo : list(src[f.key]));
        const values = f.options.map((o) => o.value).filter((v) => wanted.has(v));
        if (values.length && !(f.key === 'rarities' && values.length === f.options.length)) out[f.key] = values;
    }
    return out;
}

/** Two normalized filters select the same thing (normalizing fixes the order). */
export const sameFilter = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const filterSize = (f) => Object.values(f).reduce((n, v) => n + v.length, 0);

// ===== Name search =====

/**
 * One search chip. A full name pins exactly that 함순이 (`gid`), because 133 names sit
 * inside another one (라피 / 라피Ⅱ); anything else matches every name containing it.
 */
export function parseTerm(text, roster) {
    const label = text.trim();
    const key = nameKey(label);
    if (!key) return null;
    const exact = roster.find((s) => s.key === key);
    return exact ? { gid: exact.gid, key, label: exact.name } : { key, label };
}
export const NAME_SEPARATOR = /[,，、\n\r\t]+/;
export const parseTerms = (text, roster) => text.split(NAME_SEPARATOR).map((t) => parseTerm(t, roster)).filter(Boolean);
export const termHits = (t, s) => (t.gid ? t.gid === s.gid : s.key.includes(t.key));

// ===== Filtering =====

/**
 * @param {object} q
 * @param {object} q.filter - normalized filter
 * @param {Set<string>|null} q.ids - list scope, null = whole roster
 * @param {object[]} q.terms - search chips, OR-ed
 * @returns {{ results: object[], counts: Object<string, Map<string, number>> }}
 *   counts[facet] = how many 함순이 each value would give with every OTHER facet applied
 */
export function filterAndCount(roster, facets, { filter, ids = null, terms = [] }, stateOf) {
    const results = [];
    const counts = Object.fromEntries(facets.map((f) => [f.key, new Map()]));
    for (const s of roster) {
        if (ids && !ids.has(s.gid)) continue;
        if (terms.length && !terms.some((t) => termHits(t, s))) continue;
        const { mask, rec } = stateOf(s.gid);
        const values = facets.map((f) => f.get(s, mask, rec).filter(Boolean));
        const misses = facets.filter((f, i) => filter[f.key] && !values[i].some((v) => filter[f.key].includes(v)));
        if (!misses.length) results.push(s);
        if (misses.length > 1) continue;
        facets.forEach((f, i) => {
            if (misses.length && misses[0] !== f) return;
            for (const v of values[i]) counts[f.key].set(v, (counts[f.key].get(v) || 0) + 1);
        });
    }
    return { results, counts };
}

// ===== Named lists + saved filters =====

export const NAME_MAX = 24;
const cleanName = (v) => (typeof v === 'string' ? v.trim().slice(0, NAME_MAX) : '');

/** Validate the `shipgirlTrackerLists` payload. Never throws; drops malformed entries. */
export function parseLists(value) {
    const rows = (v) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object' && cleanName(x.name));
    const ids = new Set();
    const id = (v) => {
        let out = typeof v === 'string' && v ? v : 'x';
        while (ids.has(out)) out += '_';
        ids.add(out);
        return out;
    };
    return {
        lists: rows(value?.lists).map((l) => ({
            id: id(l.id), name: cleanName(l.name),
            gids: [...new Set((Array.isArray(l.gids) ? l.gids : []).map(String).filter((g) => /^\d+$/.test(g)))],
        })),
        filters: rows(value?.filters).map((f) => ({
            id: id(f.id), name: cleanName(f.name),
            f: f.f && typeof f.f === 'object' && !Array.isArray(f.f) ? f.f : {},
        })),
    };
}

/** Add all gids to the list, or take them out when every one is already in it. */
export function toggleInList(list, gids) {
    const has = new Set(list.gids);
    list.gids = gids.every((g) => has.has(g))
        ? list.gids.filter((g) => !gids.includes(g))
        : [...new Set([...list.gids, ...gids])];
}

// ===== 요약 ladders =====

/** `max` is the top step, so one bar draws value/max for all three. */
export const WALL_METRICS = {
    lv: { name: '육성 레벨', labels: RUNG_LABELS, max: RUNG_LABELS.length - 1, read: (mask, rec) => progressRung(mask, rec.cap) },
    skl: { name: '스작', labels: SKL_LABELS, max: SKL_LABELS.length - 1, read: (mask, rec) => rec.skl || 0 },
    aff: { name: '호감작', labels: AFF_LABELS, max: AFF_LABELS.length - 1, read: (mask, rec) => rec.aff || 0 },
};

/**
 * 요약 sort key, low first: highest step first, and 미획득 after owned at the same step
 * (without that term 스작/호감작 mix unrecorded and unowned ships, both read 0).
 */
export function wallRank(metric, mask, rec) {
    return (metric.max - metric.read(mask, rec)) * 2 + (mask & 1 ? 0 : 1);
}

// ===== Scores =====

/** Tech points and stat bonuses for the summary, 점수판 and 연구 목표. */
export function computeScores(roster, progress) {
    const out = { total: 0, max: 0, owned: 0, byNation: {}, byName: {}, positions: {}, stats: {} };
    const addStat = (b, field) => b?.hulls.forEach((hull) => {
        const cell = ((out.stats[b.attr] ??= {})[hull] ??= { get: 0, level: 0 });
        cell[field] += b.value;
    });
    for (const s of roster) {
        const mask = progress[s.gid] || 0;
        const pt = earnedPt(s, mask);
        out.max += maxPt(s);
        out.total += pt;
        out.byNation[s.nat] = (out.byNation[s.nat] || 0) + pt;
        if (s.natName) out.byName[s.natName] = (out.byName[s.natName] || 0) + pt;
        if (mask & 1) {
            out.owned++;
            if (s.natName && s.position) {
                const row = (out.positions[s.natName] ??= {});
                row[s.position] = (row[s.position] || 0) + 1;
            }
            addStat(s.getBonus, 'get');
        }
        if (mask & 2) addStat(s.levelBonus, 'level');
    }
    return out;
}
