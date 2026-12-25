import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, calculateSalesCount } from '../../public/js/island/island.restaurant.calc.js';
import { formatUnlockTime } from '../../public/js/island/island.season-map.js';

const makeState = (selectedRank) => ({
    selectedRank,
    salesCache: {},
    items: { 1: { manage_influence: 60, sub_attribute: [2, 50] } },
    shipgirl1Attr: { main: 'A', 2: 'A' },
    shipgirl2Attr: { main: 'A', 2: 'A' },
});

test('a rank row does not depend on the rank selected on the page', () => {
    const base = (selected) => { setup(makeState(selected)); return calculateSalesCount(1, 'gold').base; };
    assert.equal(base('silver'), base('gold'));
});

test('the event bonus raises sales, and an unknown event adds nothing', () => {
    const base = (events) => { setup(makeState('gold')); return calculateSalesCount(1, 'gold', events).base; };
    assert.ok(base(['food_review']) > base([]));
    assert.equal(base(['nope']), base([]));
});

test('quest unlock times are readable', () => {
    assert.equal(formatUnlockTime([[[2026, 5, 21], [0, 0, 0]], [[2026, 8, 20], [12, 0, 0]]]), '2026.05.21 ~ 2026.08.20');
    assert.equal(formatUnlockTime('always'), '상시');
});
