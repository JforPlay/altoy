import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rewardTotals, shortNumber } from '../../public/js/island/island.achievement.engine.js';

test('large numbers are written in 만', () => {
    assert.deepEqual([900, 5000, 15000, 445000, 50000000].map(shortNumber), ['900', '5,000', '1.5만', '44.5만', '5000만']);
});

test('a category total adds up its stages, without the furniture', () => {
    const award = (kind, icon, count) => ({ award: { kind, icon, count } });
    const totals = rewardTotals([
        { stages: [award('furniture', 'tree', 3), award('item', 'gold', 10)] },
        { stages: [award('item', 'gold', 5), award('invitation', 'ship', 1)] }
    ]);
    assert.deepEqual(totals.map(({ icon, count }) => [icon, count]), [['gold', 15], ['ship', 1]]);
});

test('every achievement is in a category and has six stages, which is what a row has room for', () => {
    const { groups, series } = JSON.parse(fs.readFileSync('public/data/island/achievements.json', 'utf8'));
    const ids = new Set(groups.map(({ id }) => id));
    assert.deepEqual(series.filter(({ group, stages }) => !ids.has(group) || stages.length !== 6).map(({ id }) => id), []);
});
