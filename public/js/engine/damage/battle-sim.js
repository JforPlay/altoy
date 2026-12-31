import { evalGate } from './battle-sim.gates.js';

export const TICK = 1 / 30;
const RANT_FULL = 10000;
const MAX_CASCADE = 8;

/** battledataproxylogic.lua: every shell that touches the enemy, and every one that does not miss. */
const COLLIDE = 'onBulletCollide';
const HIT = 'onBulletHit';

const RAISED = new Set([
  'onStartGame', 'onUpdate', 'onAttach', 'onStack', 'onRemove', 'onBattleBuffCount',
  'onFire', 'onChargeWeaponFire', 'onTorpedoWeaponFire', 'onWeaponSteday',
  'onChargeWeaponReady', 'onAllInStrike', 'onAllInStrikeSteady', 'onAirAssistReady',
  'onManualMissileFire', COLLIDE, HIT,
  'onFlagShip', 'onUpperConsort', 'onLowerConsort', 'onLeader', 'onCenter', 'onRear',
]);

/** BattleSkillWeaponFire fires a weapon of her own once more: `weaponType` stands in for the weapon id. */
export const FIRE_TYPES = new Set(['BattleSkillFire', 'BattleSkillFireSupport', 'BattleSkillWeaponFire']);
export const firedWeapon = (a) => a.weapon_id ?? a.weaponType;

const EVENT_TRIGGERS = new Set([
  'onFire', 'onChargeWeaponFire', 'onTorpedoWeaponFire', 'onWeaponSteday',
  'onChargeWeaponReady', 'onAllInStrike', 'onAllInStrikeSteady', 'onAirAssistReady',
  'onManualMissileFire', COLLIDE, HIT,
]);

const _castIds = (e) => [e.a.skill_id, ...(e.a.skill_id_list || [])].filter((x) => x != null);

/** The conditions of a buff the enemy holds, read from her side: its enemies are her fleet (르 테리블·META 802442), and it is her enemy. */
function _fromTheEnemy(a) {
  // What it gives to a tagged ship of her fleet, it gives to nobody without one (모가도르 17964).
  const picks = !a.check_target && a.ship_tag_list && [].concat(a.target)[0] === 'TargetAllHarm';
  if (!a.check_target && !picks) return a;
  const seen = { TargetAllHarm: 'TargetAllHelp', ...(a.ship_tag_list && { TargetSelf: 'TargetAllFoe' }) };
  return { ...a, ...(picks && { minTargetNumber: 1 }), check_target: [].concat(a.check_target || a.target).map((t) => seen[t] || t) };
}

/** The event a buff goes back to, under the one name the skill listens to. */
const _origin = (buff, trigger, ev) => (EVENT_TRIGGERS.has(trigger) ? { ...ev, names: [trigger] } : buff.from || ev);

class Sim {
  constructor(graph, ctx) {
    this.g = graph;
    this.ctx = ctx;
    this.now = 0;
    this.buffs = [];
    this.restores = new Map();
    this.later = new Map();
    this.landed = new Map();
    this.rows = new Map();
    this.blocked = new Set();
    this.counted = new Set();
    this.counters = new Map();
    this.tags = new Map();
    for (const t of ctx.unit.tags || []) this.tags.set(String(t), (this.tags.get(String(t)) || 0) + 1);
    this._reachS = new Map();
    this._reachB = new Map();
  }

  /** `holder`: 'foe' or 'ally' when it is not on her. What the skills of such a buff give is hers again: they aim back at her. */
  addBuff(id, root, weight, cascade, ev, holder = null, from = ev) {
    const node = this.g.b[String(id)];
    if (!node || weight <= 0 || cascade > MAX_CASCADE) return;
    const life = node.t || 0;
    const present = this.buffs.find((b) => b.id === String(id) && b.root === root);
    if (present) {
      // battleunit.lua:976 AddBuff on a present buff calls Stack(): the lifetime refreshes, the effects do
      // not restart.
      // ponytail: weight takes max, not 1-(1-a)(1-b); exact when the adder has no rant. Upgrade path: a
      // per-instance distribution, if a real case needs it.
      present.expiresAt = life ? this.now + life : Infinity;
      present.weight = Math.max(present.weight, weight);
      // SetRemoveTime (battlebuffunit.lua:279) clears _cancelTime, so a re-add drops
      // a pending BattleBuffCancelBuff removal along with the refreshed lifetime.
      present.cancelAt = Infinity;
      present.stacks = Math.min(present.stacks + 1, node.s || 1);
      const held = present.weight;
      present.weight = weight;
      this.trigger('onStack', present, ev, cascade + 1);
      present.weight = Math.max(present.weight, held);
      return;
    }
    const inst = {
      id: String(id), root, weight, holder, from, stacks: 1,
      key: (this._seq = (this._seq || 0) + 1),
      expiresAt: life ? this.now + life : Infinity,
      cancelAt: Infinity,
      edges: node.e.map((e) => ({
        e,
        // SetArgs arms _nextEffectTime = now + time unless initialCD, so a cast
        // with a cooldown and no initialCD does NOT fire on its first trigger.
        avail: (e.a.initialCD || !(e.a.time > 0)) ? 1 : 0,
        quota: e.a.quota != null ? e.a.quota : Infinity,
      })),
    };
    for (const edge of inst.edges) {
      if (!edge.avail && edge.e.a.time > 0) {
        this._scheduleRestore(edge.e.a.time, edge, 1);
      }
    }
    this.buffs.push(inst);
    this.trigger('onAttach', inst, ev, cascade + 1);
  }

  /**
   * battleunit.lua:1067 RemoveBuff is BY BUFF ID ON THE UNIT, so a cleanse can end a loop it does not itself
   * hold.
   * ponytail: a removal at fractional mass still removes outright. Scaling it (`b.weight *= (1 - mass)`)
   * scores WORSE on the KR-text gate; revisit only with a case the gate can see.
   */
  _removeBuffs(ids, cascade) {
    const want = new Set(ids.map(String));
    const gone = this.buffs.filter((b) => want.has(b.id));
    if (!gone.length) return;
    this.buffs = this.buffs.filter((b) => !want.has(b.id));
    for (const b of gone) this.trigger('onRemove', b, null, cascade + 1);
  }

  /**
   * Bucketed by TICK so draining is O(1): a flat list is rescanned every tick and grows with every re-fire.
   * An epsilon on `mass` does not bound it, because the cooldown replenishes `avail` long before it decays.
   */
  _scheduleRestore(delay, edge, mass) {
    const tick = Math.round((this.now + delay) / TICK);
    const bucket = this.restores.get(tick);
    if (bucket) bucket.push({ edge, mass });
    else this.restores.set(tick, [{ edge, mass }]);
  }

  _after(delay, act) {
    const tick = Math.round((this.now + delay) / TICK);
    if (!this.later.has(tick)) this.later.set(tick, []);
    this.later.get(tick).push(act);
  }

  /** A volley on its way: `shells` is how many of it reach the enemy. */
  _launch({ shells, flight = 0, slot, weaponType }, mass = 1) {
    if (!(shells > 0)) return;
    this._after(Math.max(flight, TICK), () => this._land({ slot, weaponType, shells: shells * mass }));
  }

  /** One trigger per whole hit; the fraction waits for the next volley of that slot. */
  _land({ slot, weaponType, shells }) {
    for (const [name, hits] of [[COLLIDE, shells], [HIT, shells * (this.ctx.hitRate ?? 1)]]) {
      const key = `${name}|${slot}`;
      let due = (this.landed.get(key) || 0) + hits;
      for (; due > 1 - 1e-9; due -= 1) this.trigger(name, null, { names: [name], slot, weaponType, hits: true });
      this.landed.set(key, due);
    }
  }

  /**
   * `names` is a LIST because one salvo raises several trigger names at once, and an edge listing two of them
   * must fire ONCE per salvo. Raising them as separate events is a silent 2-4x over-count.
   */
  trigger(names, inst, ev, cascade = 0) {
    if (cascade > MAX_CASCADE) return;
    const list = Array.isArray(names) ? names : [names];
    const targets = inst ? [inst] : this.buffs.slice();
    for (const b of targets) {
      for (const edge of b.edges) {
        if (!edge.e.tr) continue;
        const matched = edge.e.tr.find((t) => list.includes(t));
        if (!matched) continue;
        this.fire(edge, b, ev, matched, cascade);
      }
    }
  }

  fire(edge, buff, ev, trigger, cascade) {
    const a = edge.e.a;
    // equipIndexRequire, WEAPON events only: battlebuffeffect.lua checks it in onFire / onBulletHit /
    // onCombo. onAttach, onStack and onBattleBuffCount never call it, so without this scope the threaded `ev`
    // would filter them by the originating salvo's slot.
    if (a.index && ev && ev.slot != null && EVENT_TRIGGERS.has(trigger)
        && !a.index.includes(ev.slot)) return;
    // Those on somebody else hear that one's hits, not hers: 니나 112230.
    if (buff.holder && (trigger === HIT || trigger === COLLIDE)) return;
    if (trigger === HIT && a.weaponType != null && a.weaponType !== ev.weaponType) return;

    if (edge.e.ty === 'BattleBuffCount') {
      this.counted.add(a.countType);
      // The THRESHOLD lives here, on a sibling BattleBuffCount paired by countType, never on the cast edge.
      const key = a.countType;
      const reads = (edge.e.tr || []).includes('onStack');
      const n = reads ? buff.stacks : (this.counters.get(key) || 0) + 1;
      const need = a.gunnerBonus && trigger === 'onFire'
        ? Math.ceil(a.countTarget / (this.ctx.unit.barrageCounterMod || 1)) : a.countTarget;
      if (n >= (need || Infinity)) {
        // Carry the WHOLE slot list: a counter watching [1, 3] is not a 주포 counter. These fields are
        // cadenceLabel's only source for 「주포 N회마다」.
        this.trigger('onBattleBuffCount', null, {
          names: ['onBattleBuffCount'], countType: key,
          countTarget: need, slots: a.index, hits: ev?.hits,
        }, cascade + 1);
        if (!reads) this.counters.set(key, 0);   // after the cast, as battlebuffeffect.lua onBattleBuffCount does
      } else if (!reads) {
        this.counters.set(key, n);
      }
      return;
    }
    if (trigger === 'onBattleBuffCount' && ev && ev.countType !== a.countType) return;

    const gate = evalGate(trigger === HIT ? { ...a, weaponType: undefined } : buff.holder === 'foe' ? _fromTheEnemy(a) : a, this.ctx.unit, this.tags);
    if (gate === 'unknown') { this.blocked.add(buff.root); return; }
    // battlebuffaddbuff.lua: `time` counts on onUpdate alone. There it starts again whether or not the buff was
    // given (a failed cast rolls again on the next frame instead), and no quota is spent.
    const gives = edge.e.ty === 'BattleBuffAddBuff';
    const timed = gives && trigger === 'onUpdate' && a.time > 0;
    const ready = gives && !timed ? 1 : edge.avail;
    if (timed && ready > 1e-9) {
      edge.avail = 0;
      this._scheduleRestore(a.time, edge, ready);
    }
    if (gate === false) return;
    if (edge.quota <= 0) return;

    // A SHARE gate (distance to the boss): onUpdate asks again every tick, so the cast goes off once the boss
    // is in range at all. Splitting it there starves the re-arm loop (괴츠 152337 read 1 cast against 6). Every
    // other trigger asks once, so the share scales the cast.
    const share = gate === true || trigger === 'onUpdate' ? 1 : gate;
    const p = (a.rant != null ? a.rant : RANT_FULL) / RANT_FULL * share;
    // enterCoolDown is a no-op when _time == 0, so such an edge is never in CD and its avail must stay at 1.
    const hasCd = a.time > 0 && !gives;
    let mass = ready * p * buff.weight * (a.repeat_count || 1);
    if (mass > edge.quota) mass = edge.quota;
    // An epsilon, not > 0: availability converges but never reaches exactly 0, so a bare `<= 0` guard pushes
    // a restore entry every tick for the rest of the battle.
    if (mass <= 1e-9) return;
    if (!timed) edge.quota -= mass;
    if (hasCd) {
      const spent = mass / (buff.weight * (a.repeat_count || 1));
      edge.avail -= spent;
      this._scheduleRestore(a.time, edge, spent);
    }
    this.apply(edge, buff, mass, trigger, cascade, ev);
  }

  /**
   * `ev` is threaded, not stashed on `this`: an attach cascade re-enters fire() mid-apply and would clobber a
   * shared field.
   */
  apply(edge, buff, mass, trigger, cascade, ev) {
    const e = edge.e;
    const a = e.a;
    // An event trigger with no cooldown fires on the salvo and has no cadence: 0 keeps its label a bare 「발사
    // 시」 instead of inventing a 「재사용 N초」 out of the salvo gap.
    const bounded = a.time > 0 && a.quota != null;
    const stated = (a.time > 0 && !bounded)
      ? a.time
      : (EVENT_TRIGGERS.has(trigger) ? 0 : null);
    // A bounded edge's `time` is the weaker claim: a real delay-to-first-fire only when the holder is never
    // re-added (루루티에 103060: four one-shots at 22/44/66/88), so record() files it below the measurement.
    const statedAlt = bounded ? a.time : null;
    switch (e.ty) {
      case 'BattleBuffAddBuff':
        // battlebuffaddbuff.lua onBulletHit: the one who gets it is the one who was hit.
        this.addBuff(a.buff_id, buff.root, mass, cascade, ev, trigger === HIT ? 'foe' : buff.holder, _origin(buff, trigger, ev));
        break;
      case 'BattleBuffCastSkill':
        this.cast(a.skill_id, buff, mass, trigger, cascade, ev, stated, statedAlt);
        break;
      case 'BattleBuffCastSkillRandom': {
        const ids = a.skill_id_list || [];
        const bands = a.range || [];
        for (let i = 0; i < ids.length; i++) {
          const band = bands[i];
          // Do not "fix" or clamp a band: buff 152051 ships [0.33, 66], and the engine itself
          // (battlebuffcastskillrandom.lua:23) fires it on any roll >= 0.33, which is what the overlap
          // returns.
          const share = band
            ? Math.max(0, Math.min(band[1], 1) - Math.max(band[0], 0))
            : 1 / ids.length;
          this.cast(ids[i], buff, mass * share, trigger, cascade, ev, stated, statedAlt);
        }
        break;
      }
      case 'BattleBuffAddTag': {
        // Only onAttach / onRemove act: on any OTHER trigger BattleBuffAddTag inherits the base onTrigger,
        // which only decrements quota (battlebuffeffect.lua:802), so an onStack edge must not re-stamp.
        // Membership, not mass: a fractional mass stamps whole.
        const d = trigger === 'onAttach' ? 1 : trigger === 'onRemove' ? -1 : 0;
        if (d && !buff.holder) {
          for (const t of [].concat(a.tag_list || [], a.tag || [])) this._editTag(t, d);
        }
        break;
      }
      case 'BattleBuffCancelBuff':
        // battlebuffcancelbuff.lua: `count` (default 99999; a literal 0 stays 0) counts DOWN on every
        // trigger, and at <= 0 cancels THE BUFF HOLDING IT. Its arg_list `buff_id` is never read. `delay`
        // arms _cancelTime = now + delay, once; with no delay the holder goes on the spot.
        if (edge.cancelIn == null) edge.cancelIn = a.count != null ? a.count : 99999;
        edge.cancelIn -= 1;
        if (edge.cancelIn <= 0) {
          if (a.delay != null) {
            if (buff.cancelAt === Infinity) buff.cancelAt = this.now + a.delay;
          } else {
            this._removeBuffs([buff.id], cascade);
          }
        }
        break;
      case 'BattleBuffCleanse':
        // battlebuffcleanse.lua strips every id in `buff_id_list` FROM THE UNIT, so unlike the cancel above
        // it can end a loop it does not hold. Its check_target gate already ran through evalGate.
        this._removeBuffs(a.buff_id_list || [], cascade);
        break;
      case 'BattleBuffNewWeapon':
        // ponytail: one attack per mounting, because every such weapon reloads longer than its buff lasts
        // (fleet-sim-graph-data.test.mjs). A buff without an end mounts a gun for good: `life` Infinity.
        if (trigger === 'onAttach') this.record(buff, { ...a, life: this.g.b[buff.id].t || Infinity }, mass, trigger, ev);
        break;
      default:
        break;      // BattleBuffCount is handled in `fire`, before the cooldown model
    }
  }

  _editTag(tag, d) {
    const key = String(tag);
    const n = (this.tags.get(key) || 0) + d;
    if (n > 0) this.tags.set(key, n); else this.tags.delete(key);
  }

  cast(skillId, buff, mass, trigger, cascade, ev, stated, statedAlt) {
    const node = this.g.s[String(skillId)];
    if (!node || mass <= 0 || cascade > MAX_CASCADE) return;
    for (const e of node.e) {
      if (FIRE_TYPES.has(e.ty)) {
        // An extra salvo raises no 「발사」 event (battleweaponunit.lua SingleFire).
        // ponytail: its hits feed no counter. Only 모가도르 17961 listens, and her 2 s lock is still on when they land.
        this.record(buff, e.a, mass, trigger, ev, stated, statedAlt);
        const own = this.heard.has(e.a.equip_index) && this._shellsOf(e.a);
        if (own) this._launch({ ...own, slot: e.a.equip_index }, mass);
      } else if (e.ty === 'BattleSkillEditTag') {
        this._editTag(e.a.tag, e.a.operation);
      } else if (e.ty === 'BattleSkillConsumeBuff') {
        if (e.a.delay > 0) this._after(e.a.delay, () => this._consume(e.a, 0));
        else this._consume(e.a, cascade);
      } else if (e.ty === 'BattleSkillAddBuff' && e.a.buff_id && !(e.a.exceptCaster && this.ctx.unit?.fleet?.length === 1)) {
        const holder = e.a.exceptCaster ? 'ally' : null;
        const from = _origin(buff, trigger, ev);
        // battleskilleffect.lua DataEffect: `delay` runs the effect on a battle timer. For
        // 와타라세 150432 that delay IS the cooldown; ignored, her loop fires every tick.
        if (e.a.delay > 0) {
          this._after(e.a.delay, () => this.addBuff(e.a.buff_id, buff.root, mass, 0, ev, holder, from));
        } else {
          this.addBuff(e.a.buff_id, buff.root, mass, cascade + 1, ev, holder, from);
        }
      }
    }
  }

  _shellsOf({ weapon_id: id, aim }) {
    if (!this.volleys.has(id)) this.volleys.set(id, this.ctx.shellsOf?.(id, aim === 1));
    return this.volleys.get(id);
  }

  /** battleunit.lua ConsumeBuffStack: without a count, or with nothing left, the buff goes. */
  _consume({ buff_id: id, consume_count: count }, cascade) {
    for (const b of this.buffs.filter((x) => x.id === String(id))) {
      b.stacks -= count ?? b.stacks;
      if (b.stacks > 0) this.trigger('onStack', b, null, cascade + 1);
      else this._removeBuffs([id], cascade);
    }
  }

  /** `life` marks a mounted weapon, which attacks like one of the ship's own: it aims by its `aim_type`. */
  record(buff, { aim, cri, life, ...a }, mass, trigger, ev, stated, statedAlt) {
    const weaponId = firedWeapon(a);
    if (weaponId == null) return;
    const root = buff.root;
    // An extra salvo belongs to the salvo that set it off, also when it waits a while (타에카제 151573).
    if (a.weaponType && !EVENT_TRIGGERS.has(trigger)) {
      ev = buff.from || ev;
      if (EVENT_TRIGGERS.has(ev?.names[0])) [trigger, stated, statedAlt] = [ev.names[0], 0, null];
    }
    const counted = !!(ev && ev.countTarget != null);
    const trig = counted ? 'onBattleBuffCount' : trigger;
    const k = `${root}|${weaponId}|${trig}`;
    let row = this.rows.get(k);
    if (!row) {
      row = { skillId: root, weaponId, ...(life ? { life } : { aimed: aim === 1 }), sureCrit: cri === 1, activations: 0, shots: [], trigger: trig, first: this.now,
        _last: this.now, _gaps: 0, _n: 0, _burstGap: null,
        _burstAt: this.now, _burstId: buff.id, _burstKey: buff.key };
      if (counted) row.countTarget = ev.countTarget;
      if (ev && ev.slots) row.slots = ev.slots;
      if (ev && ev.hits) row.hits = true;
      this.rows.set(k, row);
    } else if (this.now > row._last) {
      row._gaps += this.now - row._last;
      row._n += 1;
      row._last = this.now;
      // A BURST is the casts one ATTACHMENT fires: gaps inside it are stagger offsets, only gaps between
      // bursts of THE SAME BUFF are the cadence. A handoff to a DIFFERENT buff is a parallel branch of one
      // volley and states no cadence (리나운·META 800540, 알자스 150026).
      if (row._burstId !== buff.id) {
        row._burstId = buff.id;
        row._burstKey = buff.key;
        row._burstAt = this.now;
      } else if (row._burstKey !== buff.key) {
        row._burstGap = this.now - row._burstAt;
        row._burstKey = buff.key;
        row._burstAt = this.now;
      }
    }
    // Measuring is only valid when mass accrues discretely: a proc-chance edge accrues on every trigger, so
    // its mean gap collapses to the TRIGGER's rate. Do not "always read the config" either: 워싱턴's onAttach
    // cast has no `time`, and its 20 s cadence comes from the buff that re-adds it.
    if (stated != null) row.statedPeriod = stated;
    if (statedAlt != null) row.altPeriod = statedAlt;
    row.activations += mass;
    row.shots.push({ t: this.now, mass });
  }

  /** Every buff a root can reach, whether or not its condition is ever met. */
  * _buffsUnder(root) {
    const seenB = new Set(); const seenS = new Set();
    const stack = [['b', String(root)]];
    while (stack.length) {
      const [kind, id] = stack.pop();
      if (kind === 's') {
        if (seenS.has(id)) continue;
        seenS.add(id);
        const sn = this.g.s[id];
        if (!sn) continue;
        for (const e of sn.e) {
          if (e.ty === 'BattleSkillAddBuff' && e.a.buff_id != null) stack.push(['b', String(e.a.buff_id)]);
        }
        continue;
      }
      if (seenB.has(id)) continue;
      seenB.add(id);
      const node = this.g.b[id];
      if (!node) continue;
      yield node;
      for (const e of node.e) {
        if (e.a.buff_id != null) stack.push(['b', String(e.a.buff_id)]);
        for (const x of _castIds(e)) stack.push(['s', String(x)]);
      }
    }
  }

  _castReachesWeapon(e) {
    return _castIds(e).some((x) => this._skillReachesWeapon(String(x)))
      || (e.a.buff_id != null && this._buffReachesWeapon(String(e.a.buff_id)));
  }

  /**
   * Hits by an index that none of her skills fires with never come: 라이잘린 109010 waits for the shots of an [아이템].
   * Nor does a shield ever break: 모가도르 17953.
   */
  _raises(e, trigger) {
    return RAISED.has(trigger)
      && !(trigger === 'onRemove' && e.a.effectAttachData?.includes('BattleBuffRecordShield<=0'))
      && !((trigger === HIT || trigger === COLLIDE) && e.a.index?.every((i) => i > 3 && !this.ownShots.has(i)));
  }

  _hasUnraisedWeaponPath(root) {
    for (const node of this._buffsUnder(root)) {
      // An onBattleBuffCount edge can only fire if a counter reaches its threshold. Scoped to counters ON THIS BUFF:
      // a countType with none here has one elsewhere.
      const counters = new Map();
      for (const e of node.e) {
        if (e.ty !== 'BattleBuffCount' || e.a.countType == null) continue;
        const ok = (e.tr || []).some((t) => this._raises(e, t));
        counters.set(e.a.countType, ok || counters.get(e.a.countType) === true);
      }
      const raisable = (e) => (e.tr || []).some((t) => this._raises(e, t)
        && !(t === 'onBattleBuffCount' && counters.get(e.a.countType) === false));
      if (node.e.some((e) => (e.tr || []).length && !raisable(e) && this._castReachesWeapon(e))) return true;
    }
    return false;
  }

  /** A root that waits for a counter which only disclosed roots feed is disclosed too (라이잘린 109040 and 109010). */
  _blockWaiting(roots) {
    const under = new Map(roots.map((id) => [String(id), [...this._buffsUnder(id)].flatMap((n) => n.e)]));
    for (const [id, effects] of under) {
      const waits = effects.filter((e) => (e.tr || []).includes('onBattleBuffCount') && this._castReachesWeapon(e));
      if (waits.some(({ a }) => {
        if (this.counted.has(a.countType)) return false;
        const feeders = roots.map(String).filter((r) => under.get(r).some((e) => e.ty === 'BattleBuffCount' && e.a.countType === a.countType));
        return feeders.length && feeders.every((r) => this.blocked.has(r));
      })) this.blocked.add(id);
    }
  }

  _skillReachesWeapon(sid) {
    if (this._reachS.has(sid)) return this._reachS.get(sid);
    this._reachS.set(sid, false);          // cycle guard: assume no until proven
    const node = this.g.s[sid];
    let hit = false;
    if (node) {
      for (const e of node.e) {
        if (FIRE_TYPES.has(e.ty)) { hit = true; break; }
        if (e.ty === 'BattleSkillEditTag' && e.a.operation === 1 && this._waitedFor.has(e.a.tag)) { hit = true; break; }
        if (e.ty === 'BattleSkillAddBuff' && e.a.buff_id != null
            && this._buffReachesWeapon(String(e.a.buff_id))) { hit = true; break; }
      }
    }
    this._reachS.set(sid, hit);
    return hit;
  }

  _buffReachesWeapon(bid) {
    if (this._reachB.has(bid)) return this._reachB.get(bid);
    this._reachB.set(bid, false);
    const node = this.g.b[bid];
    let hit = false;
    if (node) {
      for (const e of node.e) {
        if (e.ty === 'BattleBuffNewWeapon' || this._castReachesWeapon(e)) { hit = true; break; }
      }
    }
    this._reachB.set(bid, hit);
    return hit;
  }

  /** The tags without which a root's own cast fires no weapon. */
  _tagsWaitedFor(rootSkillIds) {
    const fires = (e) => FIRE_TYPES.has(e.ty) || this.g.b[String(e.a.buff_id)]?.e.some((x) => x.ty === 'BattleBuffNewWeapon');
    const casts = rootSkillIds.flatMap((id) => this.g.b[String(id)]?.e || [])
      .filter(({ a }) => a.minTargetNumber > 0 && this.g.s[String(a.skill_id)]?.e.some(fires));
    return new Set(casts.flatMap(({ a }) => a.ship_tag_list || []));
  }

  /** `heard`: the weapon indexes whose hits something under her skills waits for. `ownShots`: the ones her skills fire with. */
  _findHitListeners(rootSkillIds) {
    this.heard = new Set();
    this.ownShots = new Set();
    this.volleys = new Map();
    const casts = new Set();
    for (const id of rootSkillIds) {
      for (const node of this._buffsUnder(id)) {
        for (const e of node.e) {
          for (const x of _castIds(e)) casts.add(String(x));
          if (e.tr?.includes(HIT) || e.tr?.includes(COLLIDE)) for (const i of e.a.index || [1, 2, 3]) this.heard.add(i);
        }
      }
    }
    for (const id of casts) for (const e of this.g.s[id]?.e || []) if (e.a.equip_index > 3) this.ownShots.add(e.a.equip_index);
  }

  run(rootSkillIds) {
    this._waitedFor = this._tagsWaitedFor(rootSkillIds);
    this._findHitListeners(rootSkillIds);
    for (const id of rootSkillIds) {
      // InitUnitSkill installs buff_<skill_id>; a passive like 알자스 150020 has no
      // skill_150020 at all and exists only as its buff.
      if (this.g.b[String(id)]) this.addBuff(id, String(id), 1, 0);
      if (this._hasUnraisedWeaponPath(id)) this.blocked.add(String(id));
    }
    this.trigger('onStartGame', null, null);
    if (this.ctx.unit.formation) this.trigger(this.ctx.unit.formation, null, null);

    const events = (this.ctx.events || []).slice().sort((x, y) => x.t - y.t);
    let ei = 0;
    const ticks = Math.floor((this.ctx.window || 0) / TICK);
    // Starts at 0, not 1: BattleUnit:Update raises ON_UPDATE on the first frame
    // too, so an initialCD cast fires at exactly t=0 rather than one frame late.
    for (let i = 0; i <= ticks; i++) {
      this.now = i * TICK;
      const due = this.restores.get(i);
      if (due) {
        for (const r of due) r.edge.avail += r.mass;
        this.restores.delete(i);
      }
      // IsTimeToRemove (battlebuffunit.lua:283) checks _cancelTime beside _RemoveTime. Separate fields
      // because a re-add refreshes one and clears the other.
      const dead = (b) => b.expiresAt <= this.now || b.cancelAt <= this.now;
      const expired = this.buffs.filter(dead);
      if (expired.length) {
        this.buffs = this.buffs.filter((b) => !dead(b));
        for (const b of expired) this.trigger('onRemove', b, null);
      }
      for (const act of this.later.get(i) || []) act();
      while (ei < events.length && events[ei].t <= this.now) {
        const ev = events[ei++];
        const names = (ev.names || []).filter((n) => RAISED.has(n));
        if (names.length) this.trigger(names, null, ev);
        if (this.heard.has(ev.slot)) this._launch(ev);
      }
      this.trigger('onUpdate', null, null);
    }
    this._blockWaiting(rootSkillIds);
  }

  result() {
    const fired = [];
    for (const row of this.rows.values()) {
      const { _gaps, _n, _last, _burstAt, _burstId, _burstKey, _burstGap,
        statedPeriod, altPeriod, ...out } = row;
      // The LAST between-burst gap, not the mean: an opener sits in the first one. `altPeriod` (a
      // quota-bounded edge's own `time`) ranks under the measurement but over the mean, which with no second
      // burst is only the intra-burst stagger.
      out.period = statedPeriod != null ? statedPeriod
        : _burstGap != null ? _burstGap
          : altPeriod != null && _n > 0 ? altPeriod
            : (_n > 0 ? _gaps / _n : 0);
      fired.push(out);
    }
    fired.sort((a, b) => a.skillId.localeCompare(b.skillId) || String(a.weaponId).localeCompare(b.weaponId, undefined, { numeric: true }));
    return { fired, blocked: [...this.blocked] };
  }
}

/**
 * ctx: {window, events: {t, names: string[], slot?, attr?, shells?, weaponType?, flight?}[], unit, hitRate?, shellsOf?}. `names` is
 * a LIST; a caller writing `name` drops the event with no error. `shells` of a salvo reach the enemy after `flight` seconds;
 * `shellsOf(weaponId, aimed)` says the same of a barrage: { shells, weaponType, flight }.
 * graph: fleet_sim_graph.json {b, s}
 */
export function runBattleSim(rootSkillIds, ctx, graph) {
  if (!graph || !graph.b) return { fired: [], blocked: [] };
  const sim = new Sim(graph, ctx);
  sim.run(rootSkillIds || []);
  return sim.result();
}
