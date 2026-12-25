/**
 * The progress mask is get=1, level=2, upgrade=4: a FROZEN contract shared with research-tracker and
 * fleet-sim.
 */

// The index IS the stored value, so the strings are display-only. The wording matches the user's Google
// Sheet; tracker-sheet-codec.js keeps its own copy.
export const AFF_LABELS = ['호감작 안함', '100 예정', '100 완료', '200 예정', '200 완료'];
export const SKL_LABELS = ['스작 안함', '스작 예정', '스작 진행중', '스작 완료'];
export const MEMO_MAX = 500;

const GET = 1, LEVEL = 2, UPGRADE = 4;

export const PROGRESS_RUNGS = [
    { mask: 0, cap: 0 },
    { mask: GET, cap: 0 },
    { mask: GET | LEVEL, cap: 4 },
    { mask: GET | LEVEL, cap: 5 },
];

export const RUNG_LABELS = ['미획득', '보유', 'Lv120', 'Lv125'];

// 성정 유닛(u1, item 15008) / 유닛II(u2, item 15012) per break, at Lv100/105/110/115/120.
// Source: KR sharecfg/ship_level.lua need_item_rarity2..6 (2..6 = N/R/SR/SSR/UR). Gold cost is left out on
// purpose.
const BREAK_COSTS = {
    N:   [{ u1: 60 },  { u1: 120 }, { u1: 180 }, { u1: 300 },  { u1: 80,  u2: 40 }],
    R:   [{ u1: 80 },  { u1: 160 }, { u1: 240 }, { u1: 400 },  { u1: 120, u2: 60 }],
    SR:  [{ u1: 120 }, { u1: 240 }, { u1: 360 }, { u1: 600 },  { u1: 200, u2: 100 }],
    SSR: [{ u1: 200 }, { u1: 400 }, { u1: 600 }, { u1: 1000 }, { u1: 300, u2: 150 }],
    UR:  [{ u1: 300 }, { u1: 600 }, { u1: 900 }, { u1: 1500 }, { u1: 450, u2: 225 }],
};

function clampInt(v, min, max) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min) return null;
    return Math.min(n, max);
}

export function parseInvestment(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const cleaned = {};
    for (const [gid, rec] of Object.entries(value)) {
        if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
        const out = {};
        const cap = clampInt(rec.cap, 1, 5);
        const ret = clampInt(rec.ret, 1, 1);
        const spw = clampInt(rec.spw, 1, 1);
        const fav = clampInt(rec.fav, 1, 1);
        const aff = clampInt(rec.aff, 1, AFF_LABELS.length - 1);
        const skl = clampInt(rec.skl, 1, SKL_LABELS.length - 1);
        if (cap !== null) out.cap = cap;
        if (ret !== null) out.ret = ret;
        if (spw !== null) out.spw = spw;
        if (fav !== null) out.fav = fav;
        if (aff !== null) out.aff = aff;
        if (skl !== null) out.skl = skl;
        if (typeof rec.memo === 'string' && rec.memo.length > 0) {
            out.memo = rec.memo.slice(0, MEMO_MAX);
        }
        if (Object.keys(out).length > 0) cleaned[gid] = out;
    }
    return cleaned;
}

export function investedCost(cap, rarity) {
    const table = BREAK_COSTS[rarity];
    if (!table) return null;
    let u1 = 0, u2 = 0;
    for (let i = 0; i < Math.min(cap, 5); i++) {
        u1 += table[i].u1;
        u2 += table[i].u2 || 0;
    }
    return { u1, u2 };
}

/** `capLimit` counts each ship's spend only up to that break (4 = the Lv120 basis). */
export function sumInvestment(investment, rarityByGid, capLimit = 5) {
    let u1 = 0, u2 = 0;
    for (const [gid, rec] of Object.entries(investment)) {
        const cost = investedCost(Math.min(rec.cap || 0, capLimit), rarityByGid[gid]);
        if (!cost) continue;
        u1 += cost.u1;
        u2 += cost.u2;
    }
    return { u1, u2 };
}

export function rosterTotal(rarityByGid, capLimit = 5) {
    let u1 = 0, u2 = 0;
    for (const rarity of Object.values(rarityByGid)) {
        const cost = investedCost(capLimit, rarity);
        if (!cost) continue;
        u1 += cost.u1;
        u2 += cost.u2;
    }
    return { u1, u2 };
}

export function applyCapChange(mask, newCap) {
    let m = mask;
    if (newCap >= 1) m |= GET;
    if (newCap >= 4) m |= GET | UPGRADE | LEVEL;
    else m &= ~LEVEL;
    return { mask: m, cap: newCap };
}

/** A cap of 1-3 (Lv105/110/115) can't be set in the UI: it buys no rung and normalises on the next step. */
export function progressRung(mask, cap) {
    const c = cap || 0;
    if (c >= 5) return 3;
    if (c >= 4 || (mask & LEVEL)) return 2;
    if (mask & GET) return 1;
    return 0;
}

export function stepRung(mask, cap, dir) {
    const from = progressRung(mask, cap);
    const rung = Math.min(
        PROGRESS_RUNGS.length - 1,
        Math.max(0, from + (dir > 0 ? 1 : -1)));
    let upgrade = mask & UPGRADE;
    if (rung === 0) upgrade = 0;
    else if (rung >= 2 && from < 2) upgrade = UPGRADE;
    return { mask: PROGRESS_RUNGS[rung].mask | upgrade, cap: PROGRESS_RUNGS[rung].cap, rung };
}

/** Never clear the LEVEL bit because cap < 4: research-tracker.js sets that bit without a cap. */
export function applyMaskChange(mask, cap, changedType, nowChecked) {
    let m = mask, c = cap;
    if (changedType === 'level') {
        if (nowChecked) { c = Math.max(c, 4); m |= GET | UPGRADE; }
        else if (c >= 4) c = 0;
    }
    if (changedType === 'get' && !nowChecked) c = 0;
    return { mask: m, cap: c };
}

export function toggleStep(mask, cap, step) {
    const rung = progressRung(mask, cap);
    if (step === 'get') return rung > 0 ? { mask: 0, cap: 0 } : { mask: mask | GET, cap: 0 };
    if (step === 'upgrade') return { mask: mask & UPGRADE ? mask & ~UPGRADE : mask | UPGRADE | GET, cap };
    const target = step === '125' ? (rung >= 3 ? 4 : 5) : (rung >= 2 ? 0 : 4);
    const next = applyCapChange(mask | GET, target);
    if (rung >= 2) next.mask = (next.mask & ~UPGRADE) | (mask & UPGRADE);
    return next;
}
