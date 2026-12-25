import { DATA_FOR_TOY_BASE } from './utils.js';

export const ARMOR_LABELS = { 1: '경장갑', 2: '중형장갑', 3: '중장갑' };

export const SRC_LABELS = {
    main: '일반해역',
    hard: '하드',
    event: '이벤트',
    archive: '기록',
    meta: 'META',
    challenge: '한계 챌린지',
    guild: '대형작전',
    siren: '세이렌',
};

/** Keys are enemy_data_by_type.type_name (1–25). */
export const TYPE_LABELS = {
    1: '구축', 2: '경순', 3: '중순', 4: '순양전함', 5: '전함',
    6: '경항모', 7: '항모', 8: '잠수', 9: '항순', 10: '항전',
    11: '뇌순', 12: '공작', 13: '모니터', 14: '어뢰정', 15: '수송함',
    16: '자폭선', 17: '기함', 18: '초갑순양함', 19: '운송함', 20: '미구',
    21: '미구', 22: '범선', 23: '범선', 24: '범선', 25: '알 수 없음',
};

/**
 * The boss_data.json key for a 해역 chapter. The chapter's icon can differ in letter case (z46 / Z46) or be a
 * placeholder (nobody), so the boss that appears in the chapter (`app[].cid`) is the last resort.
 */
export function bossIconForChapter(index, chapterId, icon) {
    if (!index) return null;
    if (index[icon]) return icon;
    const keys = Object.keys(index);
    const lower = String(icon).toLowerCase();
    return keys.find((k) => k.toLowerCase() === lower)
        ?? keys.find((k) => index[k].app?.some((a) => String(a.cid) === String(chapterId)))
        ?? null;
}

export function bossPortraitUrl(identity) {
    if (!identity) return '';
    return identity.sid
        ? `${DATA_FOR_TOY_BASE}/skin_qicon/${identity.sid}.webp`
        : `${DATA_FOR_TOY_BASE}/boss_qicon/${identity.icon}.webp`;
}

/**
 * A `sid` does not prove the skin_qicon asset exists: 프로토콜 워페어 "포트리스" is skin 900405, published only under
 * boss_qicon. The utils.js img-error handler tries `data-fallback` before `data-onfail`.
 */
export function bossPortraitFallbackUrl(identity) {
    if (!identity?.sid || !identity.icon) return '';
    return `${DATA_FOR_TOY_BASE}/boss_qicon/${identity.icon}.webp`;
}

export function bossPortraitFallbackAttr(identity, escape) {
    const url = bossPortraitFallbackUrl(identity);
    return url ? ` data-fallback="${escape(url)}"` : '';
}

/**
 * The processor puts the dominant armor on the identity and a per-appearance `armor` only where it disagrees,
 * so the override wins.
 */
export function appearanceArmor(app, identity) {
    return app?.armor ?? identity?.armor ?? 1;
}

export function isStatsUsable(app) {
    return !app?.scaled;
}

const SRC_ORDER = Object.keys(SRC_LABELS);
const srcRank = (src) => {
    const i = SRC_ORDER.indexOf(src);
    return i < 0 ? SRC_ORDER.length : i;
};

const natural = new Intl.Collator('ko', { numeric: true });

export function sortAppearances(apps) {
    return [...(apps || [])].sort((a, b) =>
        srcRank(a.src) - srcRank(b.src)
        || natural.compare(b.ev || '', a.ev || '')
        || (b.lv || 0) - (a.lv || 0)
        || natural.compare(String(b.where), String(a.where))
    );
}

/**
 * Skills describe one fight, not the boss as a whole (헬레나 has separate META and 한계 챌린지 sets), so they belong
 * in their own source's section. A source with skills but no appearances still gets a section.
 */
export function groupDetail(apps, skills) {
    const groups = [];
    const bySrc = new Map();
    const section = (src) => {
        let g = bySrc.get(src);
        if (!g) {
            g = { src, rows: [], skills: [] };
            bySrc.set(src, g);
            groups.push(g);
        }
        return g;
    };
    for (const app of sortAppearances(apps)) section(app.src).rows.push(app);
    for (const s of skills || []) section(s.src).skills.push(s);
    return groups.sort((a, b) => srcRank(a.src) - srcRank(b.src));
}

/** `<color=…>` spans in the game's skill text, and the only markup it uses. */
const COLOR_TAG = /<color=[^>]*>([\s\S]*?)<\/color>/g;

/**
 * The colour value is dropped on purpose: the game uses one hex (#92fc63), which only means emphasis. Callers
 * must still escape `text`.
 */
export function parseSkillText(text) {
    const src = String(text ?? '');
    const out = [];
    let last = 0;
    COLOR_TAG.lastIndex = 0;
    for (let m = COLOR_TAG.exec(src); m; m = COLOR_TAG.exec(src)) {
        if (m.index > last) out.push({ text: src.slice(last, m.index), em: false });
        if (m[1]) out.push({ text: m[1], em: true });
        last = m.index + m[0].length;
    }
    if (last < src.length) out.push({ text: src.slice(last), em: false });
    return out;
}
