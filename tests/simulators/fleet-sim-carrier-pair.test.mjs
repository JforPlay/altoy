/** What 요크타운Ⅱ does for the carriers beside her: shorter reloads (16230), and the mark 렉싱턴Ⅱ's bonus asks for (16210). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from './real-fleet.mjs';
import { _cutByLaunches, simulateFleetDamage } from '../../public/js/simulators/fleet-sim.damage.js';
import { calculateReloadTime, reloadStretch } from '../../public/js/engine/damage/reload.js';
import { salvoTimes } from '../../public/js/engine/damage/timeline.js';

const by = (name) => state.shipData.find((s) => s.name === name);
const [FIGHTER, BOMBER] = [17040, 19040];
const PLANES = [FIGHTER, BOMBER, BOMBER, null, null];
/** names: slot 0-2 주력, 3-5 전열. Returns the airstrike row of a ship. */
async function strikes(names, window, gear = PLANES) {
    const fleet = names.map((name) => name && { gid: by(name).gid, level: 125, equips: gear.map((id) => id && { id, level: 10 }) });
    const { perShip } = await simulateFleetDamage(fleet, { kind: 'preset', presetKey: 'heavy', window });
    return (name) => perShip.find((s) => s.ref === by(name).gid).perWeapon.find((w) => !w.cadence && w.reloadInterval > 5);
}
const YORK = '요크타운Ⅱ', LEX = '렉싱턴Ⅱ';

test('each airstrike of 요크타운Ⅱ shortens the airstrike reload an Essex or Yorktown carrier is in', async () => {
    const pair = await strikes([YORK, LEX, '엔터프라이즈'], 60);
    const [york, lex, big] = [YORK, LEX, '엔터프라이즈'].map((n) => pair(n).reloadInterval);
    // Same gear: 렉싱턴Ⅱ and 엔터프라이즈 are ready a moment before her, so each of their reloads but the first is cut.
    assert.ok(lex < york && big < york && york - lex < 1, `${york} ${lex} ${big}`);
    const at = async (name, seconds, fleet) => (await strikes(fleet, 2 + seconds + 0.05))(name).salvoCount;
    const both = [YORK, LEX, '엔터프라이즈'];
    assert.equal(await at(LEX, lex * (1 + 3 * 0.92), both), 4);
    assert.equal(await at(LEX, lex * (1 + 3 * 0.92) - 0.2, both), 3);
    assert.equal(await at(LEX, lex * (1 + 3 * 0.92), [null, LEX, '엔터프라이즈']), 3, 'without her');
    assert.equal(await at('엔터프라이즈', big * (1 + 3 * 0.9), both), 4);
    // She gets nothing herself, and 렉싱턴급 is not on her list.
    assert.equal(await at(YORK, york * 4 - 0.2, both), 3);
    const old = (await strikes(['렉싱턴', YORK], 60))('렉싱턴').reloadInterval;
    assert.equal(await at('렉싱턴', old * 4 - 0.2, ['렉싱턴', YORK]), 3);
});

test('one launch shortens one reload, once, and the strike never comes before the launch', () => {
    const STAT = 100;
    const max = 40 / calculateReloadTime(1, STAT);   // 40 seconds, 36.8 when cut
    const strikesAt = (...launches) => {
        const air = { plane: true, reloadMax: max, startsOnCooldown: true };
        _cutByLaunches(air, STAT, -0.08 * max, launches);
        const change = reloadStretch(air, STAT);
        return salvoTimes(40, 40 + change(0, 0), 130, change).map((t) => Math.round(t * 10) / 10);
    };
    assert.deepEqual(strikesAt(), [40, 80, 120]);
    assert.deepEqual(strikesAt(10, 20), [36.8, 76.8, 116.8], 'two launches in one reload count once');
    assert.deepEqual(strikesAt(10, 50), [36.8, 73.6, 113.6]);
    assert.deepEqual(strikesAt(40), [40, 76.8, 116.8], 'both launch at the same moment');
    assert.deepEqual(strikesAt(38), [38, 78, 118], 'too late for the full 8%, and used up by it');
});

test('her place in the fleet does not matter', async () => {
    const BARE = [null, null, null, null, null];
    const count = async (fleet, seconds) => (await strikes(fleet, 2 + seconds + 0.05, BARE))(LEX).salvoCount;
    const lex = (await strikes([LEX, YORK], 60, BARE))(LEX).reloadInterval;
    for (const fleet of [[LEX, YORK], [YORK, LEX]]) {
        assert.deepEqual([await count(fleet, lex * 1.92 - 0.2), await count(fleet, lex * 1.92)], [1, 2]);
    }
});

test('렉싱턴Ⅱ hits an enemy harder while 요크타운Ⅱ keeps its 대공 down, with three 이글 유니온 ships', async () => {
    const salvo = async (names, who = LEX) => (await strikes(names, 90))(who).oneSalvoExpected;
    const near = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-9, `${a} / ${b}`);
    const two = await salvo([YORK, LEX]);
    near(await salvo([YORK, LEX, null, '캐신']), two * 1.12);
    near(await salvo([null, LEX, null, '캐신', '다운즈']), await salvo([null, LEX]));   // three, but nobody marks the enemy
    near(await salvo([YORK, '에식스', null, '캐신'], '에식스'), await salvo([YORK, '에식스'], '에식스'));
});
