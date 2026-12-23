/**
 * Max-star bonuses (battleunitdatafunction.lua AttachUltimateBonus) on committed data:
 * GNR halves flagged barrage counters, AUX adds 30% of every device's stats.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBattleSim } from '../../public/js/engine/damage/battle-sim.js';
import { LB_BONUS_TEXT } from '../../public/js/ship-stat-table.js';
import { calculateShipStats, setup as setupCalc } from '../../public/js/simulators/fleet-sim.calc.js';
import { loadAllData, setup as setupData } from '../../public/js/simulators/fleet-sim.data.js';

const load = (p) => JSON.parse(readFileSync(new URL(`../../public/data/${p}`, import.meta.url), 'utf8'));
const graph = load('sim/fleet_sim_graph.json');
const ships = Object.values(load('ship_info_data.json'));

const salvos = (n) => Array.from({ length: n }, (_, i) => ({ t: i + 1, names: ['onFire'], slot: 1 }));
const count = (root, mod, n = 40) => runBattleSim([root], {
  window: 60, events: salvos(n),
  unit: { equipTypes: [], tags: new Set(), nationality: 0, shipType: 1, spEquipped: false,
    allyCount: 6, barrageCounterMod: mod },
}, graph).fired;

test('every 구축 but the 부린 carries exactly one known bonus tag', () => {
  const missing = ships.filter((s) => s.type === 1 && !s.lb_bonus).map((s) => s.name);
  assert.ok(missing.length === 3 && missing.every((n) => n.includes('부린')), missing.join());
  for (const s of ships) if (s.lb_bonus) assert.ok(LB_BONUS_TEXT[s.lb_bonus], s.name);
});

test('gunnerBonus reaches the graph, on onFire counters only', () => {
  const flagged = Object.values(graph.b).flatMap((n) => n.e).filter((e) => e.a.gunnerBonus);
  assert.ok(flagged.length > 100);
  for (const e of flagged) assert.deepEqual([e.ty, ...e.tr], ['BattleBuffCount', 'onFire']);
});

test('Z52 특수 탄막 Ⅱ fires every 5 salvos on her GNR hull, 10 without the bonus', () => {
  const main = (rows) => rows.find((r) => r.weaponId === 170652 || r.weaponId === '170652');
  const [gnr, plain] = [main(count('30392', 2)), main(count('30392', 1))];
  assert.deepEqual([gnr.countTarget, gnr.activations], [5, 8]);
  assert.deepEqual([plain.countTarget, plain.activations], [10, 4]);
});

test('an unflagged counter ignores the bonus; an odd flagged one rounds up', () => {
  const mk = (a) => ({
    b: { 1: { e: [{ ty: 'BattleBuffCount', tr: ['onFire'], a: { countType: 7, ...a } },
      { ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { countType: 7, skill_id: 9 } }] } },
    s: { 9: { e: [{ ty: 'BattleSkillFire', a: { weapon_id: 100 } }] } },
  });
  const fire = (a) => runBattleSim(['1'], { window: 60, events: salvos(30),
    unit: { equipTypes: [], tags: new Set(), barrageCounterMod: 2 } }, mk(a)).fired[0].countTarget;
  assert.equal(fire({ countTarget: 10 }), 10);
  assert.equal(fire({ countTarget: 15, gunnerBonus: true }), 8);
});

test('AUX adds 30% of device stats only, before ratio buffs', async () => {
  // The ship index is private to fleet-sim.data.js, so boot its real loader off disk.
  globalThis.window = { location: { pathname: '/' } };
  globalThis.fetch = async (url) => new Response(
    readFileSync(new URL(`../../public/data/${String(url).split('/data/')[1] ?? String(url).replace(/^\/?data\//, '')}`, import.meta.url)));
  const state = {};
  setupData(state);
  setupCalc(state);
  await loadAllData();

  const ship = state.shipData.find((s) => s.lb_bonus === 'AUX');
  const run = (bonus, equips, buffs = []) => {
    ship.lb_bonus = bonus;
    return calculateShipStats({ gid: ship.gid, level: 125, equips }, null, buffs);
  };
  const dev = [null, null, null, { id: 500, level: 10 }, null];   // 비버즈 휘장, 설비
  const [aux, plain] = [run('AUX', dev), run('GNR', dev)];
  const touched = Object.keys(plain.breakdown).filter((k) => plain.breakdown[k].equip);
  assert.ok(touched.length >= 2);
  for (const k of touched) {
    const eq = plain.breakdown[k].equip;
    assert.equal(aux.stats[k], Math.floor(plain.stats[k] + eq * 0.3 + 1e-9), k);
    assert.equal(aux.breakdown[k].aux, Math.floor(eq * 0.3 + 1e-9));
    assert.equal(plain.breakdown[k].aux, 0);
  }

  const gun = Object.values(state.equipFullData).find((e) => e.type === 1 && e.attr_info?.length);
  const main = [{ id: gun.id, level: 10 }, null, null, null, null];
  assert.deepEqual(run('AUX', main).stats, run('GNR', main).stats, 'a weapon slot gets no bonus');

  const { base, equip } = plain.breakdown.evasion;
  const buffed = run('AUX', dev, [{ attr: 'dodgeRate', type: 'ratio', value: 1000 }]);
  assert.equal(buffed.stats.evasion, Math.floor((base + equip * 1.3) * 1.1 + 1e-9));
});
