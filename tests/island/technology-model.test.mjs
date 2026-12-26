import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    TECH_CATEGORIES, NODE, indexTechs, missingBefore, techStatus, filterTechs, resourceTotals, layoutTree
} from '../../public/js/island/island.technology.model.js';

const data = JSON.parse(readFileSync(new URL('../../public/data/island/technology.json', import.meta.url), 'utf8'));
const all = [...indexTechs(data).values()];

const small = indexTechs({
    1: { id: 1, tech_belong: 1, tech_name: 'root', tech_desc: '', axis: [1, 1], sys_unlock: [], formula_id: { cost: [[1, 100]] } },
    2: { id: 2, tech_belong: 1, tech_name: 'middle', tech_desc: '', axis: [4, 3], sys_unlock: [[3, 1], [1, 500]], formula_id: { cost: [[1, 200], [9, 3]] } },
    3: { id: 3, tech_belong: 2, tech_name: 'end', tech_desc: 'wood', axis: [6, 3], sys_unlock: [[3, 2]], formula_id: { cost: [[9, 4]] } }
});

test('the committed techs: known categories and unlock types, and no two share a place in the tree', () => {
    assert.deepEqual(all.filter(tech => !TECH_CATEGORIES[tech.tech_belong]), []);
    const types = new Set(all.flatMap(tech => tech.sys_unlock || []).map(([type]) => type));
    assert.deepEqual([...types].sort(), [1, 3], 'a new unlock type needs indexTechs');
    for (const id of Object.keys(TECH_CATEGORIES)) {
        const { nodes } = layoutTree(filterTechs(all, { category: id }));
        assert.equal(new Set(nodes.map(({ x, y }) => `${x},${y}`)).size, nodes.length, TECH_CATEGORIES[id]);
    }
});

test('what comes first is found at any depth, and stops at what is finished', () => {
    assert.deepEqual(missingBefore(small.get(3), small, {}).sort(), [1, 2]);
    assert.deepEqual(missingBefore(small.get(3), small, { 1: true }), [2]);
    assert.deepEqual(small.get(1).leadsTo, [2]);
    assert.deepEqual(small.get(2).quests, [500]);
});

test('status: a quest does not lock, an unfinished tech does', () => {
    const status = (id, done) => techStatus(small.get(id), done);
    assert.deepEqual([status(1, {}), status(2, {}), status(2, { 1: true }), status(2, { 2: true })], ['open', 'locked', 'open', 'done']);
});

test('filters combine', () => {
    const ids = (options) => filterTechs([...small.values()], options).map(tech => tech.id);
    assert.deepEqual(ids({ status: 'open', done: { 1: true } }), [2]);
    assert.deepEqual(ids({ status: 'todo', done: { 1: true } }), [2, 3]);
    assert.deepEqual(ids({ category: '2', query: ' WOOD ' }), [3]);
});

test('resources split between finished and remaining', () => {
    const techs = [...small.values()];
    assert.deepEqual(resourceTotals(techs, { 1: true }), [['1', 200], ['9', 7]]);
    assert.deepEqual(resourceTotals(techs, { 1: true }, true), [['1', 100]]);
});

test('the tree drops empty columns and rows, and a line runs along the row it enters', () => {
    const { nodes, lines, width } = layoutTree(filterTechs([...small.values()], { category: '1' }));
    const step = NODE.width + NODE.gapX;
    assert.deepEqual(nodes.map(({ x, y }) => [x, y]), [[0, 0], [step, NODE.height + NODE.gapY]]);
    assert.equal(width, step + NODE.width);
    assert.equal(lines[0].path, `M${NODE.width} 24H${NODE.width + 20}V86H${step}`);
});
