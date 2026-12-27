import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, calculateSalesCount, listMenus } from '../../public/js/island/island.restaurant.calc.js';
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

test('the menu table sorts a range by its middle, and a tie by total', () => {
    const stats = { main: 'A' };
    const item = (name, order_price, manage_influence) => ({ name, order_price, manage_influence });
    setup({
        salesCache: {}, costCache: { 1: { gold: 10 }, 2: { gold: 10 }, 3: { gold: 0 } },
        items: { 1: item('나', 110, 200), 2: item('가', 110, 100), 3: item('다', 400, 20) },
        shipgirl1Attr: stats, shipgirl2Attr: stats
    });
    const menus = [1, 2, 3, 4].map(id => ({ itemId: id, formulaId: id }));
    const names = (options) => listMenus(menus, { rank: 'silver', ...options }).map(row => row.itemName).join('');

    assert.equal(names({ sort: 'name', isDescending: false }), '가나다', 'an item without data has no row');
    const [first, second] = listMenus(menus, { rank: 'silver', sort: 'sales' });
    assert.ok(first.salesCount.min + first.salesCount.max > second.salesCount.min + second.salesCount.max);
    assert.equal(names({ sort: 'price' }), '다나가', '나 sells more often than 가 at the same price');
    assert.equal(names({ sort: 'price', isDescending: false }), '나가다', 'a tie does not turn around with the column');
});

test('quest unlock times are readable', () => {
    assert.equal(formatUnlockTime([[[2026, 5, 21], [0, 0, 0]], [[2026, 8, 20], [12, 0, 0]]]), '2026.05.21 ~ 2026.08.20');
    assert.equal(formatUnlockTime('always'), '상시');
});
