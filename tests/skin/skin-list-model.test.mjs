/**
 * skin-list-model.test.mjs
 * The skin list's DOM-free model (public/js/skin/skin.list.model.js): 판매 상태
 * buckets, disjunctive facet counts, multi-facet AND, sorting, collection
 * transitions, and URL round-trips including pre-rework links.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTRIBUTES } from '../../scripts/skin-attributes.mjs';
import {
    FACETS, saleOf, enrich, createFacets, emptyState, filterAndCount, money, groupBy,
    parseCollection, toggleOwned, toggleWanted, buyAll, stateFromParams, paramsFromState, parseQuick, QUICK_DEFAULT,
} from '../../public/js/skin/skin.list.model.js';

const TODAY = new Date(2026, 11, 9);

const row = (id, over = {}) => ({
    '클뜯 id': id, '함순이 이름': `함순이${id}`, '한글 함순이 + 스킨 이름': `함순이${id} 스킨${id}`,
    '스킨 타입 - 한글': null, '스킨 태그': 'X', '진영': '유니온', '레어도': 'SSR', '재화': 0, '기간': '', ...over,
});
const RAW = [
    row(101, { '기간': '한정 ~2026/12/20', '레어도': 'UR', '재화': 1200, '스킨 태그': 'L2D, 배경' }),
    row(102, { '기간': '한정 ~2025/01/01', '레어도': 'SSR', '재화': 900, '스킨 태그': 'L2D', '스킨 타입 - 한글': '수영복' }),
    row(103, { '기간': '상시', '레어도': 'SR', '재화': 600, '진영': '로열' }),
    row(104, { '레어도': 'SSR', '스킨 태그': '배경, 12' }),
];
const LABELS = { 101: { checked: true, beastFeatures: ['동물귀', '꼬리'] }, 102: { beastFeatures: ['동물귀'] } };
const DATES = { 101: '2026-11-01', 102: '<2019-01-30', 104: '2023-05-05' };
const SKINS = RAW.map((r, i) => enrich(r, i, LABELS, DATES, TODAY));
const FACETS_LIVE = createFacets(SKINS);
const ids = (list) => list.map((s) => s.id);
const run = (over = {}, coll = parseCollection(null)) => {
    const state = { ...emptyState(FACETS_LIVE), ...over };
    if (over.sel) state.sel = { ...emptyState(FACETS_LIVE).sel, ...over.sel };
    return filterAndCount(SKINS, FACETS_LIVE, state, coll);
};

test('saleOf buckets 기간 against today', () => {
    assert.deepEqual(saleOf('', TODAY), { sale: '기타', isSold: false });
    assert.deepEqual(saleOf('상시', TODAY), { sale: '상시', isSold: true });
    assert.equal(saleOf('한정 ~2026/12/09', TODAY).sale, '판매중'); // ends today = still on sale
    assert.equal(saleOf('한정 ~2026/12/08', TODAY).sale, '지난 한정');
    assert.deepEqual(saleOf('콜라보 ~2027/01/01', TODAY), { sale: '기타', isSold: true });
});

test('enrich drops unknown tags and the curator flag, keeps sort keys', () => {
    assert.deepEqual(SKINS[3].tags, ['배경']); // '12' is junk in the source
    assert.equal('checked' in SKINS[0].labels, false);
    assert.equal(SKINS[0].skinName, '스킨101');
    assert.equal(SKINS[0].rerunKey, '2026-12-20');
    assert.equal(SKINS[2].type, '기본');
    assert.ok(SKINS[1].search.includes('수영복'), 'type is searchable');
});

test('single-valued facets OR within; counts stay disjunctive', () => {
    const { results, counts } = run({ sel: { rarity: new Set(['UR', 'SR']) } });
    assert.deepEqual(ids(results), [101, 103]);
    // the rarity facet still counts its unpicked values
    assert.equal(counts.rarity.get('SSR'), 2);
});

test('multi-valued facets AND within', () => {
    assert.deepEqual(ids(run({ sel: { tag: new Set(['L2D', '배경']) } }).results), [101]);
    assert.deepEqual(ids(run({ sel: { beastFeatures: new Set(['동물귀']) } }).results), [101, 102]);
    assert.deepEqual(ids(run({ sel: { beastFeatures: new Set(['동물귀', '꼬리']) } }).results), [101]);
});

test('search ignores spaces and case; ownership filters read the collection', () => {
    assert.deepEqual(ids(run({ q: '스킨 103' }).results), [103]);
    const coll = parseCollection({ owned: [103], wanted: [101] });
    assert.deepEqual(ids(run({ own: 'owned' }, coll).results), [103]);
    assert.deepEqual(ids(run({ own: 'wanted' }, coll).results), [101]);
    assert.deepEqual(ids(run({ own: 'not-owned' }, coll).results), [101, 102, 104]);
});

test('sorts: default by 판매 상태, dates put missing last both ways', () => {
    assert.deepEqual(ids(run().results), [101, 102, 103, 104]);
    assert.deepEqual(ids(run({ sort: 'release-desc' }).results), [101, 104, 102, 103]);
    assert.deepEqual(ids(run({ sort: 'release-asc' }).results), [102, 104, 101, 103]);
    assert.deepEqual(ids(run({ sort: 'rerun-asc' }).results), [102, 101, 103, 104]);
    assert.deepEqual(ids(run({ sort: 'price-asc' }).results), [103, 102, 101, 104]);
});

test('money and 옷장 grouping', () => {
    assert.deepEqual(money(SKINS.slice(0, 2)), { gems: 2100, krw: 25700, truck: 2100 / 9900 });
    assert.deepEqual(groupBy(SKINS, 'tag').map(([k, l]) => [k, l.length]), [['L2D', 2], ['기타', 1], ['배경', 1]]);
});

test('collection transitions keep owned and wanted disjoint', () => {
    const coll = parseCollection({ owned: [1], wanted: [2, 3], junk: true });
    assert.equal(toggleWanted(coll, 1), false);
    toggleOwned(coll, 2);
    assert.deepEqual([...coll.owned], [1, 2]);
    assert.deepEqual([...coll.wanted], [3]);
    assert.equal(buyAll(coll), 1);
    assert.deepEqual([...coll.owned], [1, 2, 3]);
    assert.deepEqual(parseCollection('garbage'), { owned: new Set(), wanted: new Set() });
});

test('URL round-trip, and pre-rework links still apply', () => {
    const state = emptyState(FACETS_LIVE);
    state.q = '스킨'; state.sort = 'rerun-desc'; state.own = 'owned'; state.ex = true;
    state.sel.rarity.add('UR').add('SSR');
    state.sel.beastFeatures.add('꼬리');
    const back = stateFromParams(paramsFromState(state), FACETS_LIVE);
    assert.deepEqual(back, state);

    const legacy = stateFromParams(new URLSearchParams('rarities=UR,SSR,BOGUS&period=한정&type=수영복&tag=L2D&sort=nope'), FACETS_LIVE);
    assert.deepEqual([...legacy.sel.rarity], ['UR', 'SSR']);
    assert.deepEqual([...legacy.sel.sale], ['판매중', '지난 한정']);
    assert.deepEqual([...legacy.sel.type], ['수영복']);
    assert.deepEqual([...legacy.sel.tag], ['L2D']);
    assert.equal(legacy.sort, 'default');
});

test('look facets match the label vocabulary in scripts/skin-attributes.mjs', () => {
    for (const attr of ATTRIBUTES) {
        const f = FACETS.find((x) => x.key === attr.key);
        assert.ok(f, `no facet for ${attr.key}`);
        assert.equal(!!f.multi, attr.multi, `${attr.key} multi`);
        assert.deepEqual([...f.order].sort(), [...attr.values].sort(), `${attr.key} values`);
    }
});

test('빠른 필터: defaults until edited, stored list kept, stale or junk pairs dropped', () => {
    const live = (pairs) => pairs.filter(([k, v]) => FACETS_LIVE.find((f) => f.key === k).values.includes(v));
    assert.deepEqual(parseQuick(null, FACETS_LIVE), live(QUICK_DEFAULT));
    assert.deepEqual(parseQuick('not json', FACETS_LIVE), live(QUICK_DEFAULT));
    assert.deepEqual(parseQuick('[]', FACETS_LIVE), []);
    assert.deepEqual(parseQuick(JSON.stringify([['rarity', 'UR'], ['rarity', 'UR'], ['rarity', 'EX'], ['nope', 'x'], 'junk', ['faction', '로열', 9]]), FACETS_LIVE),
        [['rarity', 'UR'], ['faction', '로열']]);
});
