/**
 * The KR description states the cadence in prose, so it is a free oracle over the whole table. The parser
 * emits nothing rather than a guess: a phrasing it declines is a skipped check, one it mis-reads is a false
 * alarm.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBattleSim } from '../../public/js/engine/damage/battle-sim.js';
import { unitTags } from '../../public/js/engine/damage/targets.js';
import { reachableWeapons } from '../../public/js/simulators/fleet-sim.damage.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const graph = read('../../public/data/sim/fleet_sim_graph.json');
const names = read('../../public/data/sim/skill_data_template.json');
const ships = read('../../public/data/ship_info_data.json');

const RE_PLACEHOLDER = /\$(\d+)/g;
// Without the lookbehind, `(\d+)초` matches the `5` inside `0.5초마다`.
const RE_PERIOD = /(?:매[\s ]*)?(?<![\d.])(\d+)[\s ]*초[\s ]*(?:마다|만다)/g;
// `N회` alone is a volley size or a stack cap; a threshold closes with `…마다` or a bare `…시`, and the bridge to
// it may not cross `,` `.`, a digit or `초` (it would borrow the `마다` of a neighbouring `N초마다`). `중첩` is
// excluded: a stack ladder is not a firing threshold (12090).
const RE_COUNT = new RegExp(
  '(\\d+)[\\s\\u00a0]*[회번](?![\\s\\u00a0]*중첩)[^,.\\n초\\d]{0,8}?마다'
  + '|(\\d+)[\\s\\u00a0]*[회번][\\s\\u00a0]*(?:발사|공격|사격|타격)[\\s\\u00a0]*시(?=[\\s\\u00a0,]|$)', 'g');
// A conditional variant states its own threshold as a reduction rather than a
// cadence ("발동에 필요한 주포 공격 횟수 6회로 감소"), and it is that variant the
// config casts under its own skill id — 트렌토 25213 / 스킬라 29982.
const RE_COUNT_MOD = /횟수[\s ]*(\d+)[\s ]*회?[\s ]*(?:로|으로)[\s ]*(?:감소|증가)/g;
const RE_OPENING = /(?:전투[\s ]*(?:개시|시작|진입)|정찰[\s ]*완료)[\s ]*(?:후[\s ]*)?(\d+)[\s ]*초[\s ]*(?:후|뒤)/g;
// A numberless cadence corroborates the KIND only, so it stays out of the cadence set. No digits in the gap:
// "주포 15회 발사 시" is a THRESHOLD. `완료` is in the verb set because 장전 완료 and 발사 are the same event in auto
// battle (괴츠 152330).
const RE_ON_FIRE = /(?:주포|부포|어뢰|뇌격)[^,.\n\d]{0,12}?(?:공격|발사|발동|사격|완료)[\s ]*시(?!마다)/;
const RE_ON_AIR = /(?:항공[\s ]*공격|공중[\s ]*지원|항공[\s ]*지원)[^,.\n\d]{0,8}?시(?!마다)/;
const ANY = '*'; // cadence-set entry meaning "this kind, any number"
// The clause must be about firing: the nearest `N초마다` is as often a stat buff (12090), a damage-over-time
// tick (150890) or a rate cap (16020) as it is the barrage.
const RE_FIRING_CLAUSE = /(탄막|공격|발사|사격|전개|발동|어뢰|폭격|소환|살포|부설|실시|정찰|스캔|사용|시전)/;
const RE_RATE_CAP = /^[\s ]*(?:최대[\s ]*)?\d+[\s ]*회만/;

/**
 * The literal for `$N` lives in `desc_add[N-1]`, one `[value, delta]` row per level, so max level is the last
 * row. A value that is not a bare integer becomes `?`: a raw `$1` would let `RE_PERIOD` read the
 * placeholder's own index as the period.
 */
function resolveDesc(entry) {
  const desc = (entry && entry.desc) || '';
  const add = (entry && entry.desc_add) || [];
  return desc.replace(RE_PLACEHOLDER, (_m, d) => {
    const i = Number(d) - 1;
    const tbl = i < add.length && Array.isArray(add[i]) ? add[i] : null;
    const last = tbl && tbl.length ? tbl[tbl.length - 1] : null;
    const v = Array.isArray(last) && last.length ? last[0] : null;
    return typeof v === 'string' && /^\d+$/.test(v) ? v : '?';
  });
}

/**
 * Scoped to the rest of the SENTENCE: the verb can sit anywhere in it, and a fixed window cuts it off or
 * reaches into the next clause.
 */
function statesFiring(line, m) {
  const tail = line.slice(m.index + m[0].length).split('.')[0];
  return RE_FIRING_CLAUSE.test(tail) && !RE_RATE_CAP.test(tail);
}

/**
 * A SET, not one value: a description covers the whole kit and does not say which clause belongs to the
 * barrage (17630, 14930). Openings come only from lines that also state a period: later paragraphs describe
 * other effects with their own delays (요크타운II 16220).
 */
function expectedFromText(entry) {
  const txt = resolveDesc(entry);
  const cadences = new Set();
  for (const m of txt.matchAll(RE_COUNT)) cadences.add(`count|${Number(m[1] ?? m[2])}`);
  for (const m of txt.matchAll(RE_COUNT_MOD)) cadences.add(`count|${Number(m[1])}`);
  if (RE_ON_FIRE.test(txt)) cadences.add(`fire|${ANY}`);
  if (RE_ON_AIR.test(txt)) cadences.add(`air|${ANY}`);
  const openings = new Set();
  for (const line of txt.split('\n')) {
    const periods = new Set();
    for (const m of line.matchAll(RE_PERIOD)) if (statesFiring(line, m)) periods.add(Number(m[1]));
    for (const n of periods) cadences.add(`timer|${n}`);
    if (periods.size) for (const m of line.matchAll(RE_OPENING)) openings.add(Number(m[1]));
  }
  return { cadences, openings };
}

/**
 * Kinds: `count` (주포 N회마다), `fire` (발사 시), `air` (항공 공격 시), `timer` (N초마다), `once` (no recurrence).
 * Split once/timer on `period`, not on `activations > 1.5`: 민스크 4081 recurs every 15 s at 30% and lands only
 * 1.5.
 */
const FIRE_TRIGGERS = new Set(['onFire', 'onChargeWeaponFire', 'onTorpedoWeaponFire',
  'onWeaponSteday', 'onChargeWeaponReady']);
const AIR_TRIGGERS = new Set(['onAllInStrike', 'onAllInStrikeSteady', 'onAirAssistReady']);

function rowCadence(row) {
  if (row.trigger === 'onBattleBuffCount') return { k: 'count', n: row.countTarget, d: row.first };
  if (FIRE_TRIGGERS.has(row.trigger)) return { k: 'fire', n: row.period, d: row.first };
  if (AIR_TRIGGERS.has(row.trigger)) return { k: 'air', n: row.period, d: row.first };
  if (row.trigger === 'onStartGame' || row.trigger === 'onAttach') {
    return { k: row.period > 0 ? 'timer' : 'once', n: row.period, d: row.first };
  }
  return { k: 'timer', n: row.period, d: row.first };
}

/**
 * 78 s = a META 80 s limit minus the 2 s approach. One event per volley carries every name it raises: an edge
 * listing two must fire once. `spEquipped` is on for BOTH corpora, or `check_spweapon` rows silently drop out
 * of the gate's coverage.
 */
/**
 * REAL records of one IJN build (nationality 3): every equip carries a `label`, and bare type numbers would
 * fail all the `label` edges and park them in `silent`. The probe is one build, not a union, so other label
 * sets fail honestly.
 * 31080 100mm 2연장 98식 고각포改
 * 36360 96식 25mm 3연장 폭풍피격기포
 * 38240 류세이
 */
const EQUIPS = [
  { id: 31080, type: 1, label: ['IJN', 'DD', 'MG', 'HE'] },
  { id: 36360, type: 6, label: ['IJN', 'ST', 'AA'] },
  { id: 38240, type: 8, label: ['IJN', 'CV', 'TB'] },
];

function ctx() {
  const window = 78;
  const events = [];
  for (let t = 3; t <= window; t += 3) {
    events.push({ t, names: ['onFire', 'onChargeWeaponFire', 'onChargeWeaponReady', 'onWeaponSteday'],
      slot: 1, attr: 'cannon' });
  }
  for (let t = 20; t <= window; t += 20) {
    events.push({ t, names: ['onFire', 'onTorpedoWeaponFire', 'onManualMissileFire', 'onWeaponSteday'], slot: 2, attr: 'torpedo' });
  }
  for (let t = 12; t <= window; t += 12) {
    events.push({ t, names: ['onAllInStrike', 'onAllInStrikeSteady', 'onAirAssistReady'], slot: 1, attr: 'air' });
  }
  return { window, events,
    unit: {
      // One post and one target, like the rest of the probe: 기함 against 중장갑.
      formation: 'onFlagShip', targetArmor: 3, enemyDistances: [90, 95, 100, 105], equipIds: EQUIPS.map((e) => e.id),
      equipTypes: EQUIPS.map((e) => e.type), equipLabels: EQUIPS.map((e) => e.label),
      nationality: 3, shipType: 4, spEquipped: true, allyCount: 6, tags: [],
    } };
}

/**
 * Only the tag set changes per ship: only `ship_tag_list` reads it, and varying 함종 / 진영 / loadout would move
 * rows for unrelated reasons.
 */
const shipCtx = (tagList) => ({
  ...SIM_CTX,
  unit: { ...SIM_CTX.unit, tags: unitTags(SIM_CTX.unit.shipType, SIM_CTX.unit.nationality, tagList) },
});

const SIM_CTX = ctx();

/**
 * Tolerance on a period only: a row carries a float on a 1/30 s clock. COUNT thresholds stay EXACT: an
 * off-by-one there is a real disagreement.
 */
const TOL = 0.35;

const numberMatches = (numeric, kinds, n) => {
  if (n == null) return false;
  for (const [k, v] of numeric) {
    if (!kinds.has(k)) continue;
    if (k === 'count' ? v === n : Math.abs(v - n) <= TOL) return true;
  }
  return false;
};

/**
 * THE UNIT IS THE SKILL: it fails when none of its claims answers a cadence the prose states. Do not score
 * each firing occasion, the prose does not enumerate them all (엘리제 106490, 루루티에 103060). `kindOnly` counts
 * passes where the text stated no number to compare.
 */
function checkAgainstText(claims, corrections) {
  let agree = 0; let checked = 0; let skipped = 0; let kindOnly = 0;
  const disagree = [];
  const bySkill = new Map();
  for (const c of claims) {
    const g = bySkill.get(c.sid);
    if (g) g.push(c); else bySkill.set(c.sid, [c]);
  }
  for (const [sid, group] of bySkill) {
    const { cadences, openings } = expectedFromText(names[sid] || {});
    // Met when ANY of the skill's claims lands on it: the opener and the recurrence can be DIFFERENT weapons
    // (15240 키예프, 1090090 콘테 디 카보우르). A barrage delayed by a whole cycle still fails.
    const openingMet = [...openings].some((o) => group.some((c) => Math.abs(o - c.d) <= TOL));
    const numeric = [...cadences]
      .map((c) => c.split('|'))
      .filter(([, v]) => v !== ANY)
      .map(([k, v]) => [k, Number(v)]);
    const anyCorroborated = group.some((c) => c.alts.some((g) => cadences.has(`${g.k}|${ANY}`)));
    if (!(anyCorroborated || numeric.length)) { skipped += 1; continue; }
    checked += 1;
    let ok = false; let byNumber = false; let sawNumber = false;
    for (const { alts } of group) {
      for (const got of alts) {
        const corroborated = cadences.has(`${got.k}|${ANY}`);
        // `fire` and `timer` are both "every N seconds" in prose; accept either. The `ANY` corroboration is
        // kind-exact on purpose: it is no evidence about a number.
        const kinds = new Set([got.k]);
        if (got.k === 'timer' || got.k === 'fire') { kinds.add('timer'); kinds.add('fire'); }
        const num = numberMatches(numeric, kinds, got.n);
        sawNumber = sawNumber || num;
        let pass = corroborated || num;
        // Check `d` only when the claim's own number matched: one that agreed by kind alone matched some
        // OTHER clause, whose opening is not its own (인디애나 150290).
        if (num && openings.size && (got.k === 'timer' || got.k === 'fire')
            && !openingMet) pass = false;
        if (pass) { ok = true; byNumber = num; break; }
      }
      if (ok) break;
    }
    // `cadence`: no claim answers any number the text states. `d`: a number agreed but the stated opening did
    // not.
    const kind = sawNumber ? 'd' : 'cadence';
    if (ok) { agree += 1; kindOnly += byNumber ? 0 : 1; } else if (corrections[`${sid}|${kind}`]) {
      agree += 1;                     // accepted divergence, explained in the ledger
    } else {
      disagree.push(`[${kind}] ${sid} ${group[0].label}: `
        + `text=${[...cadences].sort().join(',')} opening=${[...openings].sort().join(',')} `
        + `claims=${JSON.stringify(group.map((c) => [c.d, c.alts.map((g) => `${g.k}:${g.n}`)]))}`);
    }
  }
  return { agree, checked, disagree, skipped, kindOnly };
}

/**
 * `owns` is what the batch is SCORED for: a skill several ships display is harvested once, from the last ship
 * that displays it.
 */
function shipBatches(ship) {
  const skills = ship.skill || {};
  const succ = (sid) => {
    const up = skills[sid] && skills[sid].upgrade;
    return up != null && skills[String(up)] ? String(up) : null;
  };
  const roots = Object.keys(skills).filter((sid) => skills[sid] && skills[sid].weapon_true);
  const live = roots.filter((sid) => !succ(sid));
  // They fire nothing, but a barrage can wait for a tag of theirs (`quietSkillIds`).
  const quiet = Object.keys(skills).filter((sid) => !skills[sid].weapon_true && !succ(sid) && graph.b[sid]);
  const terminal = (sid) => {
    const seen = new Set(); let cur = sid;
    while (succ(cur) && !seen.has(cur)) { seen.add(cur); cur = succ(cur); }
    return cur;
  };
  const out = [{ roots: live.concat(quiet), owns: live }];
  for (const sid of roots) {
    if (!succ(sid)) continue;
    const drop = terminal(sid);
    out.push({ roots: live.filter((x) => x !== drop).concat(sid, quiet), owns: [sid] });
  }
  return out;
}

function displayedScope() {
  const owner = new Map();
  const byShip = ships.map((s, i) => {
    const batches = shipBatches(s);
    for (const b of batches) for (const sid of b.owns) owner.set(sid, i);
    return { name: s.name, tags: s.tag_list || [], batches };
  });
  return { owner, byShip };
}

/**
 * `skill_upgrade`'s targets and `attached_weapon_skill_id`, both on `sp_weapon` and unreachable from
 * `ship.skill`. An id that is ALSO a displayed skill stays in the core corpus, or it is judged twice. Each
 * upgrade's SOURCE rung is swapped out, as `applySPSkillUpgrade` does.
 */
function spweaponScope(core) {
  const owner = new Map();
  const byShip = ships.map((s, i) => {
    const sp = s.sp_weapon || {};
    const pairs = (sp.skill_upgrade || []).filter((p) => Array.isArray(p) && p.length > 1);
    const ids = pairs.map((p) => p[1])
      .concat((sp.attached_weapon_skill_id || []).filter((a) => a && a.id != null).map((a) => a.id));
    const owns = [];
    for (const sid of ids) {
      if (core.owner.has(String(sid)) || owns.includes(String(sid))) continue;
      owns.push(String(sid));
      owner.set(String(sid), i);
    }
    if (!owns.length) return { name: s.name, tags: s.tag_list || [], batches: [] };
    const sources = new Set(pairs.map((p) => String(p[0])));
    const siblings = shipBatches(s)[0].roots.filter((sid) => !sources.has(sid));
    return { name: s.name, tags: s.tag_list || [],
      batches: [{ roots: [...new Set(owns.concat(siblings))], owns }] };
  });
  return { owner, byShip };
}

const CORE = displayedScope();
const SPW = spweaponScope(CORE);

/**
 * A CLAIM is one weapon's schedule, every row of a `(root, weaponId)` pair: the engine splits one barrage
 * into an opener and a recurrence (핫스 108100). `d` is the group's EARLIEST activation; `alts` keeps every
 * row's `{k, n}`. Identical groups collapse, or one claim counts twice (워싱턴 66390 + 66410).
 */
function simClaims(corpus, tally) {
  const out = [];
  corpus.byShip.forEach((ship, i) => {
    const simCtx = shipCtx(ship.tags);
    for (const batch of ship.batches) {
      const mine = batch.owns.filter((sid) => corpus.owner.get(sid) === i);
      if (!mine.length) continue;      // another ship owns every root here
      const { fired, blocked } = runBattleSim(batch.roots, simCtx, graph);
      const blockedSet = new Set(blocked.map(String));
      const bySid = new Map();
      for (const row of fired) {
        const g = bySid.get(String(row.skillId));
        if (g) g.push(row); else bySid.set(String(row.skillId), [row]);
      }
      for (const sid of mine) {
        const rows = bySid.get(sid) || [];
        // A disclosed root that fired nothing makes no claim, so nothing downstream would see it: counted
        // here and ratcheted below, so over-disclosure cannot buy a better percentage.
        if (!rows.length) {
          if (blockedSet.has(sid)) tally.disclosed += 1;
          else if (reachableWeapons(graph, sid).size) tally.silent += 1;
          continue;
        }
        const byWeapon = new Map();
        for (const row of rows) {
          const g = byWeapon.get(row.weaponId);
          if (g) g.push(row); else byWeapon.set(row.weaponId, [row]);
        }
        const seen = new Set();
        for (const wrows of byWeapon.values()) {
          const alts = wrows.map(rowCadence).sort((a, b) => b.d - a.d); // recurrence first
          const d = Math.min(...alts.map((g) => g.d));
          const key = `${d}|${alts.map((g) => `${g.k}:${g.n}`).join(',')}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ sid, alts, d, label: ship.name || '' });
        }
      }
    }
  });
  return out;
}

// `'skill_id|kind': reason`, for triaged config-vs-text divergences only. Trace a disagreement into the buff
// graph first: nothing lands here to make a number go away.
const _COUNT_CONFIG = 'config counter vs description: countTarget paired by countType is what '
  + 'checkModCount/getCount compares against at runtime, and it diverges from the text in BOTH '
  + 'directions across these ships, so no single engine mechanic (gunnerBonus needs a max-star '
  + 'gunner hull and can only reduce) explains it';

const _MISSILE_SALVO = 'one cast per missile salvo; the row states the salvo interval in seconds';

const _SECOND_TICKS = '유미아: the prose says 「전투 중 N초마다」 and the config counts N ticks of a buff re-added '
  + 'every 1 s (112091 / 112111 / 112131) — the same cadence, reported as a count';
const TEXT_CORRECTIONS = {
  '1090170|d': '모가미 철갑 방어: 「전투 시작 10초 후, 그 후 20초마다 … 실드를 10초간 생성 … 실드가 파괴되거나 '
    + '지속 시간이 경과된 경우, 특수 탄막」 — buff 1090171 lives 10 s and fires on its onRemove, so the '
    + 'first barrage lands at 20',
  '18620|d': '펠릭스 슐츠 약한 자에게는 고통뿐+: the text states one cadence and then a '
    + 'conditional rewrite of it — 「전투 중 20초마다 특수 탄막」 … 「경순양함 주포를 장착한 '
    + '경우 … 발동 간격이 10초가 되며, 전투 시작 3초 후에 1회 발동」 — and the graph is the same '
    + 'shape: three cast edges off 18620, {time:20, label:[DD,MG]}, {time:10, label:[CL,MG]} and '
    + 'the {time:3, quota:1, label:[CL,MG]} opener. The probe carries a DD main gun, so it takes '
    + 'the 20s arm exactly as the text says, while the 3s opening belongs to the CL arm. `openings` is '
    + 'scraped per SKILL, so it demands the opener stated by one clause of a row produced by the other — the same '
    + 'thing 인디애나 150290 does, and the reason the `d` check is gated on `num` at all. Not '
    + 'visible before the label gate was evaluated: every arm was unknown, so the whole root was '
    + 'disclosed with no rows to score',
  // The number is in the text of ANOTHER skill of hers, which is live in the batch.
  '29562|cadence': '드레이크: 18290 says 「드레이크II 발동에 필요한 주포 공격 횟수 6회로 감소」',
  '151490|cadence': '르 아르디: 151500 says 「전투 시작 후 30초가 경과하거나 … 발동 간격이 10초로 변경된다」',
  // The timer in the text belongs to another sentence; the gun is there from the start.
  '16010|cadence': '와카츠키: 「특수 대잠 무기를 추가로 장비하며」, and 15초마다 is the sonar',
  '18760|cadence': '시만토+: 「전투 시작 시 특수 대공포를 장착한다」, and 10초마다 raises 대공',
  '19760|cadence': '시만토: 「전투 시작 시 특수 대공포를 장착한다」, and 10초마다 raises 대공',
  '1012480|d': '볼티모어: 「전투 시작 15초 후 … 3초 동안 … 스텔스 상태 지속이 끝난 후 … 탄막」, so 18',
  // Config counter vs KR text, per ship.
  '21191|cadence': _COUNT_CONFIG,   // 엔터프라이즈(경순) 15 vs 12
  '21192|cadence': _COUNT_CONFIG,   // 엔터프라이즈(경순) 10 vs 8
  '22061|cadence': _COUNT_CONFIG,   // 아키즈키급 24 vs 15
  '22062|cadence': _COUNT_CONFIG,   // 아키즈키급 16 vs 10
  '22251|cadence': _COUNT_CONFIG,   // 모가미/미쿠마 12 vs 9
  '22252|cadence': _COUNT_CONFIG,   // 모가미/미쿠마 8 vs 6
  '30512|cadence': _COUNT_CONFIG,   // 르 아르디 10 vs 15 (config is the LOWER one here)
  '30701|cadence': _COUNT_CONFIG,  // 아마츠카제 15 vs 12
  '30702|cadence': _COUNT_CONFIG,   // 아마츠카제 10 vs 8
  '112090|cadence': _SECOND_TICKS,
  '112110|cadence': _SECOND_TICKS,
  '112130|cadence': _SECOND_TICKS,
  '29802|cadence': _MISSILE_SALVO,
  '29812|cadence': _MISSILE_SALVO,
  '30192|cadence': _MISSILE_SALVO,
  '150160|cadence': 'Z47 스탬프 피버: 「[특수 탄막 - Z47]을 2회 발동할 때마다」 counts activations '
    + 'of ANOTHER barrage, while the config implements it as a main-gun salvo counter — '
    + 'BattleBuffCount {countType: 30285, index: [1]} — so the two numbers are in different '
    + 'units and no reading of the graph can produce a count:2 row. The threshold also diverges '
    + 'by rung: 30 on buff_30281 (= 2x its own 15-salvo 특수 탄막 Z47-I, exactly the prose) and '
    + '10 on the live buff_30282 (= 1x its 10-salvo Z47-II, where the prose implies 20) — the '
    + 'same shape as the _COUNT_CONFIG family above. Visible at all only since roots are batched '
    + 'per ship: the counter this skill reads sits on the SIBLING root 30282, so run alone it '
    + 'fired nothing and was skipped as disclosed',
  '18550|cadence': '프린츠 루프레히트: the skill grants a 특수 부포 (163010, firing every 2s at '
    + 'max level) and the barrage it drives (163020/163030) comes out as a 10s onRemove row — '
    + "which IS the text's 「5회 공격할 때마다」, five shots of a 2s weapon. The config states "
    + 'that threshold as a buff LIFETIME rather than a BattleBuffCount, so no countTarget '
    + 'exists anywhere for this gate to read and the row is honestly labelled timer. Accepting '
    + "count|5 against timer:10 would mean multiplying one claim's period by another claim's "
    + 'threshold — a rule with no second case in the corpus, which could as easily accept a '
    + "wrong number by coincidence. A limit of the gate's kind vocabulary, not a simulator "
    + 'error: the cadence itself is right',
  '19550|cadence': '프린츠 루프레히트, the base rung of 18550 and the same shape: the granted '
    + '특수 부포 ladders from 5s at level 1 to 2s at max and 「특수 부포를 5번 발사할 때마다」 '
    + "counts THAT weapon's shots, which the config again expresses as the same 10s lifetime. "
    + 'Identical reasoning to 18550 above',
  '19800|cadence': '할포드: the prose says 「전투 중 1초마다 특수 탄막을 전개」 and no 1s cadence '
    + "exists anywhere in the skill's graph. The no-seaplane arm (`buff_19800`'s "
    + '`maxWeaponNumber: 0` cast, which this loadout takes) reaches `buff_19806`, whose only '
    + 'cast is `{skill_id: 19804, time: 15}` at every one of its ten levels. Text-vs-config '
    + 'divergence',
  '150230|cadence': '로데슈: the barrage rides 「[8가지 덕목 돌격]을 2회 발동할 때마다」 on top of '
    + 'a 「10초마다」 발동, i.e. every 20s — and `buff_150230` states that directly as a third '
    + 'cast `{skill_id: 150232, time: 20}` beside the 10s 발동 (150231) and the 5-stack '
    + 'self-buff (150233, quota 5). The sim reads 20; the parser reads `10` and `2` as separate '
    + 'cadences and has no rule that multiplies one clause by another',
  '17850|d': "노시로(μ장비): the prose's 「사쿠라 엠파이어 장비를 장착하고 있는 경우, 전투 시작 "
    + "5초 후에 추가로 1회 발동」 opener is `buff_17850`'s second cast, "
    + '`{skill_id: 17853, check_weapon: true, label: ["IJN"], minWeaponNumber: 1}`. `label` is a '
    + 'per-item filter UnitCtx cannot answer, so evalGate returns `unknown`: the sim declines the '
    + 'opener AND discloses the skill (`blocked: ["17850"]`). The old record carried d=5 because '
    + 'the extractor read the cast without evaluating its gate. First activation at 20s is correct '
    + 'for a build without Sakura equipment',
  '1011700|d': '르 테메레르 대담무쌍 +: same shape one gate further. The 「전투 개시 3초 후」 opener is '
    + '`{time: 3, quota: 1, check_target: ["TargetPlayerVanguardFleet","TargetNationality"], '
    + 'minTargetNumber: 2, nationality: [8, 9]}` — it needs two 아이리스 리브레/비시아 vanguard '
    + 'ships, which this loadout does not have, so evalGate returns a plain false and the barrage '
    + 'correctly starts at its 20s cadence instead',
  '18950|cadence': '비토리오 쿠니베르티 (몽롱하게 비치는 지식의 보라색 달+): two barrages. The sim '
    + 'models the 배기연무 one — buff_18950 casts on onTorpedoWeaponFire, which attaches '
    + 'buff_18951 {time: 0.5, quota: 6, initialCD}, giving three rows (168560/184500/184510) '
    + 'at ~18 activations. The surviving count claim belongs to the OTHER barrage, the '
    + '「이 특수 탄막이 적에게 10회 명중할 때마다 … 추가로 특수 어뢰 공격」 one, whose gate is '
    + 'BattleBuffCount {countType: 18950, countTarget: 10, index: [18950]} on '
    + 'onBulletCollide. This simulator models no bullet flight and never raises that '
    + 'trigger (design §3), so the counter can never reach 10 and no count row can exist — '
    + 'and skill_18952/18953 (weapon 168590) correctly never fires. It is NOT hidden: '
    + 'runBattleSim([18950]).blocked === [18950], so the barrage is reported as unmodelled '
    + 'rather than shown with a wrong number. Structural, not a defect',
  '19950|cadence': '비토리오 쿠니베르티 (몽롱하게 비치는 지식의 보라색 달), the base rung of 18950 '
    + 'and the same structure at countTarget 15: BattleBuffCount {countType: 19950, '
    + 'countTarget: 15, index: [19950]} on onBulletCollide gates the 특수 어뢰, so that '
    + 'claim has no row by design. Its extra fire|* claim is kind-only and cannot be met '
    + 'either: the torpedo salvo merely ATTACHES the 배기연무 emitter, whose own cast sits '
    + 'on onUpdate, so no row can carry a fire trigger. Disclosed the same way '
    + '(blocked === [19950])',
};

/**
 * `checked` may only grow (new ships raise it). `disclosed` and `silent` are exact in both directions: a root
 * that stops firing always lands in one of them. When a zero-row number moves, refresh `checked` too and say
 * which one moved and why.
 * All three in both corpora: a lost `onStack` shows only in the 전용 장비 `disclosed`.
 * `silent` leaves out a skill that reaches no weapon. Each of the others was read against its text: they want other gear,
 * another 진형 post, allies, more shots than the probe has, an enemy at low HP, a broken shield or a longer fight.
 */
const BASELINE = {
  displayed: { checked: 998, disclosed: 152, silent: 62 },
  spweapon: { checked: 107, disclosed: 39, silent: 18 },
};

function assertCoverage(which, got) {
  const want = BASELINE[which];
  for (const k of ['checked', 'disclosed', 'silent']) {
    if (got[k] === want[k] || (k === 'checked' && got[k] > want[k])) continue;
    const lost = k === 'checked' ? got[k] < want[k] : got[k] > want[k];
    assert.fail(`${which} ${k} = ${got[k]}, baseline ${want[k]}. `
      + (lost
        ? 'That is COVERAGE LOST — a barrage the simulator used to model and no longer does. '
          + 'The agreement percentage cannot see it, because a skill that stops producing rows '
          + 'leaves `checked` and `disagree` at the same moment.'
        : 'A zero-row bucket shrank.')
      + ' Update BASELINE in this same commit, and only for a move you meant to make.');
  }
}

function scoreCorpus(which) {
  const tally = { disclosed: 0, silent: 0 };
  const claims = simClaims(which === 'displayed' ? CORE : SPW, tally);
  const raw = checkAgainstText(claims, {});
  const net = checkAgainstText(claims, TEXT_CORRECTIONS);
  // `GATE_DUMP=1 node --test ...` prints every RAW disagreement, ledger entries
  // included. Triaging one means re-reading the ones already accepted beside it.
  if (process.env.GATE_DUMP) console.log(['--- ' + which, ...raw.disagree].join('\n'));
  return { ...raw, agree: net.agree, unexplained: net.disagree, ...tally };
}

test('the KR text corroborates the simulated cadence', () => {
  const { agree, checked, disagree, kindOnly, unexplained, skipped,
    disclosed, silent } = scoreCorpus('displayed');
  // Printed BEFORE the asserts: on a failure the numbers are what a triage starts from,
  // and an assert that fires first hides them.
  console.log(`  displayed: ${agree}/${checked} (${kindOnly} kind-only), `
    + `${disagree.length} raw disagree, ${skipped} skipped, ${unexplained.length} unexplained`);
  // `skipped` is text the parser declined, `disclosed` a barrage the sim says it cannot model, `silent` a
  // root that read as inactive with no note.
  console.log(`  displayed skips: ${skipped} parser-declined, ${disclosed} disclosed-no-rows, `
    + `${silent} silent-no-rows`);
  assert.deepEqual(unexplained, [], `unexplained disagreements:\n${unexplained.join('\n')}`);
  assert.ok(agree / checked >= 0.98, `agreement ${(100 * agree / checked).toFixed(1)}% of ${checked}`);
  assertCoverage('displayed', { checked, disclosed, silent });
});

test('the 전용 장비 corpus corroborates too', () => {
  const { unexplained, checked, agree, skipped, kindOnly, disclosed, silent } = scoreCorpus('spweapon');
  console.log(`  전용 장비: ${agree}/${checked} (${kindOnly} kind-only), `
    + `${skipped} skipped, ${unexplained.length} unexplained`);
  console.log(`  전용 장비 skips: ${skipped} parser-declined, ${disclosed} disclosed-no-rows, `
    + `${silent} silent-no-rows`);
  assert.deepEqual(unexplained, [], `unexplained:\n${unexplained.join('\n')}`);
  assertCoverage('spweapon', { checked, disclosed, silent });
});
