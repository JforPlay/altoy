import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeStats, resolveRetrofit } from '../../public/js/shipgirl/shipgirl-info.stats.js';
import { classifyGimmick, computeShipStats } from '../../public/js/shipgirl/shipgirl-stats.data.js';

const load = (p) => JSON.parse(readFileSync(new URL(`../../public/data/${p}`, import.meta.url), 'utf8'));
const ships = load('ship_info_data.json');
const map = load('retrofit_map.json');
const retrofits = ships.filter((s) => s.retrofit?.id);
const by = (name) => ships.find((s) => s.name === name);
const reach = (ship, rung, level, rear) => resolveRetrofit(ship, map[ship.gid].nodes, { rung, level, rear });
const MAX = { level: 125, affinity: 1.06, enhanced: true };

test('a finished retrofit equals the ship record bonus, on every retrofit', () => {
  assert.ok(retrofits.length > 100);
  for (const s of retrofits) {
    const r = reach(s, 3, 125);
    assert.ok(r.complete && r.formKey === String(s.retrofit.id) && s.base[r.formKey], s.name);
    for (const stat of Object.keys(s.base[r.formKey])) {
      assert.equal(r.bonus[stat] || 0, s.retrofit.bonus[stat] || 0, `${s.name} ${stat}`);
    }
  }
});

test('the form never swaps below 한계돌파 3, and Lv 1 leaves the retrofit unfinished', () => {
  for (const s of retrofits) {
    assert.equal(reach(s, 2, 125).formKey, null, s.name);
    assert.equal(reach(s, 3, 1).complete, false, s.name);
  }
});

test('캐신: nodes open by level and stars', () => {
  const cassin = by('캐신');
  assert.deepEqual(reach(cassin, 0, 125).bonus, { health: 45, reload: 5 });
  assert.equal(reach(cassin, 3, 79).complete, false);
  assert.equal(reach(cassin, 3, 80).complete, true);
});

test('안샨: 후열 needs Lv 90 and is not a counted node', () => {
  const anshan = by('안샨');
  assert.equal(reach(anshan, 3, 85, true).formKey, '520014');
  assert.equal(reach(anshan, 3, 90, true).formKey, '521014');
  assert.equal(reach(anshan, 3, 90, false).formKey, '520014');
  assert.equal(reach(anshan, 3, 85).complete, true);
});

test('the bonus is added after affinity, and 개조 off leaves her own table', () => {
  const mogami = by('모가미');
  const tableKey = String(mogami.sid + 3);
  const on = computeStats(mogami, { ...MAX, tableKey, retrofit: reach(mogami, 3, 125) }).health;
  const form = String(mogami.retrofit.id);
  assert.equal(on.total, Math.floor((mogami.base[form].health + mogami.growth[form].health * 0.124) * 1.06 + 280 + 1e-9));
  const off = computeStats(mogami, { ...MAX, tableKey, retrofit: null }).health;
  assert.deepEqual([off.base, off.retrofit], [mogami.base[tableKey].health, 0]);
});

test('an unloaded node map falls back to the whole bonus at 한계돌파 3 only', () => {
  const cassin = by('캐신');
  assert.equal(resolveRetrofit(cassin, null, { rung: 3, level: 100 }).bonus.health, 165);
  assert.deepEqual(resolveRetrofit(cassin, null, { rung: 2, level: 100 }).bonus, {});
});

test('agrees with 함순이 통계 at the max state, 개조 on and off', () => {
  const lines = readFileSync(new URL('../../public/js/shipgirl/shipgirl-stats.data.js', import.meta.url), 'utf8');
  const level = Number(lines.match(/\bLEVEL\s*=\s*(\d+)/)[1]);
  const affinity = Number(lines.match(/\bFAVORABILITY_BONUS\s*=\s*([\d.]+)/)[1]);
  for (const s of retrofits) {
    for (const on of [true, false]) {
      const mine = computeStats(s, { level, affinity, enhanced: true, tableKey: String(s.sid + 3),
        retrofit: on ? reach(s, 3, level) : null });
      const theirs = computeShipStats(s, on);
      for (const [k, v] of Object.entries(theirs)) {
        // They floor without the game's epsilon, so an exact integer may read one lower.
        assert.ok(mine[k].total - v === 0 || mine[k].total - v === 1, `${s.name} ${k} ${mine[k].total} vs ${v}`);
      }
    }
  }
});

test('특수 쁘띠모션 counts as 쁘띠모션, as in the game shop', () => {
  assert.deepEqual([...classifyGimmick({ '스킨 태그': '입막음, 특수 쁘띠모션, 배경' })], ['쁘띠모션']);
  assert.deepEqual([...classifyGimmick({ '스킨 태그': '쁘띠모션, 배경' })], ['쁘띠모션']);
  assert.deepEqual([...classifyGimmick({ '스킨 태그': '배경' })], ['일반']);
});
