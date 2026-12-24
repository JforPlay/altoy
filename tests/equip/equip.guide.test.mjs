import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GROUPS, SHIPS, sourceKeys, tagKeys, pickMatches } from '../../public/js/equip/equip.guide.model.js';

const readJson = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const { categories } = readJson('src/data/equip_guide.json');
const equipIds = new Set(readJson('public/data/equip/equip_data_lite.json').map(e => e.id));

test('equip_guide.json: every pick joins an equip and uses known keys', () => {
    assert.equal(new Set(categories.map(c => c.key)).size, categories.length, 'duplicate category key');
    for (const category of categories) {
        assert.ok(category.ships.length && category.ships.every(s => SHIPS.some(x => x.key === s)), category.key);
        const ids = category.picks.map(p => p.id);
        assert.equal(new Set(ids).size, ids.length, `${category.key}: duplicate pick`);
        for (const pick of category.picks) {
            const label = `${category.key}/${pick.alias}`;
            assert.ok(equipIds.has(pick.id), `${label}: unknown equip ${pick.id}`);
            assert.ok(!pick.upgrade || equipIds.has(pick.upgrade.id), `${label}: unknown upgrade`);
            assert.ok(GROUPS.some(g => g.key === pick.group), `${label}: unknown group ${pick.group}`);
            assert.ok(sourceKeys(pick.source).length, `${label}: source "${pick.source}" matches no filter`);
            assert.ok(pick.notes.length, `${label}: no notes`);
        }
    }
});

test('sourceKeys: shared boxes count as every box, combined sources keep each part', () => {
    assert.deepEqual(sourceKeys('모든 상자'), ['lockheed', 'vickers', 'zao', 'krupp']);
    assert.deepEqual(sourceKeys('크록히드 상자 · 2-4 클리어 보상'), ['lockheed', 'stage']);
    assert.deepEqual(sourceKeys('연구 부산물'), ['research']);
});

test('tagKeys: 국밥/럭키드랍 are exclusive and belong to the staple group only', () => {
    assert.deepEqual(tagKeys({ group: 'staple' }), ['easy']);
    assert.deepEqual(tagKeys({ group: 'staple', lucky: true }), ['lucky']);
    assert.deepEqual(tagKeys({ group: 'goal' }), []);
});

test('pickMatches: empty filter passes, set filters combine with AND', () => {
    const pick = { ships: ['cv'], tags: ['lucky'], sources: ['vickers'] };
    assert.ok(pickMatches(pick, { ship: '', tag: '', source: '' }));
    assert.ok(pickMatches(pick, { ship: 'cv', tag: 'lucky', source: 'vickers' }));
    assert.ok(!pickMatches(pick, { ship: 'cv', tag: 'lucky', source: 'krupp' }));
    assert.ok(!pickMatches(pick, { ship: 'bb', tag: '', source: '' }));
});
