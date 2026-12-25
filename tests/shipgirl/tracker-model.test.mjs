import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    createRoster, createFacets, normalizeFilter, sameFilter, filterAndCount, parseTerm, parseTerms,
    parseLists, toggleInList, computeScores, wallRank, WALL_METRICS,
} from '../../public/js/shipgirl/tracker-model.js';
import { toggleStep } from '../../public/js/shipgirl/tracker-investment.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../public/data/${p}`, import.meta.url), 'utf8'));
const maps = {
    nations: read('mapping/nationality_mapping.json'),
    types: read('mapping/ship_type_mapping.json'),
    attrs: read('mapping/attr_type_mapping.json'),
};
const roster = createRoster(read('ship_group_data.json'), maps);
const facets = createFacets(roster, maps);
const gidOf = (name) => roster.find((s) => s.name === name).gid;
const none = () => ({ mask: 0, rec: {} });
const run = (q, stateOf = none) => filterAndCount(roster, facets, { filter: {}, ...q }, stateOf);

test('no filter returns the whole roster in order', () => {
    assert.deepEqual(run({}).results, roster);
});

test('a full name pins one ship, partial text matches every name containing it', () => {
    const exact = parseTerm(' 라피 ', roster);
    assert.equal(exact.gid, gidOf('라피'));
    assert.deepEqual(run({ terms: [exact] }).results.map((s) => s.name), ['라피']);
    const loose = parseTerm('라', roster);
    assert.equal(loose.gid, undefined);
    assert.ok(run({ terms: [loose] }).results.length > 5);
    assert.equal(parseTerm('  ', roster), null);
});

test('names compare across roman numeral spellings, case and spaces', () => {
    assert.equal(parseTerm('라피II', roster).gid, gidOf('라피Ⅱ'));
    assert.equal(parseTerm('라피ii', roster).gid, gidOf('라피Ⅱ'));
    const spaced = roster.find((s) => s.name.includes(' '));
    assert.equal(parseTerm(spaced.name.replace(/\s/g, ''), roster).gid, spaced.gid);
});

test('a pasted list splits on commas, newlines and tabs but never on spaces', () => {
    const spaced = roster.find((s) => s.name.includes(' ')).name;
    const terms = parseTerms(`라피, ${spaced}\n벨파스트\t\t없는이름`, roster);
    assert.deepEqual(terms.map((t) => t.label), ['라피', spaced, '벨파스트', '없는이름']);
    assert.equal(run({ terms }).results.length, 3);
});

test('values in a facet are OR-ed, facets and the list scope are AND-ed', () => {
    const ur = run({ filter: { rarities: ['UR'] } }).results.length;
    const both = run({ filter: { rarities: ['UR', 'SSR'] } }).results.length;
    const nation = run({ filter: { rarities: ['UR', 'SSR'], nationalities: ['1'] } }).results;
    assert.ok(ur > 0 && both > ur && nation.length < both);
    assert.ok(nation.every((s) => s.nat === '1'));
    const ids = new Set([nation[0].gid, gidOf('라피')]);
    assert.deepEqual(run({ ids, filter: { rarities: ['UR', 'SSR'], nationalities: ['1'] } }).results, [nation[0]]);
});

test('counts say what picking a value would give', () => {
    const state = (gid) => ({ mask: Number(gid) % 2 ? 1 : 7, rec: Number(gid) % 3 ? {} : { skl: 2 } });
    const filter = { rarities: ['SSR'], skl: ['2'] };
    const { counts } = run({ filter }, state);
    for (const f of facets) {
        for (const o of f.options) {
            const alone = run({ filter: { ...filter, [f.key]: [o.value] } }, state).results.length;
            assert.equal(counts[f.key].get(o.value) || 0, alone, `${f.key}=${o.value}`);
        }
    }
});

test('filters saved before the rework still load', () => {
    const old = {
        rarities: ['UR', 'SSR', 'SR', 'R', 'N'], nationalities: ['1'], types: [], progress: 'all', getAttr: '1', levelAttr: 'all',
        fav: 'fav', retro: 'todo', spw: 'able', aff: ['1', '2'], skl: '3', memo: 'all',
    };
    assert.deepEqual(normalizeFilter(old, facets), {
        todo: ['ret'], skl: ['3'], aff: ['1', '2'], nationalities: ['1'], spw: ['able'], getAttr: ['1'],
    });
    assert.deepEqual(normalizeFilter('junk', facets), {});
    assert.deepEqual(normalizeFilter({ rarities: ['XX'], scope: 'a' }, facets), {});
    assert.ok(sameFilter(normalizeFilter({ aff: ['2', '1'] }, facets), normalizeFilter({ aff: ['1', '2'] }, facets)));
});

test('parseLists drops junk, trims names and keeps ids unique', () => {
    assert.deepEqual(parseLists(null), { lists: [], filters: [] });
    const out = parseLists({
        lists: [{ id: 'a', name: '  1함대 ', gids: ['101', 101, 'x', '102'] }, { id: 'a', name: '둘' }, { name: '' }, null, 5],
        filters: [{ id: 'f', name: 'SSR', f: { rarities: ['SSR'] } }, { id: 'g', name: 'bad', f: [] }],
    });
    assert.deepEqual(out.lists, [{ id: 'a', name: '1함대', gids: ['101', '102'] }, { id: 'a_', name: '둘', gids: [] }]);
    assert.deepEqual(out.filters, [{ id: 'f', name: 'SSR', f: { rarities: ['SSR'] } }, { id: 'g', name: 'bad', f: {} }]);
});

test('toggleInList fills a partly matching list, then empties it', () => {
    const list = { gids: ['1', '9'] };
    toggleInList(list, ['1', '2']);
    assert.deepEqual(list.gids, ['1', '9', '2']);
    toggleInList(list, ['1', '2']);
    assert.deepEqual(list.gids, ['9']);
});

test('scores: everything at mask 7 reaches the maximum, nothing is NaN', () => {
    const full = computeScores(roster, Object.fromEntries(roster.map((s) => [s.gid, 7])));
    assert.equal(full.total, full.max);
    assert.equal(full.owned, roster.length);
    assert.equal(Object.values(full.byNation).reduce((a, b) => a + b, 0), full.max);
    assert.equal(computeScores(roster, {}).total, 0);
});

test('요약 order: higher step first, 미획득 after owned at the same step', () => {
    const { skl, lv } = WALL_METRICS;
    assert.ok(wallRank(skl, 1, { skl: 3 }) < wallRank(skl, 1, {}));
    assert.ok(wallRank(skl, 1, {}) < wallRank(skl, 0, {}));
    assert.ok(wallRank(lv, 7, { cap: 5 }) < wallRank(lv, 7, { cap: 4 }));
});

test('toggleStep: each button toggles what it shows', () => {
    assert.deepEqual(toggleStep(0, 0, '120'), { mask: 7, cap: 4 });
    assert.deepEqual(toggleStep(0, 0, '125'), { mask: 7, cap: 5 });
    assert.deepEqual(toggleStep(7, 5, '125'), { mask: 7, cap: 4 });
    assert.deepEqual(toggleStep(7, 5, '120'), { mask: 5, cap: 0 });
    assert.deepEqual(toggleStep(7, 5, 'get'), { mask: 0, cap: 0 });
    assert.deepEqual(toggleStep(0, 0, 'upgrade'), { mask: 5, cap: 0 });
    // META / UR / 연구: Lv120 without 풀돌 survives every later step
    assert.deepEqual(toggleStep(7, 4, 'upgrade'), { mask: 3, cap: 4 });
    assert.deepEqual(toggleStep(3, 4, '125'), { mask: 3, cap: 5 });
    assert.deepEqual(toggleStep(3, 5, '125'), { mask: 3, cap: 4 });
});
