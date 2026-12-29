import test from 'node:test';
import assert from 'node:assert/strict';
import {
    critLabel,
    damageByKind, requiredDps, verdictOf, excludedItems, kindBarHTML, buildPanelHTML,
} from '../../public/js/simulators/fleet-sim.result.js';

const row = (over) => ({ label: '주포', dps: 100, hitRate: 0.8, cadence: null, excluded: false, ...over });

test('DPS splits into 장비 / 탄막 / 지속 피해, and an out-of-range row counts for none', () => {
    assert.deepEqual(damageByKind([
        row({}),
        row({ dps: 40, cadence: '20초마다' }),
        row({ dps: 7, cadence: '3초마다', hitRate: null }),
        row({ dps: 999, excluded: true }),
    ]), { equip: 100, barrage: 40, dot: 7 });
    assert.deepEqual(damageByKind(undefined), { equip: 0, barrage: 0, dot: 0 });
});

test('required DPS is 내구 over the firing window, not the full limit', () => {
    assert.equal(requiredDps(1_600_000, 80), 1_600_000 / 78);
    assert.equal(requiredDps(0, 80), null);
});

test('a near miss never reads as a full bar', () => {
    const v = verdictOf({ total: 999, target: { hp: 1000 }, clearCheck: { clears: false, ttkSeconds: Infinity, hpRemaining: 1 } }, 80);
    assert.equal(v.pct, 99);
    assert.equal(v.text, '80초 내 미클리어');
    const ok = verdictOf({ total: 1000, target: { hp: 1000 }, clearCheck: { clears: true, ttkSeconds: 41.26, hpRemaining: 0 } }, 80);
    assert.equal(ok.pct, 100);
    assert.equal(ok.text, '41.3초에 클리어');
    assert.equal(verdictOf({ total: 1, target: {}, clearCheck: null }, 80), null);
});

test('excluded items name the boss gap once and each ship that lost something', () => {
    const items = excludedItems({
        target: { unmodeledBuffs: 2 },
        perShip: [{ ref: 1, perWeapon: [row({ excluded: true })], inactiveBarrages: 1 }, { ref: 2, perWeapon: [row({})] }],
    }, (ref) => `S${ref}`);
    assert.deepEqual(items, ['조건부로 발동하는 보스 스킬 2개', 'S1 · 발동하지 않는 탄막 1개, 사거리 밖 무기']);
});

test('치명 is one figure, or a range once a bonus reaches only some weapons', () => {
    assert.equal(critLabel([row({ critRate: 0.31 }), row({ critRate: 0.31 }), row({ critRate: null })]), '치명 31%');
    assert.equal(critLabel([row({ critRate: 1 }), row({ critRate: 0.31 })]), '치명 31~100%');
    assert.equal(critLabel([row({ critRate: null })]), '');
});

test('a ship with no result still gets a labelled, empty bar', () => {
    assert.match(kindBarHTML(null, 0), /aria-label="피해 없음"/);
});

test('names are escaped on their way into the panel', () => {
    const html = buildPanelHTML({
        result: { total: 1, dps: 1, window: 78, target: { hp: 10 }, clearCheck: null, perShip: [{ ref: 1, dps: 1, total: 1, oneShotExpected: 1, perWeapon: [] }] },
        compare: [], limit: 80, bossName: '<b>x</b>', bossPortrait: '', tiers: [], activeTier: null,
        shipInfo: () => ({ name: '<img src=x>', portrait: 'a"b' }),
    });
    assert.doesNotMatch(html, /<b>x|<img src=x>|a"b/);
});
