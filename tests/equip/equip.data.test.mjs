import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, normalizeSPWeapons, getVisibleLevelCount } from '../../public/js/equip/equip.data.js';

test('특수 장비 carry the stat keys the list sorts by', () => {
    setup({ spWeaponData: { weapons: { 1: {
        name: '검', type: 1, rarity: 4, attr_1: 'cannon', attr_2: 'hit', levels: [{ v1: 1, v2: 1 }, { v1: 9, v2: 5 }],
    } } } });
    const [weapon] = normalizeSPWeapons();
    assert.deepEqual(weapon.max_attrs.map(({ key, value }) => [key, value]), [['cannon', 9], ['hit', 5]]);
});

test('levels past the enhance cap of the rarity are not shown', () => {
    assert.equal(getVisibleLevelCount({ rarity: 3, levels: Array(8).fill({}) }), 7);
});
