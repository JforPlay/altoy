import { packConfig, unpackConfig } from './fleet-sim.share-code.js';

export const MAX_SAVE_SLOTS = 30;
export const SAVES_VERSION = 1;
/** Fleets fight in sequence in game; 1함대/2함대 plus two scratch variants. */
export const MAX_FLEETS = 4;
export const MAX_SUB_FLEETS = 2;
export const SUB_FLEET_SIZE = 3;
export const SUPPORT_SIZE = 6;

export const SLOT_COUNT = 15;
export const ROW = { MAIN: 0, VANGUARD: 1, SUB: 2, SUPPORT_CARRIER: 3, SUPPORT_SUB: 4 };
export const slotRow = (slot) => Math.floor(slot / 3);

export function slotRef(state, slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return null;
    if (slot < 6) return [state.fleets[state.activeFleet], slot];
    if (slot < 9) return [state.subFleets[state.activeSubFleet], slot - 6];
    return [state.support, slot - 9];
}

export const emptySlots = (size) => new Array(size).fill(null);
const _hasShip = (slots) => (slots || []).some(Boolean);

/** syncedStorage parse() contract: never throw; null/garbage → []. */
export function parseSaves(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(s => s && typeof s === 'object' && Array.isArray(s.ships));
}

export function migrateSaves(oldVersion, oldData) {
    return Array.isArray(oldData) ? oldData : [];
}

export function clampLevel(value, min, max, fallback = max) {
    const parsed = parseInt(value, 10);
    if (isNaN(parsed)) return fallback;
    return Math.max(min, Math.min(max, parsed));
}

/** Gear with its alternative, `null` for an empty slot. An unusable alternative is dropped, never the gear. */
function _gear(id, level, alt = null) {
    const n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return null;
    const gear = { id: n, level: clampLevel(level, 0, 13, 0) };
    if (alt) gear.alt = alt;
    return gear;
}

function _serializeShip(s) {
    if (!s) return null;
    const out = {
        gid: s.gid,
        level: s.level,
        affinity: s.affinity,
        equips: (s.equips || []).map(eq => {
            if (!eq) return null;
            const gear = { id: eq.id, level: eq.level };
            if (eq.alt) gear.alt = { id: eq.alt.id, level: eq.alt.level };
            return gear;
        }),
        spWeapon: s.spWeapon ? { id: s.spWeapon.id, level: s.spWeapon.level } : null,
    };
    if (s.retrofit !== undefined) out.retrofit = s.retrofit;
    if (s.fate !== undefined) out.fate = s.fate;
    if (s.alt) out.alt = _serializeShip(s.alt);
    return out;
}

export const serializeFleet = (ships) => (ships || []).map(_serializeShip);

function _deserializeShip(s, isAlt = false) {
    if (!s) return null;
    const gid = Number(s.gid);
    if (!Number.isFinite(gid) || gid <= 0) return null;
    const slot = {
        gid,
        level: clampLevel(s.level, 1, 125, 125),
        affinity: s.affinity || 'love',
        equips: Array.isArray(s.equips)
            ? s.equips.slice(0, 5).map(eq => _gear(eq?.id, eq?.level, _gear(eq?.alt?.id, eq?.alt?.level)))
            : new Array(5).fill(null),
        spWeapon: 'spWeapon' in s ? null : undefined,
    };
    const spId = s.spWeapon ? Number(s.spWeapon.id) : NaN;
    if (Number.isFinite(spId) && spId > 0) {
        slot.spWeapon = { id: spId, level: clampLevel(s.spWeapon.level, 0, 10, 0) };
    }
    if (s.retrofit !== undefined) slot.retrofit = s.retrofit;
    if (s.fate !== undefined) slot.fate = s.fate;
    const alt = isAlt ? null : _deserializeShip(s.alt, true);
    if (alt) slot.alt = alt;
    return slot;
}

export function deserializeFleet(savedShips, size = 6) {
    const ships = (Array.isArray(savedShips) ? savedShips : []).map(s => _deserializeShip(s));
    while (ships.length < size) ships.push(null);
    ships.length = size;
    return ships;
}

export function serializeSections(state) {
    const out = {};
    if (state.subFleets.some(_hasShip)) out.subFleets = state.subFleets.map(serializeFleet);
    if (_hasShip(state.support)) out.support = serializeFleet(state.support);
    return out;
}

export function deserializeSections(save) {
    const subs = Array.isArray(save?.subFleets) ? save.subFleets.slice(0, MAX_SUB_FLEETS) : [];
    return {
        subFleets: subs.length
            ? subs.map((f) => deserializeFleet(f, SUB_FLEET_SIZE))
            : [emptySlots(SUB_FLEET_SIZE)],
        activeSubFleet: 0,
        support: deserializeFleet(save?.support, SUPPORT_SIZE),
    };
}

/** `e`: [id, level] or [id, level, alternative id, its level]. `x`: the alternative ship. */
function _encodeShip(s) {
    if (!s) return null;
    const o = {
        g: s.gid,
        l: clampLevel(s.level, 1, 125, 125),
        a: s.affinity || 'love',
        e: (s.equips || []).map(eq => eq ? [eq, eq.alt].flatMap(g => g ? [g.id, clampLevel(g.level, 0, 13, 0)] : []) : null),
        sp: s.spWeapon ? [s.spWeapon.id, clampLevel(s.spWeapon.level, 0, 10, 0)] : null,
    };
    if (s.retrofit !== undefined) o.r = s.retrofit ? 1 : 0;
    if (s.fate !== undefined) o.f = s.fate ? 1 : 0;
    if (s.alt) o.x = _encodeShip(s.alt);
    return o;
}

const _encodeSlots = (ships) => (ships || []).map(_encodeShip);

function _decodeShip(s, spMaxLevel, isAlt = false) {
    if (!s || typeof s !== 'object') return null;
    const gid = Number(s.g);
    if (!Number.isFinite(gid) || gid <= 0) return null;
    const slot = {
        gid,
        level: clampLevel(s.l, 1, 125, 125),
        affinity: s.a || 'love',
        equips: (Array.isArray(s.e) ? s.e : []).slice(0, 5)
            .map(eq => Array.isArray(eq) ? _gear(eq[0], eq[1], _gear(eq[2], eq[3])) : null),
        spWeapon: 'sp' in s ? null : undefined,
    };
    const spId = Array.isArray(s.sp) ? Number(s.sp[0]) : NaN;
    if (Number.isFinite(spId) && spId > 0) {
        slot.spWeapon = { id: spId, level: clampLevel(s.sp[1], 0, spMaxLevel(spId), 0) };
    }
    if (s.r !== undefined) slot.retrofit = s.r === 1;
    if (s.f !== undefined) slot.fate = s.f === 1;
    const alt = isAlt ? null : _decodeShip(s.x, spMaxLevel, true);
    if (alt) slot.alt = alt;
    return slot;
}

function _decodeSlots(saved, spMaxLevel, size = 6) {
    const ships = (Array.isArray(saved) ? saved : []).map(s => _decodeShip(s, spMaxLevel));
    while (ships.length < size) ships.push(null);
    ships.length = size;
    return ships;
}

export const defaultWindow = (kind) => (kind === 'meta' ? 80 : 90);

export function encodeFleetConfig(state) {
    const fleets = state.fleets || [];
    const config = fleets.length > 1
        ? { f: fleets.map(_encodeSlots), af: state.activeFleet || 0 }
        : { s: _encodeSlots(fleets[0]) };
    const subs = state.subFleets || [];
    if (subs.some(_hasShip)) {
        config.sb = subs.map(_encodeSlots);
        if (state.activeSubFleet) config.asb = state.activeSubFleet;
    }
    if (_hasShip(state.support)) config.su = _encodeSlots(state.support);

    const dt = state.damageTarget;
    if (dt) {
        config.t = dt.kind === 'meta'
            ? { k: 'meta', b: dt.bossId, ti: dt.tier }
            : { k: 'preset', p: dt.presetKey, ad: dt.adapt, df: dt.difficulty };
        if (dt.overrides && Object.keys(dt.overrides).length) config.t.o = dt.overrides;
        if (dt.window && dt.window !== defaultWindow(dt.kind)) config.t.w = dt.window;
    }
    return packConfig(config);
}

export function decodeFleetConfig(encoded, spMaxLevel = () => 10) {
    let config = unpackConfig(encoded);
    // Links and presets from before the packed code are base64 JSON of the same object.
    if (!config) {
        try {
            config = JSON.parse(decodeURIComponent(escape(atob(encoded))));
        } catch {
            return null;
        }
    }
    if (!config || typeof config !== 'object') return null;

    const raw = Array.isArray(config.f) ? config.f : [config.s];
    const fleets = raw.slice(0, MAX_FLEETS).map(f => _decodeSlots(f, spMaxLevel));
    const af = parseInt(config.af, 10);
    const rawSubs = Array.isArray(config.sb) ? config.sb.slice(0, MAX_SUB_FLEETS) : [];
    const subFleets = rawSubs.length
        ? rawSubs.map(f => _decodeSlots(f, spMaxLevel, SUB_FLEET_SIZE))
        : [emptySlots(SUB_FLEET_SIZE)];
    const asb = parseInt(config.asb, 10);

    return {
        fleets,
        activeFleet: Number.isInteger(af) && af >= 0 && af < fleets.length ? af : 0,
        subFleets,
        activeSubFleet: Number.isInteger(asb) && asb >= 0 && asb < subFleets.length ? asb : 0,
        support: _decodeSlots(config.su, spMaxLevel, SUPPORT_SIZE),
        target: _decodeTarget(config.t),
    };
}

function _decodeTarget(t) {
    if (!t || typeof t !== 'object') return null;
    const patch = t.k === 'meta'
        ? { kind: 'meta', bossId: t.b ?? null, tier: t.ti ?? null }
        : { kind: 'preset', presetKey: t.p || 'heavy', adapt: t.ad || 'base', difficulty: t.df === 'normal' ? 'normal' : 'hard' };
    // Untrusted input: keep only finite numbers (XSS/NaN guard).
    patch.overrides = {};
    if (t.o && typeof t.o === 'object') {
        for (const [k, v] of Object.entries(t.o)) {
            const n = Number(v);
            if (Number.isFinite(n)) patch.overrides[k] = n;
        }
    }
    const w = Number(t.w);
    patch.window = Number.isFinite(w) ? Math.min(600, Math.max(10, Math.round(w))) : defaultWindow(patch.kind);
    return patch;
}

/** URLSearchParams percent-encodes base64's `+` and `/`, hence the decode. */
export function presetCode(raw) {
    const s = String(raw || '');
    const m = s.match(/[?&]fleet=([^&#]+)/);
    return m ? decodeURIComponent(m[1]) : s;
}
