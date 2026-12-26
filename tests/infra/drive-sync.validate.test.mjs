import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSyncedValue, VALUE_KINDS, MAX_VALUE_BYTES } from '../../public/js/sync/drive-sync.validate.js';
import { summarize } from '../../public/js/sync/drive-sync.summary.js';
import { SYNCED_KEYS } from '../../public/js/utils.js';

test('every SYNCED_KEYS key has a VALUE_KINDS entry, and vice versa', () => {
    const kindKeys = new Set(Object.keys(VALUE_KINDS));
    const missing = [...SYNCED_KEYS].filter(k => !kindKeys.has(k));
    const stale = [...kindKeys].filter(k => !SYNCED_KEYS.has(k));
    assert.deepEqual(missing, [], 'synced keys without a validator entry (add to VALUE_KINDS)');
    assert.deepEqual(stale, [], 'validator entries for keys no longer synced (remove from VALUE_KINDS)');
});

test('real-shaped values pass validation', () => {
    assert.ok(validateSyncedValue('shipgirlTrackerProgress', '{"101031":3,"107061":1}'));
    assert.ok(validateSyncedValue('bgm-misc-player', '{"v":1,"d":{"queue":["a"],"repeat":false}}'));
    assert.ok(validateSyncedValue('shipgirlInvestment', '{"v":1,"d":{"10102":{"cap":3,"fav":1,"memo":"메모"}}}'));
    assert.ok(validateSyncedValue('researchTrackerPinned', '["gid1","gid2"]'));
    assert.ok(validateSyncedValue('skinCollection', '["skin1"]'));
    assert.ok(validateSyncedValue('skinCollection', '{"items":["skin1"]}'));
    assert.ok(validateSyncedValue('shipgirlTrackerSelectedGoal', '시리우스'));
    assert.ok(validateSyncedValue('island-restaurant-rank', 'S'));
    assert.ok(validateSyncedValue('island-season-owned-points', '12500'));
    assert.ok(validateSyncedValue('island-restaurant-shipgirl1', '"공격"'));
});

test('wrong root shape or broken JSON is rejected', () => {
    assert.equal(validateSyncedValue('shipgirlTrackerProgress', '["not","a","map"]'), false);
    assert.equal(validateSyncedValue('shipgirlInvestment', '["not","a","map"]'), false);
    assert.equal(validateSyncedValue('shipgirlTrackerProgress', 'not json'), false);
    assert.equal(validateSyncedValue('shipgirlTrackerProgress', 'null'), false);
    assert.equal(validateSyncedValue('researchTrackerPinned', '{"not":"array"}'), false);
    assert.equal(validateSyncedValue('skinCollection', '"just a string"'), false);
    assert.equal(validateSyncedValue('island-season-owned-points', 'abc'), false);
    assert.equal(validateSyncedValue('island-season-owned-points', ''), false);
    assert.equal(validateSyncedValue('island-restaurant-shipgirl1', '{broken'), false);
});

test('non-strings and oversized values are rejected for any key', () => {
    assert.equal(validateSyncedValue('shipgirlTrackerProgress', { a: 1 }), false);
    assert.equal(validateSyncedValue('shipgirlTrackerProgress', null), false);
    assert.equal(validateSyncedValue('island-restaurant-rank', 'x'.repeat(MAX_VALUE_BYTES + 1)), false);
});

test('a synced key with no validator entry is accepted (size-capped only)', () => {
    assert.ok(validateSyncedValue('some-future-synced-key', 'anything'));
    assert.equal(validateSyncedValue('some-future-synced-key', 'x'.repeat(MAX_VALUE_BYTES + 1)), false);
});

test('육성트래커 lists sync and summarize', () => {
    const raw = '{"v":1,"d":{"lists":[{"id":"a","name":"1함대","gids":["10102"]}],"filters":[]}}';
    assert.ok(validateSyncedValue('shipgirlTrackerLists', raw));
    assert.deepEqual(summarize({ shipgirlTrackerLists: raw }), ['함순이 목록 1개']);
    assert.deepEqual(summarize({ shipgirlTrackerLists: '{"v":1,"d":{"lists":[],"filters":[]}}' }), []);
});

test('아일랜드 기술 checks sync in the shape the tab saves', () => {
    const raw = '{"100001":true,"100002":false,"210101":true}';
    assert.ok(validateSyncedValue('island-tech-completion', raw));
    assert.deepEqual(summarize({ 'island-tech-completion': raw }), ['기술 2개 완료']);
    assert.deepEqual(summarize({ 'island-tech-completion': '{}' }), []);
});

test('한해 돌아보기 picks sync and summarize across years', () => {
    assert.ok(SYNCED_KEYS.has('recapPicks'));
    assert.ok(validateSyncedValue('recapPicks', '{"v":1,"d":{"2026":["U03"]}}'));
    assert.equal(validateSyncedValue('recapPicks', '["U03"]'), false);
    assert.deepEqual(summarize({ recapPicks: '{"v":1,"d":{"2026":["U03","L02"],"2027":["U01"]}}' }), ['한해 돌아보기 선택 3개']);
    assert.deepEqual(summarize({ recapPicks: '{"v":1,"d":{}}' }), []);
});
