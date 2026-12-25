/**
 * 안샨-class: one 개조, two ship ids. 주력 slots deploy the 미구-후열 form, 전열 slots the
 * 미구-전열 one, and stats, barrage, missile launcher and GNR bonus all follow the row.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildFiles } from '../../scripts/split_simulator_data.mjs';
import { calculateShipStats, setup as setupCalc } from '../../public/js/simulators/fleet-sim.calc.js';
import { getShipForSlot, getShipsByPosition, loadAllData, setup as setupData } from '../../public/js/simulators/fleet-sim.data.js';
import { liveSkillIds } from '../../public/js/simulators/fleet-sim.skills.js';
import { simulateFleetDamage } from '../../public/js/simulators/fleet-sim.damage.js';

globalThis.localStorage = { getItem: () => null };
globalThis.window = { location: { pathname: '/' } };
// fleet_sim.json is a git-ignored build output, so it is derived here from the committed tables.
const weaponFile = JSON.stringify(buildFiles()['fleet_sim.json']);
globalThis.fetch = async (url) => new Response(String(url).endsWith('/fleet_sim.json') ? weaponFile :
  readFileSync(new URL(`../../public/data/${String(url).split('/data/')[1] ?? String(url).replace(/^\/?data\//, '')}`, import.meta.url)));
const state = {};
setupData(state);
setupCalc(state);
await loadAllData();

const GIDS = [50101, 50102, 50103, 50104];
const SY1 = { id: 96000, level: 13 };
const config = (gid) => ({ gid, level: 125, retrofit: true, equips: [null, SY1, null, null, null], spWeapon: null });

test('exactly the four ships carry a second form, and each row lists them', () => {
  assert.deepEqual(state.shipData.filter((s) => s.retrofit?.rear).map((s) => s.gid).sort(), GIDS);
  for (const [row, type] of [['전열', 1], ['후열', 21]]) {
    const listed = getShipsByPosition(row).filter((s) => GIDS.includes(s.gid));
    assert.deepEqual(listed.map((s) => s.type), GIDS.map(() => type), row);
  }
});

test('the 후열 form trades 회피 for 내구 and keeps every other stat', () => {
  for (const gid of GIDS) {
    const [rear, front] = [0, 3].map((slot) =>
      calculateShipStats(config(gid), null, [], getShipForSlot(gid, slot)).stats);
    assert.ok(rear.health > front.health + 505, `${gid} ${rear.health} ${front.health}`);
    assert.ok(rear.evasion < front.evasion);
    const { health: _h, evasion: _e, ...rest } = rear;
    for (const [k, v] of Object.entries(rest)) assert.equal(v, front[k], `${gid} ${k}`);
  }
});

test('each row fires its own 전탄 발사 and never revives the base rung', () => {
  for (const gid of GIDS) {
    const [[front, rear]] = getShipForSlot(gid, 3).retrofit.rear.skill_swap.map((p) => p.map(String));
    for (const [slot, live, dead] of [[0, rear, front], [3, front, rear]]) {
      const ids = liveSkillIds(getShipForSlot(gid, slot), true);
      assert.ok(ids.includes(live) && !ids.includes(dead) && !ids.includes('24012'), `${gid} slot ${slot}: ${ids}`);
    }
    assert.ok(liveSkillIds(getShipForSlot(gid, 3), false).includes('24012'), 'pre-retrofit rung');
    assert.equal(getShipForSlot(gid, 0).lb_bonus, undefined);
    assert.equal(getShipForSlot(gid, 3).lb_bonus, 'GNR');
  }
});

test('후열 fires 전탄 발사 with every missile salvo; 전열 by 주포 count', async () => {
  for (const gid of GIDS) {
    const run = async (slot) => {
      const ships = new Array(6).fill(null);
      ships[slot] = config(gid);
      const [ship] = (await simulateFleetDamage(ships, { presetKey: 'heavy', window: 90 })).perShip;
      assert.equal(ship.unmodeledBarrages, 0, `${gid} slot ${slot}`);
      return {
        salvo: ship.perWeapon.find((w) => /전탄/.test(w.label)),
        missile: ship.perWeapon.find((w) => w.label === '어뢰'),
      };
    };
    const [rear, front] = [await run(0), await run(3)];
    assert.equal(rear.salvo.salvoCount, rear.missile.salvoCount);
    assert.equal(front.salvo.cadence, '주포 8회마다');
    // Preloaded in the 후열 form, so its missile lands one more salvo than the 전열 one.
    assert.ok(rear.missile.salvoCount > front.missile.salvoCount);
  }
});
