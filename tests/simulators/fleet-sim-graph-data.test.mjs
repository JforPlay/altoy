import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateReloadTime } from '../../public/js/engine/damage/index.js';

const read = (file) => JSON.parse(readFileSync(new URL(`../../public/data/sim/${file}`, import.meta.url)));
const graph = read('fleet_sim_graph.json');

// A class outside this set means the pruner's KEEP_ARGS moved without the sim's dispatch table (battle-sim.js
// `apply`), and the sim would silently ignore it.
const CLASSES = new Set([
  'BattleBuffCastSkill', 'BattleBuffCastSkillRandom', 'BattleBuffAddBuff',
  'BattleBuffCount', 'BattleBuffAddTag', 'BattleSkillFire', 'BattleSkillFireSupport',
  'BattleSkillAddBuff', 'BattleBuffCancelBuff', 'BattleBuffCleanse', 'BattleSkillEditTag',
  'BattleBuffNewWeapon', 'BattleSkillConsumeBuff', 'BattleSkillWeaponFire',
]);

test('the graph is two node tables of pruned effects', () => {
  assert.ok(Object.keys(graph.b).length > 2000, `too few buffs: ${Object.keys(graph.b).length}`);
  assert.ok(Object.keys(graph.s).length > 2000, `too few skills: ${Object.keys(graph.s).length}`);
  for (const [id, node] of Object.entries({ ...graph.b, ...graph.s })) {
    assert.ok(Array.isArray(node.e) && node.e.length, `${id} has no effects`);
    for (const e of node.e) {
      assert.ok(CLASSES.has(e.ty), `${id} carries unknown class ${e.ty}`);
      assert.equal(typeof e.a, 'object', `${id} effect has no arg object`);
    }
  }
});

// A kept buff pointing at a dropped payload branch is CORRECT: the sim returns early on an absent node by
// design. Only the other direction must hold.
test('every weapon-firing skill is reachable from some buff in the graph', () => {
  const targeted = new Set();
  for (const node of Object.values(graph.b)) {
    for (const e of node.e) {
      if (e.a.skill_id != null) targeted.add(String(e.a.skill_id));
      for (const s of e.a.skill_id_list || []) targeted.add(String(s));
    }
  }
  for (const node of Object.values(graph.s)) {
    for (const e of node.e) {
      if (e.a.buff_id != null && graph.b[String(e.a.buff_id)]) {
        for (const e2 of graph.b[String(e.a.buff_id)].e) {
          if (e2.a.skill_id != null) targeted.add(String(e2.a.skill_id));
        }
      }
    }
  }
  const stranded = Object.entries(graph.s)
    .filter(([id, n]) => n.e.some((e) => e.ty === 'BattleSkillFire' || e.ty === 'BattleSkillFireSupport'))
    .filter(([id]) => !targeted.has(id) && !graph.b[id])
    .map(([id]) => id);
  assert.deepEqual(stranded.slice(0, 20), [], `${stranded.length} weapon-firing skills unreachable`);
});

test('the canonical roots survived, and no skill was invented', () => {
  for (const id of ['29081', '1011000', '150020', '15290']) {
    assert.ok(graph.b[id], `buff_${id} missing`);
  }
  // The engine applies this passive as buff_150020; the config has no skill_150020 and the pruner must not
  // manufacture one.
  assert.equal(graph.s['150020'], undefined);
});

test('a root buff node carries its Korean skill name', () => {
  assert.equal(graph.b['29081'].n, '전탄 발사 - 재블린I');
});

test('most tags a gate reads are stampable by a buff the graph kept', () => {
  const tagsOf = (a) => [].concat(a.tag_list || [], a.tag || []).map(String);
  const required = new Set();
  const stampable = new Set();
  for (const node of [...Object.values(graph.b), ...Object.values(graph.s)]) {
    for (const e of node.e) {
      for (const t of [].concat(e.a.ship_tag_list || [])) required.add(String(t));
      if (e.ty === 'BattleBuffAddTag') for (const t of tagsOf(e.a)) stampable.add(t);
    }
  }
  const covered = [...required].filter((t) => stampable.has(t)).length;
  // 82 of ~202 are ship identity / engine-side and are stamped by nothing. Below half means the closure lost
  // its tag-stamping seed.
  assert.ok(covered / required.size > 0.5,
    `only ${covered}/${required.size} gate tags are stampable — tag seed lost?`);
});

test('워싱턴 1011000 keeps BOTH cast branches — the record format could hold one', () => {
  const e = graph.b['1011000'].e;
  const casts = e.filter((x) => x.ty === 'BattleBuffCastSkill' && x.a.skill_id === 1011000);
  const adds = e.filter((x) => x.ty === 'BattleBuffAddBuff');
  assert.equal(casts.length, 1, 'the 10s opener cast');
  assert.ok(adds.some((x) => String(x.a.buff_id) === '1011005'), 'the 20s branch-2 adder');
});

// A count back near 20 means the closure dropped the removal-only rule: those are the ones kept for another
// reason.
test('removal-only buffs survive the prune when they strip a live buff', () => {
  const REMOVAL = new Set(['BattleBuffCleanse', 'BattleBuffCancelBuff']);
  const removalOnly = Object.entries(graph.b).filter(([, n]) => n.e.every((e) => REMOVAL.has(e.ty)));
  assert.ok(removalOnly.length > 40, `only ${removalOnly.length} removal-only buffs kept`);
  // 드미트리 190006 is the canonical one: its cleanse of the 1s tag holder 190008 is
  // the only thing that closes her onUpdate cast's window.
  const dmitri = graph.b['190006'];
  assert.ok(dmitri, 'buff_190006 missing');
  assert.deepEqual(dmitri.e.map((e) => e.ty), ['BattleBuffCleanse']);
  assert.ok(dmitri.e[0].a.buff_id_list.includes(190008), 'must strip the tag holder 190008');
  assert.ok(graph.b['190008'], 'the buff it strips must itself be live');
});

// The sim fires a mounted weapon once per mounting (battle-sim.js `apply`) and never turns a beam.
test('a mounted weapon has no second attack before its buff ends', () => {
  const weapons = read('weapon_property.json');
  const barrages = read('barrage_template.json');
  const bullets = read('bullet_template.json');
  const weapon = (id) => ((r) => (r.base && r.base !== Number(id) ? { ...weapon(r.base), ...r } : r))(weapons[id]);
  let timed = 0;
  for (const [id, node] of Object.entries(graph.b)) {
    for (const { ty, a } of node.e) {
      if (ty !== 'BattleBuffNewWeapon' || !node.t) continue;
      const w = weapon(a.weapon_id);
      // At 300 장전, more than any ship has here.
      const { aim_time = 0, attack_time = 0 } = bullets[w.bullet_ID[0]].extra_param;
      assert.ok(aim_time + attack_time + calculateReloadTime(w.reload_max, 300) > node.t, `buff ${id}, weapon ${a.weapon_id}`);
      if (w.type === 24) for (const b of w.barrage_ID) assert.equal(barrages[b].delta_angle, 0, `beam ${b} turns`);
      timed++;
    }
  }
  assert.ok(timed > 25, `${timed} timed mountings`);
  assert.equal(graph.b['17947'].e[0].a.cri, 1, '모가도르: the stab always crits');
});

test('the skills that fire her own weapon once more name one the page knows', () => {
  const kinds = Object.values(graph.s).flatMap((n) => n.e).filter((e) => e.ty === 'BattleSkillWeaponFire').map((e) => e.a.weaponType);
  // 'Aircraft' is 이404 alone: 잠수함대 is not in the damage sim. 'ChargeWeapon' (전함 주포) would need a line in OWN_SALVO.
  assert.deepEqual([...new Set(kinds)].sort(), ['AirAssist', 'Aircraft', 'OtherWeapon', 'TorpedoWeapon']);
  assert.ok(graph.b['2051'], '어뢰 연사');
});

test('what waits for hits is in the data, and counts hits', () => {
  const edges = Object.values(graph.b).flatMap((n) => n.e);
  const shots = Object.values(graph.s).flatMap((n) => n.e).filter((e) => e.a.equip_index != null).map((e) => e.a.equip_index);
  for (const index of [18950, 801650]) assert.ok(shots.includes(index), `a barrage counts its own hits by ${index}`);   // 비토리오, 호넷·META
  assert.ok(graph.s['802444'].e.some((e) => e.ty === 'BattleSkillConsumeBuff' && e.a.consume_count === 15), '르 테리블·META spends 15 hits');
  // battlebuffcount.lua onBulletHit adds up the DAMAGE of a hit, which the sim does not know.
  assert.deepEqual(edges.filter((e) => e.ty === 'BattleBuffCount' && e.tr?.includes('onBulletHit')), []);
});
