/** 순수익: gathered ingredients cost their points, and the season calculator reads the 자원 tab's own figures. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= globalThis;
globalThis.document ??= { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
const engine = await import('../../public/js/island/island.engine.js');
const { setup: setupTree } = await import('../../public/js/island/island.resource.tree.js');
const { setup, autoFigures, gatherRecipeData } = await import('../../public/js/island/island.resource.render.js');

const items = { 1: { name: 'gold' }, 10: { name: 'gathered', pt_num: 72 }, 11: { name: 'sachet', pt_num: 270 }, 12: { name: 'seed' }, 13: { name: 'crop', pt_num: 5 } };
const recipes = {
    1: [{ id: 900, item_id: 13, workload: 600, commission_cost: [[10, 8]], commission_product: [[13, 8]], cost: [[12, 1]], drop_display: [[13, 8]] }],
    6: [{ id: 901, item_id: 11, workload: 600, commission_cost: [[10, 3]], commission_product: [[11, 1]] }]
};
engine.getSharedData().items = items;
const state = {
    recipes, items, menuRecipeIds: new Set(), shopPurchaseData: { 12: [1, 120, 1] },
    ...engine.buildRecipeIndices(recipes), dependencyGraph: engine.buildDependencyGraph(recipes)
};
setupTree(state);
setup(state);

test('an ingredient that is only gathered still costs its points', () => {
    assert.equal(autoFigures(recipes[6][0]).auto.netGain, 270 - 3 * 72);
});

test('a crop opened from the 시즌템 list keeps its hand-grown figures', () => {
    const from = (selectedCategory) => { state.selectedCategory = selectedCategory; return gatherRecipeData(recipes[1][0]); };
    assert.equal(from('1').manual.costPerItem, 15);
    assert.deepEqual(from('시즌템'), from('1'));
});
