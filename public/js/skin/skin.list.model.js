import { formatReleaseDate, releaseSortKey } from './skin.dates.js';

export const SALE_ORDER = ['판매중', '지난 한정', '상시', '기타'];
/** 'X' is the source's "no special tag" marker. */
export const TAG_ORDER = ['L2D+', 'L2D', '듀얼', '특수 쁘띠모션', '쁘띠모션', '특수배경 (움짤)', '배경', '브금', '입막음', 'ASMR', 'X'];

export const FACETS = [
    { key: 'sale', label: '판매 상태', group: 'game', get: (s) => s.sale, order: SALE_ORDER },
    { key: 'rarity', label: '레어도', group: 'game', get: (s) => s.rarity, order: ['UR', 'SSR', 'SR', 'R', 'N'] },
    { key: 'tag', label: '스킨 태그', group: 'game', multi: true, get: (s) => s.tags, order: TAG_ORDER },
    { key: 'type', label: '스킨 타입', group: 'game', get: (s) => s.type, order: 'count' },
    { key: 'faction', label: '진영', group: 'game', get: (s) => s.faction, order: 'count' },
    { key: 'hairColor', label: '머리색', group: 'look', get: (s) => s.labels.hairColor, order: ['금발', '갈색', '흑발', '은발·백발', '적발', '청발', '녹발', '분홍', '보라', '회색'] },
    { key: 'hairMultiTone', label: '머리 다중색', group: 'look', get: (s) => s.labels.hairMultiTone, order: ['단색', '브릿지', '그라데이션', '투톤', '기타'] },
    { key: 'eyeColor', label: '눈색', group: 'look', get: (s) => s.labels.eyeColor, order: ['금색', '갈색', '흑색', '은색·회색', '적색', '청색', '녹색', '분홍', '보라', '오드아이'] },
    { key: 'beastFeatures', label: '수인특징', group: 'look', multi: true, get: (s) => s.labels.beastFeatures, order: ['동물귀', '꼬리', '뿔', '날개', '후광', '없음'] },
    { key: 'eyewear', label: '아이웨어', group: 'look', get: (s) => s.labels.eyewear, order: ['안경', '선글라스', '고글', '안대', '없음'] },
    { key: 'posture', label: '자세', group: 'look', get: (s) => s.labels.posture, order: ['서기', '앉기·무릎꿇기', '엎드리기', '눕기', '거꾸로', '기타'] },
    { key: 'facing', label: '방향', group: 'look', get: (s) => s.labels.facing, order: ['정면', '후면'] },
    { key: 'emphasis', label: '강조부위', group: 'look', get: (s) => s.labels.emphasis, order: ['발바닥', '겨드랑이', '없음'] },
];

export const SORTS = [
    ['default', '기본 (판매 상태순)'],
    ['release-desc', '출시일 최신순'],
    ['release-asc', '출시일 오래된순'],
    ['rerun-desc', '최근 복각순'],
    ['rerun-asc', '복각 오래된순'],
    ['price-desc', '가격 높은순'],
    ['price-asc', '가격 낮은순'],
];
export const OWN_OPTIONS = [['all', '전체'], ['owned', '보유'], ['not-owned', '미보유'], ['wanted', '찜']];

export const QUICK_DEFAULT = [['sale', '판매중'], ['tag', 'L2D'], ['tag', '듀얼'], ['type', '수영복'], ['eyewear', '안경'],
    ['beastFeatures', '동물귀'], ['facing', '후면'], ['posture', '눕기'], ['eyeColor', '오드아이']];

export function parseQuick(raw, facets) {
    let list = null;
    try { list = JSON.parse(raw); } catch { /* unreadable → defaults */ }
    if (!Array.isArray(list)) list = QUICK_DEFAULT;
    const seen = new Set();
    return list.filter((p) => {
        if (!Array.isArray(p) || !facets.find((f) => f.key === p[0])?.values.includes(p[1])) return false;
        const id = `${p[0]}=${p[1]}`;
        return !seen.has(id) && seen.add(id);
    }).map(([k, v]) => [k, v]);
}

export const GEMS_PER_TRUCK = 9900;
export const KRW_PER_TRUCK = 121000;

const dateOf = (period) => period?.match(/(\d{4})\/(\d{2})\/(\d{2})/) || null;

export function saleOf(period, today) {
    if (!period) return { sale: '기타', isSold: false };
    if (period === '상시') return { sale: '상시', isSold: true };
    const m = dateOf(period);
    const isSold = !!m && new Date(m[1], m[2] - 1, m[3]) >= today;
    if (period.includes('한정')) return { sale: isSold ? '판매중' : '지난 한정', isSold };
    return { sale: '기타', isSold };
}

export function enrich(raw, idx, labels, dates, today) {
    const id = raw['클뜯 id'];
    const full = raw['한글 함순이 + 스킨 이름'] || '';
    const char = raw['함순이 이름'] || '';
    const skinName = full.startsWith(char) ? full.slice(char.length).trim() : full;
    const { checked, ...lab } = labels[id] || {};
    const m = dateOf(raw['기간']);
    return {
        id, idx, gid: Math.floor(Number(id) / 10),
        char, fullName: full, skinName: skinName || '기본',
        type: raw['스킨 타입 - 한글'] || '기본',
        tags: (raw['스킨 태그'] || '').split(',').map((t) => t.trim()).filter((t) => TAG_ORDER.includes(t)),
        faction: raw['진영'] || '기타',
        rarity: raw['레어도'] || 'N',
        price: raw['재화'] || 0,
        period: raw['기간'] || '',
        ...saleOf(raw['기간'], today),
        img: raw['깔끔한 일러'] || '',
        asmr: raw['ASMR 일러'] || '',
        ex: raw.ex_chat_status === 1,
        release: formatReleaseDate(dates[String(id)]),
        releaseKey: releaseSortKey(dates[String(id)]),
        rerunKey: m ? `${m[1]}-${m[2]}-${m[3]}` : '',
        labels: lab,
        search: normalizeQuery(`${char} ${full} ${raw['스킨 타입 - 한글'] || ''}`),
    };
}

export const normalizeQuery = (q) => String(q || '').replace(/\s+/g, '').toLowerCase();

export function createFacets(skins) {
    return FACETS.map((f) => {
        const total = new Map();
        for (const s of skins) for (const v of [].concat(f.get(s) ?? [])) total.set(v, (total.get(v) || 0) + 1);
        const values = f.order === 'count'
            ? [...total.keys()].sort((a, b) => total.get(b) - total.get(a))
            : f.order.filter((v) => total.has(v));
        return { ...f, values, total };
    });
}

export const emptyState = (facets) => ({ q: '', sort: 'default', own: 'all', ex: false, sel: Object.fromEntries(facets.map((f) => [f.key, new Set()])) });

function passesFacet(f, s, set) {
    const v = f.get(s);
    if (v == null) return false;
    if (f.multi) { for (const want of set) if (!v.includes(want)) return false; return true; }
    return set.has(v);
}

const dateSorter = (key, desc) => (a, b) => {
    const x = a[key]; const y = b[key];
    if (!x || !y) return (!x - !y) || a.idx - b.idx;
    return (desc ? y.localeCompare(x) : x.localeCompare(y)) || a.idx - b.idx;
};
const SORTERS = {
    'release-desc': dateSorter('releaseKey', true),
    'release-asc': dateSorter('releaseKey', false),
    'rerun-desc': dateSorter('rerunKey', true),
    'rerun-asc': dateSorter('rerunKey', false),
    'price-desc': (a, b) => b.price - a.price || a.idx - b.idx,
    'price-asc': (a, b) => (a.price || Infinity) - (b.price || Infinity) || a.idx - b.idx,
    default: (a, b) => SALE_ORDER.indexOf(a.sale) - SALE_ORDER.indexOf(b.sale) || a.idx - b.idx,
};

export function filterAndCount(skins, facets, state, coll) {
    const q = normalizeQuery(state.q);
    const active = facets.filter((f) => state.sel[f.key].size);
    const results = [];
    const without = Object.fromEntries(active.map((f) => [f.key, []]));
    for (const s of skins) {
        if (q && !s.search.includes(q)) continue;
        if (state.ex && !s.ex) continue;
        if (state.own === 'owned' && !coll.owned.has(s.id)) continue;
        if (state.own === 'not-owned' && coll.owned.has(s.id)) continue;
        if (state.own === 'wanted' && !coll.wanted.has(s.id)) continue;
        let failed = null; let fails = 0;
        for (const f of active) {
            if (!passesFacet(f, s, state.sel[f.key])) { fails++; failed = f; if (fails > 1) break; }
        }
        if (!fails) results.push(s);
        else if (fails === 1) without[failed.key].push(s);
    }
    const counts = {};
    for (const f of facets) {
        const c = new Map();
        const pool = (!f.multi && without[f.key]) ? results.concat(without[f.key]) : results;
        for (const s of pool) for (const v of [].concat(f.get(s) ?? [])) c.set(v, (c.get(v) || 0) + 1);
        counts[f.key] = c;
    }
    results.sort(SORTERS[state.sort] || SORTERS.default);
    return { results, counts };
}

export function money(list) {
    const gems = list.reduce((sum, s) => sum + (s.price || 0), 0);
    return { gems, krw: Math.round(gems * KRW_PER_TRUCK / GEMS_PER_TRUCK / 100) * 100, truck: gems / GEMS_PER_TRUCK };
}

export function groupBy(list, mode) {
    const m = new Map();
    for (const s of list) {
        const k = mode === 'tag' ? (TAG_ORDER.find((t) => t !== 'X' && s.tags.includes(t)) || '기타') : s[mode];
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(s);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
}

export const parseCollection = (raw) => ({
    owned: new Set(raw && Array.isArray(raw.owned) ? raw.owned : []),
    wanted: new Set(raw && Array.isArray(raw.wanted) ? raw.wanted : []),
});
export const serializeCollection = (coll) => ({ owned: [...coll.owned], wanted: [...coll.wanted] });

export function toggleOwned(coll, id) {
    if (coll.owned.has(id)) coll.owned.delete(id);
    else { coll.owned.add(id); coll.wanted.delete(id); }
}
export function toggleWanted(coll, id) {
    if (coll.owned.has(id)) return false;
    if (coll.wanted.has(id)) coll.wanted.delete(id); else coll.wanted.add(id);
    return true;
}
export function buyAll(coll) {
    const n = coll.wanted.size;
    for (const id of coll.wanted) coll.owned.add(id);
    coll.wanted.clear();
    return n;
}

const LEGACY_PERIOD = { '한정': ['판매중', '지난 한정'], '상시': ['상시'] };

export function stateFromParams(params, facets) {
    const state = emptyState(facets);
    const pick = (key, value) => {
        const f = facets.find((x) => x.key === key);
        if (f?.values.includes(value)) state.sel[key].add(value);
    };
    state.q = params.get('search') || '';
    const sort = params.get('sort');
    if (SORTS.some(([v]) => v === sort)) state.sort = sort;
    const own = params.get('ownership');
    if (OWN_OPTIONS.some(([v]) => v === own)) state.own = own;
    state.ex = params.get('ex') === 'true';
    for (const f of facets) for (const v of params.getAll(f.key)) pick(f.key, v);
    for (const v of (params.get('rarities') || '').split(',')) pick('rarity', v);
    for (const v of LEGACY_PERIOD[params.get('period')] || []) pick('sale', v);
    return state;
}

export function paramsFromState(state) {
    const p = new URLSearchParams();
    if (state.q) p.set('search', state.q);
    for (const [key, set] of Object.entries(state.sel)) for (const v of set) p.append(key, v);
    if (state.own !== 'all') p.set('ownership', state.own);
    if (state.ex) p.set('ex', 'true');
    if (state.sort !== 'default') p.set('sort', state.sort);
    return p;
}
