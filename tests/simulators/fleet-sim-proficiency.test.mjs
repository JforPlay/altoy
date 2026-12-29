import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { _applyWeaponModifiers } from '../../public/js/simulators/fleet-sim.damage.js';

const mods = (proficiency) => ({ reloadByWeaponType: {}, damageBySlot: {}, proficiency });
const surface = (slot) => ({ potential: 1, slotIndex: slot, equipSlot: slot, reloadMax: 5 });
const air = (slot) => ({ potential: 1, equipSlot: slot, reloadMax: 20, label: '항공기' });
const barrage = () => ({ potential: 1, reloadMax: 0, label: '탄막' });

// 3 slots: a CL main gun, a DD secondary, a US carrier plane.
const LABELS = [['CL', 'MG'], ['DD', 'MG'], ['USS', 'CV', 'TB']];

test('every listed label must sit on the SAME slot, not one each', () => {
  const w = [surface(0), surface(1), surface(2)];
  _applyWeaponModifiers(w, mods([{ value: 0.25, labels: ['MG'] }]), LABELS);
  assert.deepEqual(w.map((d) => d.potential), [1.25, 1.25, 1]);

  const w2 = [surface(0), surface(1), surface(2)];
  _applyWeaponModifiers(w2, mods([{ value: 0.25, labels: ['CL', 'MG'] }]), LABELS);
  assert.deepEqual(w2.map((d) => d.potential), [1.25, 1, 1]);

  const w3 = [surface(0), surface(1), surface(2)];
  _applyWeaponModifiers(w3, mods([{ value: 0.25, labels: ['CL', 'TB'] }]), LABELS);
  assert.deepEqual(w3.map((d) => d.potential), [1, 1, 1]);
});

test('the slot filter is 1-based, and composes with the label filter', () => {
  const w = [surface(0), surface(1), surface(2)];
  _applyWeaponModifiers(w, mods([{ value: 0.1, slots: [1, 2] }]), LABELS);
  assert.deepEqual(w.map((d) => d.potential), [1.1, 1.1, 1]);

  const w2 = [surface(0), surface(1), surface(2)];
  _applyWeaponModifiers(w2, mods([{ value: 0.25, slots: [2], labels: ['MG'] }]), LABELS);
  assert.deepEqual(w2.map((d) => d.potential), [1, 1.25, 1]);

  const w3 = [surface(0), surface(1), surface(2)];
  _applyWeaponModifiers(w3, mods([{ value: 0.25, slots: [3], labels: ['MG'] }]), LABELS);
  assert.deepEqual(w3.map((d) => d.potential), [1, 1, 1]);
});

// No emitted record omits both filters, but that shape means "every weapon on the ship" and must not become a
// no-op.
test('a record with neither filter reaches every equipped weapon', () => {
  const w = [surface(0), surface(1), air(2)];
  _applyWeaponModifiers(w, mods([{ value: 0.05 }]), LABELS);
  assert.deepEqual(w.map((d) => d.potential), [1.05, 1.05, 1.05]);
});

test('an AIR descriptor is reached through equipSlot, with no slotIndex on it', () => {
  const plane = air(2);
  assert.equal(plane.slotIndex, undefined);
  const w = [surface(0), plane];
  _applyWeaponModifiers(w, mods([{ value: 0.15, labels: ['CV'] }]), LABELS);
  assert.deepEqual(w.map((d) => d.potential), [1, 1.15]);
});

test('a barrage row carries no equipment and is never touched', () => {
  const b = barrage();
  _applyWeaponModifiers([b], mods([{ value: 0.5, labels: ['MG'] }, { value: 0.5 }]), LABELS);
  assert.equal(b.potential, 1);
});

test('proficiency ADDS to the potential factor and several rows stack', () => {
  const w = [surface(0)];
  _applyWeaponModifiers(w, mods([
    { value: 0.25, labels: ['MG'] }, { value: 0.15, slots: [1] },
  ]), LABELS);
  assert.equal(Math.round(w[0].potential * 1000) / 1000, 1.4);

  // 르 트리옹팡 11510 pays -30% on one slot for +20% on another; a big enough
  // negative must clamp rather than turn the weapon's damage inside out.
  const w2 = [surface(0)];
  _applyWeaponModifiers(w2, mods([{ value: -3, labels: ['MG'] }]), LABELS);
  assert.equal(w2[0].potential, 0);
});

const passives = JSON.parse(readFileSync(
  new URL('../../public/data/sim/fleet_sim_passive_skills.json', import.meta.url)));

const profRows = [];
for (const [id, s] of Object.entries(passives)) {
  for (const buffs of Object.values(s.levels || {})) {
    for (const b of buffs) if (b.attr === 'proficiencyRatio') profRows.push({ id, b });
  }
}

test('the emitted 숙련도 corpus keeps its shape', () => {
  const skills = new Set(profRows.map((r) => r.id));
  // A floor: new skills need no edit here.
  assert.ok(skills.size >= 103, `only ${skills.size} skills carry a 숙련도 row`);
  // The matcher applies a record with neither filter to every weapon on the ship. If one appears, look at it
  // before assuming that is right for it.
  assert.equal(profRows.filter((r) => !r.b.slots && !r.b.labels).length, 0);
  // 익스플로레이션 워드's buff_151051 is a 3-stack kill ladder. The extractor drops `onStack` effects on a stacking
  // buff, so its skill must not appear here at all.
  assert.equal(skills.has('151050'), false);
});

test('the gated share of the corpus is pinned', () => {
  const gated = new Set(profRows.filter((r) => r.b.gates?.length).map((r) => r.id));
  // A floor. A DROP means the self-cast lookup stopped finding gates and the sim applies an
  // equipment-conditional buff unconditionally, which no other assertion can see.
  assert.ok(gated.size >= 31, `only ${gated.size} gated skills`);
});
