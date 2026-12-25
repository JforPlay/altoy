export const TECH_OVERRIDE_VERSION = 1;

/**
 * attr_type id → ship stat key, for both tech systems: the 진영 `add` table and the 함종 `add_*_attr` fields are
 * the same id space. 7 (장갑) is absent on purpose: it is not a numeric stat we carry.
 */
export const TECH_STAT_BY_ATTR_ID = {
    1: 'health',
    2: 'firepower',
    3: 'torpedo',
    4: 'antiair',
    5: 'aviation',
    6: 'reload',
    8: 'accuracy',
    9: 'evasion',
    10: 'speed',
    11: 'luck',
    12: 'asw',
};

/** Deliberately not calc.js DISPLAY_STATS (the card's eight stats): 함종 기술 also grants 대잠/행속/운. */
export const TECH_STATS = [
    { key: 'health',    label: '내구' },
    { key: 'firepower', label: '포격' },
    { key: 'aviation',  label: '항공' },
    { key: 'torpedo',   label: '뇌장' },
    { key: 'antiair',   label: '대공' },
    { key: 'reload',    label: '장전' },
    { key: 'accuracy',  label: '명중' },
    { key: 'evasion',   label: '기동' },
    { key: 'asw',       label: '대잠' },
    { key: 'speed',     label: '행속' },
    { key: 'luck',      label: '운' },
];

const STAT_KEYS = new Set(TECH_STATS.map((s) => s.key));

// Progress bits — FROZEN contract, shared with tracker-investment.js.
const GET = 1, LEVEL = 2;

function _add(out, type, stat, value) {
    if (!stat || !value) return;
    const bucket = out[type] || (out[type] = {});
    bucket[stat] = (bucket[stat] || 0) + value;
}

function _foldGroup(out, group, mask) {
    if (mask & GET) {
        const stat = TECH_STAT_BY_ATTR_ID[group.add_get_attr];
        for (const type of group.add_get_shiptype || []) _add(out, type, stat, group.add_get_value || 0);
    }
    if (mask & LEVEL) {
        const stat = TECH_STAT_BY_ATTR_ID[group.add_level_attr];
        for (const type of group.add_level_shiptype || []) _add(out, type, stat, group.add_level_value || 0);
    }
}

export function shipTypeTechCaps(shipGroupData) {
    const out = {};
    for (const group of Object.values(shipGroupData || {})) _foldGroup(out, group, GET | LEVEL);
    return out;
}

export function shipTypeTechFromProgress(shipGroupData, progress) {
    const out = {};
    if (!shipGroupData || !progress) return out;
    for (const [gid, bits] of Object.entries(progress)) {
        const group = shipGroupData[gid];
        if (group) _foldGroup(out, group, Number(bits) | 0);
    }
    return out;
}

export function parseTechOverride(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out = {};
    for (const [type, stats] of Object.entries(value)) {
        const typeId = Number(type);
        if (!Number.isInteger(typeId) || typeId <= 0) continue;
        if (!stats || typeof stats !== 'object' || Array.isArray(stats)) continue;
        for (const [stat, raw] of Object.entries(stats)) {
            if (!STAT_KEYS.has(stat)) continue;
            const n = Number(raw);
            if (!Number.isFinite(n) || n < 0) continue;
            (out[typeId] || (out[typeId] = {}))[stat] = Math.round(n);
        }
    }
    return out;
}

export function effectiveShipTypeTech(derived, override, caps) {
    const out = {};
    const types = new Set([...Object.keys(derived || {}), ...Object.keys(override || {})]);
    for (const type of types) {
        const from = { ...(derived?.[type] || {}), ...(override?.[type] || {}) };
        const cap = caps?.[type] || {};
        const bucket = {};
        for (const [stat, value] of Object.entries(from)) {
            const clamped = Math.max(0, Math.min(value, cap[stat] ?? value));
            if (clamped) bucket[stat] = clamped;
        }
        if (Object.keys(bucket).length) out[type] = bucket;
    }
    return out;
}
