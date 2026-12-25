import { normalizeRomanNumerals } from './utils.js';

export const KIND_LABELS = {
    equipSkin: '장비 스킨',
    furniture: '가구',
    frame: '프레임',
    medal: '기념장',
    other: '기타'
};

export function itemKey(reward) {
    return `${reward.kind}:${reward.id}`;
}

const isLines = v => Array.isArray(v) && v.every(line => typeof line === 'string');
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const ENTRY_KEYS = new Set(['name', 'lines', 'items']);
const ITEM_KEYS = new Set(['name', 'lines']);

function slotShape(slot, path, allowed) {
    if (!isPlainObject(slot)) return [`${path}: must be { "name": ..., "lines": [] }`];
    const messages = [];
    for (const key of Object.keys(slot)) {
        if (!allowed.has(key)) messages.push(`${path}.${key}: unknown key (use ${[...allowed].map(k => `"${k}"`).join(', ')})`);
    }
    if (slot.name !== undefined && typeof slot.name !== 'string') messages.push(`${path}.name: must be a string`);
    if (slot.lines !== undefined && !isLines(slot.lines)) messages.push(`${path}.lines: must be an array of strings`);
    return messages;
}

export function findOrphanNotes(notes, data, events) {
    const messages = [];
    const rowIds = new Set((events || []).map(e => String(e.ID)));
    const rows = notes?.timelineRows ?? [];
    if (!Array.isArray(rows)) {
        messages.push('timelineRows: must be an array of row IDs');
    } else {
        for (const id of rows) {
            if (!rowIds.has(String(id))) messages.push(`timelineRows: ${id} matches no timeline row`);
        }
    }
    const banners = new Map((data?.banners ?? []).map(b => [String(b.id), b]));
    for (const [bannerId, entry] of Object.entries(notes?.banners ?? {})) {
        const banner = banners.get(String(bannerId));
        if (!banner) {
            messages.push(`banners.${bannerId}: matches no banner`);
            continue;
        }
        messages.push(...slotShape(entry, `banners.${bannerId}`, ENTRY_KEYS));
        const keys = new Set(banner.rewards.map(itemKey));
        for (const [key, item] of Object.entries(entry?.items ?? {})) {
            if (!keys.has(key)) messages.push(`banners.${bannerId}.items.${key}: matches no reward`);
            else messages.push(...slotShape(item, `banners.${bannerId}.items.${key}`, ITEM_KEYS));
        }
    }
    return messages;
}

function parseWindowTime(str) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(str || '');
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

export function windowState(windows, now) {
    let latest = null;
    for (const win of windows ?? []) {
        const start = parseWindowTime(win.start);
        const end = parseWindowTime(win.end);
        if (!start || start > now) continue;
        if (end && now <= end) return { window: win, active: true };
        if (!latest || start > parseWindowTime(latest.start)) latest = win;
    }
    return latest ? { window: latest, active: false } : null;
}

const md = d => `${d.getMonth() + 1}/${d.getDate()}`;
const hm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function formatWindow(win) {
    const start = parseWindowTime(win.start);
    const end = parseWindowTime(win.end);
    return `${md(start)} ~ ${md(end)} ${hm(end)}`;
}

export function firstWindowLabel(banner, windows) {
    const win = (windows ?? []).find(w => w.id === banner.firstWindow);
    if (!win) return '';
    const start = parseWindowTime(win.start);
    return `${start.getFullYear()}. ${start.getMonth() + 1}. ${start.getDate()} 추가`;
}

export function findOrigin(name, events) {
    let best = null;
    for (const e of events ?? []) {
        if (e.이벤트명 !== name || e.복각여부 !== '신규') continue;
        if (!best || (parseInt(e.ID) || 0) < (parseInt(best.ID) || 0)) best = e;
    }
    return best;
}

/** New array in banner-id order — the game numbers them oldest original first. */
export function sortBanners(banners) {
    return [...banners].sort((a, b) => a.id - b.id);
}

const FRAME_BG = { N: 1, R: 2, SR: 3, SSR: 4, UR: 5 };

/** Mirrors equip.data.js getRarityBgUrl: numeric rarity n → bg{n-1}. */
export function equipFramePath(rarity) {
    return Object.hasOwn(FRAME_BG, rarity) ? `weaponframes/bg${FRAME_BG[rarity]}.webp` : null;
}

/** `entries[id].alias` is one comma-joined string. */
export function parseEquipAliases(hearing) {
    const map = new Map();
    for (const [id, entry] of Object.entries(hearing?.entries ?? {})) {
        const list = String(entry?.alias || '').split(',').map(a => a.trim()).filter(Boolean);
        if (list.length) map.set(String(id), list);
    }
    return map;
}

const norm = s => (normalizeRomanNumerals(String(s ?? '')) || '').toLowerCase();

/** `query` arrives already normalizeRomanNumerals(...).toLowerCase()-ed. */
export function bannerMatches(banner, query, { notes, aliases } = {}) {
    if (!query) return true;
    const hay = [banner.name];
    for (const r of banner.rewards ?? []) {
        hay.push(r.name);
        if (r.kind === 'equip') hay.push(...(aliases?.get(String(r.id)) ?? []));
    }
    hay.push(...(notes?.lines ?? []));
    for (const item of Object.values(notes?.items ?? {})) hay.push(...(item?.lines ?? []));
    return hay.some(s => norm(s).includes(query));
}

export function summarizeOthers(rewards) {
    const groups = new Map();
    for (const r of rewards ?? []) {
        if (r.kind === 'ship' || r.kind === 'equip') continue;
        const kind = r.kind in KIND_LABELS ? r.kind : 'other';
        if (!groups.has(kind)) groups.set(kind, []);
        groups.get(kind).push(r);
    }
    return Object.keys(KIND_LABELS)
        .filter(kind => groups.has(kind))
        .map(kind => ({ kind, label: KIND_LABELS[kind], items: groups.get(kind) }));
}
