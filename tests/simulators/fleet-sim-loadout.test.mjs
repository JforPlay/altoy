/** What a loadout adds, on the committed data: gun burns, 특수장비 passives, and what each slot is and reaches. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from './real-fleet.mjs';
import { calculateShipStats, livePassiveIds, resolvePassiveBuffs } from '../../public/js/simulators/fleet-sim.calc.js';
import { getEquipFullById } from '../../public/js/simulators/fleet-sim.data.js';
import { simulateFleetDamage } from '../../public/js/simulators/fleet-sim.damage.js';

const by = (name) => state.shipData.find((s) => s.name === name);
const config = (name, equips = [], over = {}) => ({
  gid: by(name).gid, level: 125,
  equips: [0, 1, 2, 3, 4].map((i) => (equips[i] ? { id: equips[i], level: 13 } : null)), ...over,
});
/** slots: {slot index: config}. Returns the rows of every ship by name. */
async function run(slots) {
  const res = await simulateFleetDamage([0, 1, 2, 3, 4, 5].map((i) => slots[i] || null), { kind: 'preset', presetKey: 'heavy' });
  const ship = (name) => res.perShip.find((s) => s.ref === by(name).gid);
  return { ship, rows: (name) => ship(name).perWeapon };
}
const row = (rows, label) => rows.find((w) => w.label === label);

const BISMARCK_GUN = 44500;   // group level 4, 50% per shell
const MK7 = 14460;            // group level 4, 100%
const TYPE3_SHELL = 34160;    // the burn is on the split shells

test('a gun whose shells attach a burn gets a 지속 피해 row, a gun without one does not', async () => {
  const { rows } = await run({ 0: config('비스마르크', [BISMARCK_GUN]) });
  assert.ok(row(rows('비스마르크'), '지속 피해 · 주포').dps > 100);
  assert.equal(row((await run({ 0: config('네바다') })).rows('네바다'), '지속 피해 · 주포'), undefined);
  assert.ok(row((await run({ 0: config('네바다', [TYPE3_SHELL]) })).rows('네바다'), '지속 피해 · 주포'), '삼식탄');
});

test('the same burn from two ships is one burn', async () => {
  const ticks = ({ ship }, ...names) => names.flatMap((n) => ship(n).perWeapon)
    .filter((w) => w.label === '지속 피해 · 주포').reduce((n, w) => n + w.salvoCount, 0);
  const alone = ticks(await run({ 0: config('네바다', [MK7]) }), '네바다');
  const pair = ticks(await run({ 0: config('네바다', [MK7]), 1: config('오클라호마', [MK7]) }), '네바다', '오클라호마');
  assert.ok(alone > 15, `${alone}`);
  assert.ok(pair < 80 / 3, `${pair} ticks do not fit one burn in the window`);
});

test('a 특수장비 passive applies at any enhancement, and one without a record is disclosed', async () => {
  const QUEEN = '퀸 앤즈 리벤지';
  const worn = (id, level = 0) => config(QUEEN, [], { spWeapon: { id, level } });
  assert.ok(livePassiveIds(by(QUEEN), worn(14620)).includes('902340'));
  const buffs = resolvePassiveBuffs(by(QUEEN), [by(QUEEN)], 0, [worn(14620)]);
  assert.ok(buffs.some((b) => b.skill === '902340' && b.attr === 'damageRatioBullet' && b.value === 0.05));

  assert.equal((await run({ 0: worn(14620) })).ship(QUEEN).unmodeledSpEffect, false);
  const other = Object.entries(state.spWeaponData.weapons).find(([, w]) => w.effect_id && !state.passiveSkillData[w.effect_id]);
  assert.equal((await run({ 0: worn(other[0]) })).ship(QUEEN).unmodeledSpEffect, true);
  assert.equal((await run({ 0: config(QUEEN) })).ship(QUEEN).unmodeledSpEffect, false);
});

test('a slot is named after the weapon in it, not after the hull', async () => {
  const labels = async (slot, name, equips) => (await run({ [slot]: config(name, equips) })).rows(name)
    .filter((w) => !w.cadence).map((w) => w.label);
  assert.deepEqual(await labels(3, '앵커리지'), ['주포', '어뢰']);
  assert.deepEqual(await labels(3, '브루클린'), ['주포', '부포']);
  assert.deepEqual(await labels(0, '에레버스'), ['주포', '부포']);
  assert.deepEqual(await labels(0, '상 마르티뉴'), ['주포', '부포', '부포']);
  const caGun = Object.values(state.equipFullData).find((e) => e.type === 3).id;
  assert.deepEqual(await labels(3, '힌덴부르크', [null, null, caGun]), ['주포', '어뢰', '부포'], 'a third-slot gun counts');
  const sub = calculateShipStats(config('알바코어'), null, []);
  assert.deepEqual(sub.reloads.map((r) => r.label), ['어뢰', '어뢰', '주포']);
});

test('the back row counts only what reaches the boss', async () => {
  const excluded = async (name, equips) => (await run({ 0: config(name, equips) })).rows(name)
    .filter((w) => w.excluded).map((w) => w.label);
  assert.deepEqual(await excluded('에레버스'), ['부포']);
  assert.deepEqual(await excluded('상 마르티뉴'), ['부포', '부포']);
  assert.deepEqual(await excluded('오딘'), ['어뢰']);
  assert.deepEqual(await excluded('샤른호르스트·META'), [], 'her skill gives the torpedoes range 125');
  assert.deepEqual(await excluded('비스마르크'), []);
  const clGun = Object.values(state.equipFullData).find((e) => e.type === 2).id;
  assert.ok(getEquipFullById(clGun));
  assert.deepEqual(await excluded('베아른', [null, null, clGun]), [], 'her skill gives the gun range 80');
});

const TBM_VT18 = 18180;        // +3% to battleships
const BEACON = 680;            // airstrike time -4%
const TEMPESTA_INVITE = 150840; // 숙련도 +5% on the main guns of a 템페스타 ship

/** One figure with the gear's skill over the same figure without it: the gear's own stats cancel out. */
async function skillRatio(skillId, slots, figure) {
  const counted = figure(await run(slots));
  const record = state.passiveSkillData[skillId];
  assert.ok(record, `${skillId} has a record`);
  delete state.passiveSkillData[skillId];
  try { return counted / figure(await run(slots)); } finally { state.passiveSkillData[skillId] = record; }
}
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ''} ${actual}`);

test('a gear skill raises the damage of the ship that wears it, and of no other', async () => {
  const slots = { 0: config('엔터프라이즈', [null, null, TBM_VT18]), 1: config('네바다') };
  near(await skillRatio(6803, slots, ({ ship }) => ship('엔터프라이즈').oneShotExpected), 1.03);
  near(await skillRatio(6803, slots, ({ ship }) => ship('네바다').oneShotExpected), 1);
});

test('a gear skill with a faction condition works for that faction only', async () => {
  const BB_GUN = 14000;
  const gun = (name) => skillRatio(60940, { 0: config(name, [BB_GUN, null, null, TEMPESTA_INVITE]) },
    ({ rows }) => row(rows(name), '주포').oneSalvoExpected);
  assert.ok(await gun('상 마르티뉴') > 1.03);
  near(await gun('네바다'), 1);
});

test('two copies of a gear count its skill once', () => {
  const ids = livePassiveIds(by('엔터프라이즈'), config('엔터프라이즈', [null, null, null, BEACON, BEACON]));
  assert.deepEqual(ids.filter((id) => id === '6310'), ['6310']);
});

test('호밍 비컨 shortens the airstrike by 4%, on the card and in the damage panel', async () => {
  const slot = config('엔터프라이즈', [null, null, null, BEACON]);
  const air = (rows) => rows.find((w) => w.label === '함재기' || w.label === '항공');
  const ship = by('엔터프라이즈');
  const card = (buffs) => air(calculateShipStats(slot, null, buffs, ship).reloads).seconds;
  assert.ok(Math.abs(card(resolvePassiveBuffs(ship, [ship], 0, [slot])) / card([]) - 0.96) < 0.001);
  near(await skillRatio(6310, { 0: slot }, ({ rows }) => rows('엔터프라이즈').find((w) => !w.cadence && w.reloadInterval > 10).reloadInterval), 0.96);
});

test('정예 항공 정비 만쥬: the airstrike hits 4% harder and takes 4% longer', async () => {
  const slots = { 0: config('엔터프라이즈', [null, null, null, 3940]) };
  const planes = (key) => ({ rows }) => rows('엔터프라이즈').find((w) => !w.cadence && w.reloadInterval > 10)[key];
  near(await skillRatio(60380, slots, planes('oneSalvoExpected')), 1.04);
  near(await skillRatio(60380, slots, planes('reloadInterval')), 1.04);
});

test('철갑탄 raises the 주포 through its crits, and two kinds count as the better one', async () => {
  const [SHELL_91, SHELL_1] = [580, 600];
  const gun = async (...aux) => row((await run({ 0: config('네바다', [null, null, null, ...aux]) })).rows('네바다'), '주포');
  assert.equal((await gun()).critMult, 1.5);
  assert.equal((await gun(SHELL_91)).critMult, 1.65);
  assert.equal((await gun(SHELL_91, SHELL_1)).critMult, 1.75);
});

test('two guns hit harder and reload slower as the salvos go by', async () => {
  // 괴츠 reloads in half the time, so she gets past the 4th salvo
  const GOETZ = '괴츠 폰 베를리힝겐';
  const gun = async (id) => row((await run({ 0: config(GOETZ, [id]) })).rows(GOETZ), '주포');
  for (const [gear, skill] of [[14520, '6780'], [95040, '6450']]) {
    const on = await gun(gear);
    const kept = state.passiveSkillData[skill];
    delete state.passiveSkillData[skill];
    const off = await gun(gear);
    state.passiveSkillData[skill] = kept;
    near(on.oneSalvoExpected / off.oneSalvoExpected, 0.65 / 0.55);      // 괴츠's own -45%, and the gun's +10%
    assert.equal(on.reloadInterval, off.reloadInterval, 'the first reload is the normal one');
    assert.ok(on.salvoCount < off.salvoCount, `${skill}: ${on.salvoCount} < ${off.salvoCount}`);
  }
});

test('a shot the skill makes a certain crit always crits, and no other shot does', async () => {
  const rates = async (slot, name) => (await run({ [slot]: config(name) })).rows(name).map((w) => [w.label, w.critRate]);
  // 워스파이트 casts a crit buff beside the shot, 아스카 holds one for that shot's own index
  for (const [slot, name, skill] of [[0, '워스파이트', '절대 명중의 숙녀·改'], [3, '아스카', '쌍도추참']]) {
    const all = await rates(slot, name);
    const sure = all.filter(([, rate]) => rate === 1).map(([label]) => label);
    assert.deepEqual([...new Set(sure)], [`탄막 · ${skill}`], JSON.stringify(all));
    assert.ok(all.length > sure.length);
  }
});

test('a 주포 that starts loaded is loaded whole: its mounts are the shells of one salvo', async () => {
  // 스트라스부르: two mounts, preload_count 1. The gun reloads as one (parallel_max 1), so nothing of it opens reloading.
  const gun = async (name, slot) => {
    const ship = state.shipData.find((s) => s.name === name);
    const fleet = Array.from({ length: 6 }, (_, i) => (i === slot ? { gid: ship.gid, level: 125, equips: [null, null, null, null, null] } : null));
    const { perShip } = await simulateFleetDamage(fleet, { kind: 'preset', presetKey: 'heavy', window: 10 });
    return perShip[0].perWeapon[0].salvoCount;
  };
  assert.equal(await gun('스트라스부르', 0), 2);       // at 0, and one half reload later
  assert.equal(await gun('후드', 0), 0);
});
