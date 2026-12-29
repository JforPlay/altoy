/**
 * battleweaponunit.lua InitialCD is a no-op unless `initial_over_heat == 1`; battleplayerunit.lua setWeapon
 * then exempts the first `preload_count[slot]` weapons of the manual/charge classes. Those two classes reload through
 * a queue (manualweaponqueue.lua): one at a time, `parallel_max` for the few that do more.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { state } from './real-fleet.mjs';
import { simulateFleetDamage } from '../../public/js/simulators/fleet-sim.damage.js';
import { mergeWeaponWithBase } from '../../public/js/simulators/fleet-sim.data.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../public/data/${p}`, import.meta.url), 'utf8'));
const WEAPONS = read('sim/weapon_property.json');
const EQUIPS = read('equip/equip_data_full.json');
const SHIPS = read('ship_info_data.json');

const getWeapon = (id) => WEAPONS[String(id)] || null;
const equipList = Array.isArray(EQUIPS) ? EQUIPS : Object.values(EQUIPS);
const launchers = (equipId) => {
    const e = equipList.find((x) => x.id === equipId);
    const wid = e.levels[e.levels.length - 1].weapon_id;
    return (Array.isArray(wid) ? wid : [wid]).map((id) => mergeWeaponWithBase(getWeapon(id), getWeapon));
};
const shipByName = (n) => Object.values(SHIPS).find((s) => s.name === n);

test('initial_over_heat splits the roster exactly along the classes players feel', () => {
    const byType = {};
    for (const e of equipList) {
        const lv = e.levels || [];
        if (!lv.length) continue;
        for (const w of launchers(e.id)) {
            if (!w || w.type == null) continue;
            byType[w.type] = byType[w.type] || { n: 0, hot: 0 };
            byType[w.type].n++;
            if (w.initial_over_heat === 1) byType[w.type].hot++;
        }
    }
    // 전함 주포 (POINT_HIT_AND_LOCK) and 어뢰 (MANUAL_TORPEDO): every one starts on cooldown.
    for (const t of [16, 23]) assert.equal(byType[t].hot, byType[t].n, `weapon type ${t}`);
    // 부포 / 구축·경순·중순 주포 (SUB_CANNON): none of them do — they fire at t=0.
    assert.equal(byType[2].hot, 0);
    // The air assist that fires them starts on cooldown regardless (BattleAllInStrike.InitialCD is
    // unconditional), so the descriptor sets startsOnCooldown by hand.
    assert.equal(byType[10].hot, 0);
});

const TORPEDO = 5;
/** A ship alone: her row called `label`, `reloads` of its reloads (and a bit) after the fight starts. */
async function shoot(name, label, reloads, equips = []) {
    const ship = shipByName(name);
    const slot = [1, 2, 3, 18, 19].includes(ship.type) ? 3 : 0;
    const config = { gid: ship.gid, level: 125, equips: [0, 1, 2, 3, 4].map((i) => (equips[i] ? { id: equips[i], level: 10 } : null)) };
    const fleet = [0, 1, 2, 3, 4, 5].map((i) => (i === slot ? config : null));
    const row = async (window) => (await simulateFleetDamage(fleet, { kind: 'preset', presetKey: 'heavy', window }))
        .perShip[0].perWeapon.find((w) => w.label === label && !w.cadence);
    const { reloadInterval } = await row(60);
    return row(2 + reloadInterval * reloads + 0.05);   // the first 2 seconds of a battle nobody fires
}

test('torpedo tubes reload one after another: one tube per reload, and the loaded ones on top', async () => {
    const tubes = async (name, reloads) => {
        const { mounts, salvoCount } = await shoot(name, '어뢰', reloads);
        return [mounts, salvoCount];
    };
    // 라피: two tubes, one loaded. Checked in the game: one salvo per reload.
    assert.deepEqual([shipByName('라피').preload_count[1], Object.values(shipByName('라피').base_list).pop()[1]], [1, 2]);
    assert.deepEqual(await tubes('라피', 0), [1, 1]);
    assert.deepEqual(await tubes('라피', 3), [1, 4]);
    // 시마카제: two tubes, both loaded. 요르크: two, none loaded. 앵커리지: one, loaded.
    assert.deepEqual(await tubes('시마카제', 0), [1, 2]);
    assert.deepEqual(await tubes('시마카제', 3), [1, 5]);
    assert.deepEqual(await tubes('요르크', 3), [1, 3]);
    assert.deepEqual(await tubes('앵커리지', 3), [1, 4]);
});

test('five ships reload two tubes at once', async () => {
    const two = state.shipData.filter((s) => s.torpedo_lanes);
    assert.deepEqual(two.map((s) => [s.name, s.torpedo_lanes]).sort(), [['꼬마 운젠', 2], ['시만토', 2], ['엠덴', 2], ['운젠', 2], ['타카하시', 2]]);
    const { mounts, salvoCount } = await shoot('시만토', '어뢰', 3);
    assert.deepEqual([mounts, salvoCount], [2, 3]);
    assert.equal((await shoot('운젠', '어뢰', 3)).salvoCount, 4);   // both loaded: one salvo of two
    // The page counts loaded tubes in whole salvos, and gives one queue one weapon slot.
    for (const s of state.shipData) {
        const slots = [1, 2, 3].filter((i) => (s[`equip_${i}`] || []).includes(TORPEDO));
        assert.ok(slots.length < 2, `${s.name} takes torpedoes in two slots`);
        for (const i of slots) assert.equal(((s.preload_count || [])[i - 1] || 0) % (s.torpedo_lanes || 1), 0, s.name);
    }
});

test('a queued weapon reloads from the moment it fires, an automatic one after its last shell', async () => {
    const TRIPLE_406 = 14460;
    const cycle = async (name, label, equips) => {
        const row = await shoot(name, label, 10, equips);
        return row.salvoCount;
    };
    // battlepointhitweaponunit.lua DoAttack hands the gun back to the queue at once: ten reloads, ten salvos.
    assert.equal(await cycle('네바다', '주포', [TRIPLE_406]), 10);
    // 라피's 주포 needs its firing time on top, so the eleventh does not fit.
    assert.ok(await cycle('라피', '주포') < 11);
});
