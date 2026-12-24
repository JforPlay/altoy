/**
 * equip.guide.model.js
 * DOM-free vocabulary + filter rules of the 뉴비 장비 가이드. Imported by the Astro
 * page at build time (to render) and by equip.guide.js in the browser (to filter),
 * so the two can never disagree about a key.
 */

/** Recommendation groups, in display order. `key` matches picks[].group in equip_guide.json. */
export const GROUPS = [
    { key: 'staple', name: '뉴비 국밥템', hint: '이것부터 챙기기' },
    { key: 'temp', name: '거쳐가기용 대체템', hint: '국밥템이 없을 때' },
    { key: 'goal', name: '나중 목표', hint: '연구로 챙기기' },
    { key: 'keep', name: '킵 / 특수 용도', hint: '갈지 말고 놔두기' },
];

export const SHIPS = [
    { key: 'bb', name: '전함' },
    { key: 'cv', name: '항모' },
    { key: 'vanguard', name: '전열' },
];

export const TAGS = [
    { key: 'easy', name: '국밥', hint: '구하기 쉬움' },
    { key: 'lucky', name: '럭키드랍', hint: '나오면 바로 쓰기' },
];

/** `match` is looked up in a pick's display `source` text — see sourceKeys. */
export const SOURCES = [
    { key: 'lockheed', name: '크록히드 상자 (이글 유니온)', match: '크록히드' },
    { key: 'vickers', name: '비스커 상자 (로열 네이비)', match: '비스커' },
    { key: 'zao', name: '자오중공 상자 (사쿠라 엠파이어)', match: '자오중공' },
    { key: 'krupp', name: '크라프 상자 (메탈 블러드)', match: '크라프' },
    { key: 'research', name: '연구', match: '연구' },
    { key: 'stage', name: '해역 클리어 보상', match: '클리어 보상' },
];
const BOX_KEYS = ['lockheed', 'vickers', 'zao', 'krupp'];

/** Filter keys for a pick's `source` text; "모든 상자" counts as every box. */
export function sourceKeys(source) {
    const keys = SOURCES.filter(s => source.includes(s.match)).map(s => s.key);
    return source.includes('모든 상자') ? [...BOX_KEYS, ...keys] : keys;
}

/** Tag keys of a pick. Only 국밥템 picks are easy/lucky — the other groups carry no tag. */
export function tagKeys(pick) {
    if (pick.group !== 'staple') return [];
    return [pick.lucky ? 'lucky' : 'easy'];
}

/**
 * Does a pick pass the filter? An empty filter value means "any".
 * @param {{ships: string[], tags: string[], sources: string[]}} pick
 * @param {{ship: string, tag: string, source: string}} filter
 */
export function pickMatches(pick, { ship, tag, source }) {
    return (!ship || pick.ships.includes(ship))
        && (!tag || pick.tags.includes(tag))
        && (!source || pick.sources.includes(source));
}
