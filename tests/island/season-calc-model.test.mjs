import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toCount, openSeason, seasonRewards, materialPoints, listItems } from '../../public/js/island/island.season-calc.model.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../../public/data/island/${name}.json`, import.meta.url), 'utf8'));
const items = read('island_item_data_template');
const seasons = read('island_season');
const newest = seasons[Math.max(...Object.keys(seasons).filter(key => /^\d+$/.test(key)).map(Number))];

test('every reward of the newest season has a name, a picture and a rising target', () => {
    const rewards = seasonRewards(newest, items);
    assert.equal(rewards.length, newest.target.length);
    assert.deepEqual(rewards.map((reward, i) => (reward.icon ? null : newest.ptaward_display[i].slice(0, 2).join(':'))).filter(Boolean), [],
        'add these rewards to OTHER_REWARDS (island.quest.model.js)');
    assert.ok(rewards.every((reward, i) => i === 0 || reward.target > rewards[i - 1].target));
    assert.deepEqual(rewards.flatMap((reward, i) => (reward.isFeatured ? [i + 1] : [])), newest.ptaward_highvalue);
});

test('the live season opens, and the newest one when none is live', () => {
    assert.equal(openSeason(seasons, Date.parse('2026-06-01T00:00:00Z')).id, 3);
    assert.equal(openSeason(seasons, Date.parse('2099-01-01T00:00:00Z')).id, newest.id);
});

test('a quantity is digits only', () => {
    assert.deepEqual(['12', '1a20', '-5', '', '0', '1e3'].map(toCount), [12, 120, 5, 0, 0, 13]);
});

test('points count only known items that give points', () => {
    const table = { 1: { pt_num: 10 }, 2: { pt_num: 0 } };
    assert.equal(materialPoints({ 1: 3, 2: 5, 99: 7 }, table), 30);
});

test('list: filters combine, and an item without a recipe stays last in both 순수익 orders', () => {
    const list = [
        { id: 1, name: '매화', pt_num: 72, category: 'none', isCurrentSeason: true, gain: null },
        { id: 2, name: '매화 향낭', pt_num: 270, category: '6', isCurrentSeason: true, gain: 54 },
        { id: 3, name: '식기', pt_num: 380, category: '6', isCurrentSeason: false, gain: -2 }
    ];
    const ids = (options) => listItems(list, options).map(item => item.id);
    assert.deepEqual(ids(), [3, 2, 1]);
    assert.deepEqual(ids({ sort: 'gain' }), [2, 3, 1]);
    assert.deepEqual(ids({ sort: 'gain', isDescending: false }), [3, 2, 1]);
    assert.deepEqual(ids({ category: '6', query: ' 향낭 ' }), [2]);
    assert.deepEqual(ids({ category: 'season', sort: 'name', isDescending: false }), [1, 2]);
    assert.deepEqual(ids({ category: 'entered', quantities: { 3: 4 } }), [3]);
});
