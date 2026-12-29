/** Passives with a condition: who has to be in the fleet, where the ship stands, what it carries. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { evalGate, KNOWN_GATE_KEYS } from '../../public/js/engine/damage/battle-sim.gates.js';
import {
  calculateShipStats, passiveStates, scopedDamageBuffs, setup, resolvePassiveBuffs, sumCritBonuses, sumDamageBuffs, sumWeaponModifiers,
} from '../../public/js/simulators/fleet-sim.calc.js';
import { _applyCritBonuses, _applyDamageBuffs } from '../../public/js/simulators/fleet-sim.damage.js';
import { state as real } from './real-fleet.mjs';

/** A fleet of six, me in slot 3: [함종, 진영, tags, slot]. */
const member = ([shipType, nationality, tags, slot]) => ({ shipType, nationality, tags: new Set(tags), slot });
const FLEET = [[5, 1, ['BB-55'], 0], [6, 2, [], 2], [2, 1, ['Indy'], 3], [1, 4, [], 4], [1, 1, ['Portland'], 5]].map(member)
  .map((m, i) => ({ ...m, formation: ['onFlagShip', 'onUpperConsort', 'onLeader', 'onCenter', 'onRear'][i] }));
const unit = { fleet: FLEET, slot: 3, formation: 'onLeader', shipType: 2, nationality: 1, allyCount: 6 };
const read = (gate, u = unit) => evalGate(gate, u, new Set(['Indy']));
const target = (tokens, args) => read({ check_target: tokens, minTargetNumber: 1, ...args });

test('a fleet condition counts the ships of the fleet', () => {
  assert.equal(target(['TargetAllHelp', 'TargetShipTag'], { ship_tag_list: ['Portland'] }), true);
  assert.equal(target(['TargetAllHelp', 'TargetShipTag'], { ship_tag_list: ['QE'] }), false);
  assert.equal(target(['TargetAllHelp', 'TargetNationality'], { nationality: 1, minTargetNumber: 3 }), true);
  assert.equal(target(['TargetAllHelp', 'TargetNationality'], { nationality: 1, minTargetNumber: 4 }), false);
  assert.equal(target(['TargetAllHelp', 'TargetNationality'], { nationality: [2, 4], minTargetNumber: 2 }), true);
  assert.equal(target('TargetNationalityFriendly', { nationality: 4 }), true);
  assert.equal(target(['TargetShipTypeFriendly'], { ship_type_list: [6, 7] }), true);
  assert.equal(target(['TargetShipTypeFriendly'], { ship_type_list: [8] }), false);
  assert.equal(target(['TargetAllHelp'], { minTargetNumber: 5 }), true);
  assert.equal(target(['TargetAllHelp'], { minTargetNumber: 5, exceptCaster: true }), false);
  assert.equal(target(['TargetAllHelp', 'TargetShipTag'], { ship_tag_list: ['Indy'], exceptCaster: true }), false);
});

test('a condition on one ship, one row or one post reads just that', () => {
  assert.equal(target(['TargetSelf', 'TargetNationality'], { nationality: 1 }), true);
  assert.equal(target(['TargetSelf', 'TargetNationality'], { nationality: 2 }), false);
  assert.equal(target(['TargetSelf', 'TargetPlayerVanguardFleet']), true);
  assert.equal(target(['TargetPlayerMainFleet', 'TargetShipType'], { ship_type_list: [1] }), false);
  assert.equal(target(['TargetPlayerVanguardFleet', 'TargetShipType'], { ship_type_list: [1], minTargetNumber: 2 }), true);
  assert.equal(target(['TargetPlayerFlagShip', 'TargetShipTag'], { ship_tag_list: ['BB-55'] }), true);
  const at = (fleetPos, nationality) => target(['TargetFleetIndex', 'TargetNationalityFriendly'], { fleetPos, nationality });
  assert.deepEqual([at('Leader', 1), at('Leader', 4), at('Center', 4), at('UpperConsort', 2)], [true, false, true, true]);
  assert.equal(read({ posts: ['onLeader'] }), true);
  assert.equal(read({ posts: ['onCenter', 'onRear'] }), false);
});

test('what the fleet cannot answer is unknown, and a lone-ship unit reads as before', () => {
  assert.equal(target(['TargetAllHelp', 'TargetRandom']), 'unknown');
  assert.equal(target(['TargetAllHelp', 'TargetAttrCompare'], { attrCompare: 'a<b' }), 'unknown');
  const { fleet, ...alone } = unit;
  assert.ok(fleet);
  assert.equal(read({ check_target: ['TargetAllHelp', 'TargetShipTag'], minTargetNumber: 1, ship_tag_list: ['Portland'] }, alone), false);
});

// ---- the passive lane

const ship = (gid, over = {}) => ({ gid, type: 2, nationality: 1, tag_list: [], skill: { 100: {} }, ...over });
const withRows = (rows, over = {}) => setup({
  passiveSkillData: { 100: { name: 'x', target_mode: 'self', target_types: [], levels: { 1: rows }, ...over } },
  shipData: [], spWeaponData: null,
});
const ATK = { attr: 'cannonPower', value: 1500, type: 'ratio' };
const NEEDS_INDY = { check_target: ['TargetAllHelp', 'TargetShipTag'], minTargetNumber: 1, ship_tag_list: ['Indy'] };

test('a passive applies only while its condition holds, and any one of several is enough', () => {
  const me = ship(1);
  const indy = ship(2, { tag_list: ['Indy'], skill: {} });
  const count = (fleet) => resolvePassiveBuffs(me, fleet, 3).length;
  withRows([{ ...ATK, gates: [NEEDS_INDY] }]);
  assert.equal(count([null, null, null, me, null, null]), 0);
  assert.equal(count([null, null, null, me, indy, null]), 1);
  withRows([{ ...ATK, gates: [NEEDS_INDY, { posts: ['onLeader'] }] }]);
  assert.equal(count([null, null, null, me, null, null]), 1);
  assert.equal(count([null, null, null, indy, me, null]), 0, 'slot 3 is asked for, and it holds the other ship');
});

test('the condition is read on the ship that has the skill, not on the one that gets the buff', () => {
  const flagshipOnly = { ...ATK, gates: [{ posts: ['onFlagShip'] }] };
  withRows([flagshipOnly], { target_mode: 'fleet' });
  const nagato = ship(1);
  const other = ship(2, { skill: {} });
  assert.equal(resolvePassiveBuffs(other, [nagato, other, null, null, null, null], 1).length, 1);
  assert.equal(resolvePassiveBuffs(other, [other, nagato, null, null, null, null], 0).length, 0);
});

test('a condition nobody can check leaves the buff out and says so', () => {
  const me = ship(1);
  const fleet = [null, null, null, me, null, null];
  withRows([{ ...ATK, gates: [{ check_target: ['TargetAllHelp', 'TargetRandom'], minTargetNumber: 1 }] }]);
  assert.equal(resolvePassiveBuffs(me, fleet, 3).length, 0);
  assert.deepEqual([...passiveStates(fleet, 3)], [['100', 'unknown']]);
  withRows([{ ...ATK, gates: [NEEDS_INDY] }]);
  assert.deepEqual([...passiveStates(fleet, 3)], [['100', false]]);
  withRows([ATK, { ...ATK, gates: [NEEDS_INDY] }]);
  assert.deepEqual([...passiveStates(fleet, 3)], [['100', true]]);
});

test('a clause has its own recipients: a tag, the leader, or a row without the caster', () => {
  const me = ship(1);
  const plain = ship(2, { skill: {} });
  const queen = ship(3, { skill: {}, tag_list: ['QE'] });
  const gets = (row, fleet) => fleet.map((s, i) => (s && resolvePassiveBuffs(s, fleet, i).length ? i : -1)).filter((i) => i >= 0);
  const where = (row, fleet) => { withRows([{ ...ATK, ...row }], { target_mode: 'fleet' }); return gets(row, fleet); };
  assert.deepEqual(where({ tags: ['QE'] }, [queen, plain, null, me, null, null]), [0]);
  assert.deepEqual(where({ target: 'leader' }, [queen, null, null, null, plain, me]), [4]);
  assert.deepEqual(where({ target: 'vanguard_except_self' }, [queen, null, null, me, plain, null]), [4]);
});

test('a ship holds one copy of a buff, whoever gives it: the best one counts', () => {
  const [me, ally] = [ship(1), ship(2)];
  const values = (rows, fleet) => { withRows(rows, { target_mode: 'fleet' }); return resolvePassiveBuffs(me, fleet, 3).map((b) => b.value); };
  const both = [ally, null, null, me, null, null];
  assert.deepEqual(values([{ ...ATK, src: 101 }], both), [1500]);
  assert.deepEqual(values([{ ...ATK, src: 101 }, { ...ATK, src: 101, value: 800 }, { ...ATK, src: 102, value: 500 }], both), [1500, 500]);
  assert.deepEqual(values([{ ...ATK, src: 101 }, { ...ATK, src: 101, value: -400 }], both), [1500, -400]);
  const crit = { attr: 'cri', value: 0.1, type: 'flat', src: 101 };
  assert.deepEqual(values([{ ...crit, by: 'bullet', slots: [1] }, { ...crit, by: 'bullet', slots: [2] }], both), [0.1, 0.1]);
});

test('a stacking buff from several ships adds up to its limit', () => {
  const [me, ally] = [ship(1), ship(2)];
  withRows([{ ...ATK, value: 500, src: 101, most: 1500 }], { target_mode: 'fleet' });
  const value = (...fleet) => resolvePassiveBuffs(me, fleet, 3).map((b) => b.value);
  assert.deepEqual(value(null, null, null, me, null, null), [500]);
  assert.deepEqual(value(ally, null, null, me, null, null), [1000]);
  assert.deepEqual(value(ally, ally, ally, me, ally, null), [1500]);
});

test('a condition on the receiver is read on the receiver', () => {
  const [me, french] = [ship(1), ship(2, { skill: {}, nationality: 4 })];
  withRows([{ ...ATK, needs: [{ check_target: ['TargetSelf', 'TargetNationality'], minTargetNumber: 1, nationality: 4 }] }], { target_mode: 'fleet' });
  const fleet = [null, null, null, me, french, null];
  assert.deepEqual([3, 4].map((i) => resolvePassiveBuffs(fleet[i], fleet, i).length), [0, 1]);
});

test('a buff for one hull type goes by what the ship is after 개장', () => {
  const battleship = ship(1, { type: 5, retrofit: { type: 10 } });
  const gets = (types, retrofit) => { withRows([{ ...ATK, target: 'fleet', types }]); return resolvePassiveBuffs(battleship, [battleship], 0, [{ retrofit }]).length; };
  assert.deepEqual([gets([10], true), gets([5], true), gets([10], false), gets([5], false)], [1, 0, 0, 1]);
});

test('a tag handed out at the start counts for the conditions that ask for it', () => {
  const [me, ally] = [ship(1), ship(2, { skill: {}, nationality: 7 })];
  const asks = { check_target: ['TargetAllHelp', 'TargetShipTag'], minTargetNumber: 1, ship_tag_list: ['VOLGASN'] };
  const russian = { check_target: ['TargetSelf', 'TargetNationality'], minTargetNumber: 1, nationality: 7 };
  withRows([{ attr: 'tag', value: 'VOLGASN', target: 'flagship', needs: [russian] }, { ...ATK, gates: [asks] }]);
  const got = (flagship) => {
    const fleet = [flagship, null, null, me, null, null];
    return [resolvePassiveBuffs(me, fleet, 3).map((b) => b.attr), passiveStates(fleet, 3).get('100')];
  };
  assert.deepEqual(got(ally), [['cannonPower'], true]);
  assert.deepEqual(got(ship(3, { skill: {} })), [[], false]);
});

test('a damage bonus for some shots stays off the others', () => {
  const rows = [{ attr: 'damageRatioBullet', value: 0.1 }, { attr: 'damageRatioBullet', value: 0.15, by: 'torpedo' },
    { attr: 'damageRatioByAmmoType_3', value: 0.12, by: 'bullet', slots: [1] }, { attr: 'cri', value: 1, by: 'bullet' }];
  assert.deepEqual([sumDamageBuffs(rows).bullet, sumDamageBuffs(rows).byAmmo], [0.1, {}]);
  const [gun, torpedo, bomb] = [{ equipSlot: 0, weaponType: 1, ammoType: 3 }, { equipSlot: 1, weaponType: 16, ammoType: 5 }, { equipSlot: 0, plane: true, ammoType: 3 }];
  _applyDamageBuffs([gun, torpedo, bomb], { ...sumDamageBuffs(rows), scoped: scopedDamageBuffs(rows) });
  assert.deepEqual([gun, torpedo, bomb].map((d) => [d.damageRatio, d.ammoDamageRatio]), [[0.1, 0.12], [0.25, 0], [0.1, 0]]);
});

test('a buff for one post reaches the ship that stands there', () => {
  const [me, other] = [ship(1), ship(2, { skill: {} })];
  const fleet = [other, null, other, me, other, other];
  const where = (target) => { withRows([{ ...ATK, target }]); return fleet.flatMap((s, i) => (s && resolvePassiveBuffs(s, fleet, i).length ? [i] : [])); };
  assert.deepEqual(['flagship', 'upper', 'lower', 'leader', 'center', 'rear'].map(where), [[0], [2], [], [3], [4], [5]]);
});

test('a condition inside a condition: both have to hold', () => {
  const me = ship(1);
  const indy = ship(2, { tag_list: ['Indy'], skill: {} });
  const atMostTwo = { check_target: ['TargetAllHelp'], maxTargetNumber: 2 };
  withRows([{ ...ATK, gates: [[atMostTwo, NEEDS_INDY]] }]);
  const applies = (...others) => passiveStates([null, null, null, me, ...others], 3).get('100');
  assert.deepEqual([applies(null, null), applies(indy, null), applies(indy, ship(3))], [false, true, false]);
  const nobodyKnows = { check_target: ['TargetAllHelp', 'TargetRandom'], minTargetNumber: 1 };
  withRows([{ ...ATK, gates: [[nobodyKnows, NEEDS_INDY]] }]);
  assert.deepEqual([applies(null, null), applies(indy, null)], [false, 'unknown']);
});

test('a stacking buff grows with each matching ship, up to its limit', () => {
  const me = ship(1);
  const [ally, foreign] = [ship(2, { skill: {} }), ship(3, { skill: {}, nationality: 4 })];
  const perShip = { check_target: 'TargetNationalityFriendly', minTargetNumber: 1, nationality: 1 };
  const value = (fleet, gate = perShip) => {
    withRows([{ ...ATK, value: 500, stack: 3, gates: [gate] }]);
    return resolvePassiveBuffs(me, fleet, 3).map((b) => b.value);
  };
  assert.deepEqual(value([foreign, null, null, me, null, null]), [500]);
  assert.deepEqual(value([ally, null, null, me, foreign, null]), [1000]);
  assert.deepEqual(value([ally, ally, ally, me, ally, null]), [1500]);
  assert.deepEqual(value([foreign, null, null, me, null, null], { ...perShip, exceptCaster: true }), []);
  // The count comes from the last condition of a chain.
  assert.deepEqual(value([ally, null, null, me, foreign, null], [{ check_target: ['TargetAllHelp'], minTargetNumber: 3 }, perShip]), [1000]);
});

// ---- crit

const WEAPONS = () => ({
  gun: { equipSlot: 0, weaponType: 23, attackAttribute: 'cannon' },
  second: { equipSlot: 1, weaponType: 2, attackAttribute: 'cannon' },
  torpedo: { equipSlot: 1, weaponType: 3, attackAttribute: 'torpedo' },
  plane: { equipSlot: 2, attackAttribute: 'air', plane: true },
  barrage: { weaponType: 1, attackAttribute: 'cannon' },
});
const crit = (buffs) => {
  const w = WEAPONS();
  _applyCritBonuses(Object.values(w), sumCritBonuses(buffs));
  return Object.fromEntries(Object.entries(w).filter(([, d]) => d.critRate || d.critDamage).map(([k, d]) => [k, [d.critRate, d.critDamage]]));
};

test('a crit bonus reaches the shots it names', () => {
  const row = { attr: 'cri', value: 0.2, type: 'flat', skill: '1' };
  assert.deepEqual(Object.keys(crit([{ ...row, by: 'bullet', slots: [1] }])), ['gun']);
  assert.deepEqual(Object.keys(crit([{ ...row, by: 'bullet' }])), ['gun', 'second', 'torpedo', 'barrage']);
  assert.deepEqual(Object.keys(crit([{ ...row, by: 'bullet', slots: [-1] }])), ['barrage']);
  assert.deepEqual(Object.keys(crit([{ ...row, by: 'torpedo' }])), ['torpedo']);
  assert.deepEqual(Object.keys(crit([{ ...row, by: 'plane' }])), ['plane']);
  assert.deepEqual(Object.keys(crit([row])), ['gun', 'second', 'torpedo', 'plane', 'barrage']);
  assert.deepEqual(crit([{ ...row, by: 'bullet', slots: [1] }, { ...row, attr: 'criDamage', value: 0.5, by: 'bullet', slots: [1] }]).gun, [0.2, 0.5]);
});

test('철갑탄 effects do not stack: the largest counts', () => {
  const shell = (skill, value) => ({ attr: 'criDamage', value, type: 'flat', by: 'bullet', slots: [1], skill });
  assert.deepEqual(crit([shell('6190', 0.15), shell('6200', 0.25)]).gun, [0, 0.25]);
  assert.deepEqual(crit([shell('6200', 0.25), shell('11150', 0.3)]).gun, [0, 0.55]);
});

// ---- the committed data

const by = (name) => real.shipData.find((s) => s.name === name);
const rowsOf = (id) => Object.values(real.passiveSkillData[id].levels).at(-1);

test('every condition in the data uses keys evalGate knows', () => {
  // evalGate silently PASSES a key that is in neither of its lists.
  const keys = new Set(Object.values(real.passiveSkillData).flatMap((s) => Object.values(s.levels).flat())
    .flatMap((r) => (r.gates || []).flat()).flatMap(Object.keys));
  assert.deepEqual([...keys].filter((k) => !KNOWN_GATE_KEYS.has(k)), []);
  assert.ok(keys.has('posts') && keys.has('ship_tag_list') && keys.has('label'));
  // A stacking row counts the ships of its one condition.
  const growing = Object.values(real.passiveSkillData).flatMap((s) => Object.values(s.levels).flat()).filter((r) => r.stack);
  assert.ok(growing.length > 100 && growing.every((r) => r.gates.length === 1 && [r.gates[0]].flat().at(-1).check_target));
});

test('a condition on gear reads what the ship wears', () => {
  setup(real);
  const buffs = (name, slot, equips) => {
    const cfg = { gid: by(name).gid, equips: equips.map((id) => id && { id, level: 0 }) };
    const place = (v) => [0, 1, 2, 3, 4, 5].map((i) => (i === slot ? v : null));
    return resolvePassiveBuffs(by(name), place(by(name)), slot, place(cfg)).map((b) => `${b.skill} ${b.attr}`);
  };
  const [CL_GUN, DIVE_BOMBER, HAMMER_OF_ANSHAN] = [12140, 19040, 3300];
  // 엠덴 15510: a CL gun in slot 2. 프리드리히 18240: 「내구도 30% 이하」, and HP is pinned at 100%.
  assert.ok(buffs('엠덴', 3, [null, CL_GUN]).includes('15510 proficiencyRatio'));
  assert.ok(!buffs('엠덴', 3, [CL_GUN]).includes('15510 proficiencyRatio'));
  assert.ok(!buffs('프리드리히 데어 그로세', 0, []).includes('18240 proficiencyRatio'));
  // 아퀼라 14380: 폭격기 in slot 2, for the damage, the airstrike time and the one that is ready at the start.
  assert.deepEqual(buffs('아퀼라', 0, [null, DIVE_BOMBER]).filter((b) => b.startsWith('14380')),
    ['14380 damageRatioBullet', '14380 weaponReloadRatio', '14380 airstrikeReady']);
  assert.deepEqual(buffs('아퀼라', 0, [DIVE_BOMBER]).filter((b) => b.startsWith('14380')), []);
  // 사신의 인 6480: 안샨급 only.
  assert.ok(buffs('안샨', 3, [null, null, null, HAMMER_OF_ANSHAN]).includes('6480 slotDamageRatio'));
  assert.ok(!buffs('엠덴', 3, [null, null, null, HAMMER_OF_ANSHAN]).includes('6480 slotDamageRatio'));
});

test('gear can ask what its wearer is, and how near the enemy stands', () => {
  setup(real);
  const [SEIRAN, AWAKENING_ORB, TEMPESTA_FLAG] = [39300, 89240, 150020];
  const buffs = (name, slot, id) => {
    const at = (v) => [0, 1, 2, 3, 4, 5].map((i) => (i === slot ? v : null));
    const cfg = { gid: by(name).gid, equips: [null, null, null, { id, level: 0 }] };
    return resolvePassiveBuffs(by(name), at(by(name)), slot, at(cfg)).map((b) => b.skill);
  };
  assert.ok(buffs('이13', 3, SEIRAN).includes('6370'), '잠수항모');
  assert.ok(!buffs('엔터프라이즈', 0, SEIRAN).includes('6370'));
  assert.ok(buffs('호노카', 0, AWAKENING_ORB).includes('6720'), 'DOA 콜라보');
  assert.ok(!buffs('네바다', 0, AWAKENING_ORB).includes('6720'));
  // 「반경 거리 20 이내에 적함」: no row stands that near, so this is a plain no.
  const flag = { gid: by('엠덴').gid, equips: [{ id: TEMPESTA_FLAG, level: 0 }] };
  assert.equal(passiveStates([null, null, null, by('엠덴')], 3, [null, null, null, flag]).get('60440'), false);
});

test('플래셔 leads the 잠수함대, or brings a second 가토급', () => {
  setup(real);
  const [FLASHER, GATO, OTHER] = ['플래셔', '데이스', '노틸러스'].map(by);
  const got = (fleet, sub = true) => fleet.filter((s) => s && resolvePassiveBuffs(s, fleet, -1, null, sub)
    .some((b) => b.skill === '17420' && b.attr === 'torpedoPower')).map((s) => s.name);
  assert.deepEqual(got([FLASHER, OTHER, null]), ['플래셔']);
  assert.deepEqual(got([null, FLASHER, OTHER]), ['플래셔'], 'the first ship leads, wherever the gap is');
  assert.deepEqual(got([OTHER, FLASHER, null]), []);
  assert.deepEqual(got([OTHER, FLASHER, GATO]), ['플래셔', '데이스']);
  assert.deepEqual(got([FLASHER, OTHER, null], false), [], '지원함대 has no flagship');
  // The three posts are no 주력 or 전열.
  withRows([{ ...ATK, target: 'main' }], { target_mode: 'fleet' });
  assert.equal(resolvePassiveBuffs(ship('a'), [ship('a'), null, null], -1, null, true).length, 0);
});

test('비스마르크: 주포 always crits, and 티르피츠 alone gets the +40%', () => {
  assert.ok(rowsOf('12120').some((r) => r.attr === 'cri' && r.value === 1 && r.slots.includes(1)));
  const tirpitz = by('티르피츠');
  const gneisenau = by('그나이제나우');
  const fleet = [by('비스마르크'), tirpitz, gneisenau, null, null, null];
  const plus40 = (s, slot) => resolvePassiveBuffs(s, fleet, slot).some((b) => b.skill === '12140' && b.value === 0.4);
  setup(real);
  assert.deepEqual([plus40(tirpitz, 1), plus40(gneisenau, 2)], [true, false]);
});

test('비스마르크: a 경순 gun in the 부포 slot costs her 35% there', () => {
  setup(real);
  const ship = by('비스마르크');
  const gun = (type) => ({ id: Object.values(real.equipFullData).find((e) => e.type === type).id, level: 0 });
  const mods = (type) => sumWeaponModifiers(resolvePassiveBuffs(ship, [ship, null, null, null, null, null], 0,
    [{ gid: ship.gid, equips: [null, gun(type)] }])).damageBySlot;
  assert.deepEqual([mods(2), mods(1)], [{ 2: -0.35 }, {}]);
});

const lineup = (...names) => names.map((n) => n && by(n));
const from = (skill, fleet, slot) => Object.fromEntries(resolvePassiveBuffs(fleet[slot], fleet, slot)
  .filter((b) => b.skill === skill).map((b) => [b.attr, b.value]));

test('buffs that grow with each ally, on real fleets', () => {
  setup(real);
  // 에식스 11650: 항공 +5% per 이글 유니온 carrier, herself included.
  assert.equal(from('151480', lineup('에식스', '엔터프라이즈', '일러스트리어스', null, null, null), 0).airPower, 1000);
  // 프린스 오브 웨일즈 10540: three 이글 유니온 ships at most, and she is not one.
  const pow = (...others) => from('10540', lineup(...others.slice(0, 2), '프린스 오브 웨일즈', ...others.slice(2)), 2).cannonPower;
  assert.equal(pow('엔터프라이즈', null, '포틀랜드', null, null), 2000);
  assert.equal(pow(null, null, null, null, null), undefined);
  // 키로프·META 801030: five stacks at once in a fleet of one or two, else one per other ship.
  const kirov = (...others) => from('801030', lineup(null, null, null, '키로프·META', ...others), 3).cannonPower;
  assert.deepEqual([kirov(), kirov('포틀랜드'), kirov('포틀랜드', '엠덴')], [2500, 2500, 1000]);
  // 클레오파트라 151280: 크리티컬율 +8% per 선봉 ship.
  assert.equal(from('151280', lineup('네바다', null, null, '클레오파트라', '엠덴', null), 3).cri, 0.16);
});

test('에밀 베르탱 5061: only destroyers beside her, one or two', () => {
  setup(real);
  const on = (...others) => passiveStates(lineup(null, null, null, '에밀 베르탱', ...others), 3).get('5061');
  assert.deepEqual([on('안샨', '푸슌'), on('안샨'), on('안샨', '엠덴'), on()], [true, true, false, false]);
});

test('노스캐롤라이나 10990: her 포격 grows by a share of her 대공', () => {
  setup(real);
  const ship = by('노스캐롤라이나');
  const slot = { gid: ship.gid, level: 125, equips: [] };
  const plain = calculateShipStats(slot, null, [], ship);
  const share = resolvePassiveBuffs(ship, [ship], 0).filter((b) => b.skill === '10990');
  const { stats, breakdown } = calculateShipStats(slot, null, share, ship);
  const gain = plain.stats.antiair * 0.3;
  assert.ok(Math.abs(stats.firepower - plain.stats.firepower - gain) <= 1, `${stats.firepower} vs ${plain.stats.firepower} + ${gain}`);
  assert.equal(stats.antiair, plain.stats.antiair);
  assert.equal(breakdown.firepower.buffFlat, Math.floor(gain), 'no "30%" beside a 포격 that did not grow by 30%');
  assert.equal(breakdown.firepower.buffRatio, 0);
});
