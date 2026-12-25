import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spSkillUpgradePairs, applySPSkillUpgrade } from '../../public/js/simulators/fleet-sim.skills.js';

const WEAPON = { id: 12345, levels: new Array(11).fill({ v1: 1, v2: 1 }), skill_upgrade: [[19300, 1019300]] };
const getById = (id) => (Number(id) === 12345 ? WEAPON : null);

test('the pair is granted only at MAX enhancement', () => {
    assert.deepEqual(spSkillUpgradePairs({ id: 12345, level: 10 }, getById), [[19300, 1019300]]);
    assert.deepEqual(spSkillUpgradePairs({ id: 12345, level: 9 }, getById), []);
    assert.deepEqual(spSkillUpgradePairs({ id: 12345, level: 0 }, getById), []);
});

test('no weapon, an unknown weapon, or one with no pair grants nothing', () => {
    assert.deepEqual(spSkillUpgradePairs(null, getById), []);
    assert.deepEqual(spSkillUpgradePairs({ id: 999, level: 10 }, getById), []);
    assert.deepEqual(spSkillUpgradePairs({ id: 12345, level: 10 }, () => ({ levels: [{}], skill_upgrade: [] })), []);
});

test('swaps a live id for its upgraded rung', () => {
    const out = applySPSkillUpgrade(['19300', '11000'], [[19300, 1019300]], () => true);
    assert.deepEqual(out, ['1019300', '11000']);
});

test('keeps the base rung when the successor has no record in THIS table', () => {
    assert.deepEqual(applySPSkillUpgrade(['19300'], [[19300, 1018300]], () => false), ['19300']);
    const hasRecord = (id) => id === '1019300';
    assert.deepEqual(
        applySPSkillUpgrade(['19300', '18300'], [[19300, 1019300], [18300, 1018300]], hasRecord),
        ['1019300', '18300'],
    );
});

test('a zeroed source is skipped — that is the base record\'s useless copy', () => {
    assert.deepEqual(applySPSkillUpgrade(['19300'], [[0, 1019300]], () => true), ['19300']);
});

test('no pairs returns the input array untouched', () => {
    const ids = ['19300'];
    assert.equal(applySPSkillUpgrade(ids, [], () => true), ids);
    assert.equal(applySPSkillUpgrade(ids, null, () => true), ids);
});

test('every shipped skill_upgrade pair names a source', async () => {
    const url = new URL('../../public/data/sim/spweapon_data.json', import.meta.url);
    const { weapons } = JSON.parse(await readFile(url, 'utf8'));
    const pairs = Object.values(weapons).flatMap((w) => w.skill_upgrade || []);
    assert.ok(pairs.length > 200, `expected the full roster of pairs, got ${pairs.length}`);
    assert.deepEqual(pairs.filter((p) => !p[0]), []);
});
