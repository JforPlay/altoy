/**
 * The compact share code: the config object of encodeFleetConfig written as bits instead of JSON.
 * `VERSION + base64url bits + 2 check characters`.
 *
 * Links live for ever, so the layout below is frozen: a new field needs a new VERSION, with this reader kept.
 * Codes older than this one are base64 JSON (`ey…`); decodeFleetConfig still reads them.
 */
const VERSION = '1';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Append only, 32 at most: a code stores the position. A word that is not here still works, it is just longer. */
const WORDS = ['other', 'friendly', 'crush', 'love', 'oath', 'oath200', 'light', 'medium', 'heavy', 'base',
    'noAdapt', 'full', 'hard', 'normal', 'hp', 'level', 'evasion', 'antiAir', 'armorReduce'];

/** `group` = the bits of a usual id; a larger id takes a second group. `max` = the level that costs one bit. */
const EQUIP = { group: 14, max: 13 };
const SP = { group: 17, max: 10 };

/*
 * One description serves both directions. `io.bits(value, n)` writes the value and returns it, or ignores it and
 * returns the next n bits. So every read must use what `bits` RETURNS, never the config it was given.
 */
class Writer {
    out = [];
    seen = [];
    bits(value, n) {
        for (let i = n - 1; i >= 0; i--) this.out.push((value >> i) & 1);
        return Number(value);
    }
}

class Reader {
    at = 0;
    seen = [];
    constructor(bits) { this.in = bits; }
    bits(_, n) {
        if (this.at + n > this.in.length) throw new RangeError('share code ends early');
        let value = 0;
        for (let i = 0; i < n; i++) value = value * 2 + this.in[this.at++];
        return value;
    }
}

const list = (n, read) => Array.from({ length: n }, (_, i) => read(i));

function int(io, value, group) {
    let result = 0;
    let rest = value;
    for (let scale = 1; ; scale *= 2 ** group) {
        result += io.bits(rest % 2 ** group, group) * scale;
        rest = Math.floor(rest / 2 ** group);
        if (!io.bits(rest > 0, 1)) return result;
    }
}

function value(io, v) {
    const word = WORDS.indexOf(v);
    if (io.bits(word >= 0, 1)) {
        const known = WORDS[io.bits(word, 5)];
        if (known === undefined) throw new RangeError('unknown word');
        return known;
    }
    if (io.bits(Number.isSafeInteger(v) && v >= 0, 1)) return int(io, v, 5);
    const bytes = new TextEncoder().encode(JSON.stringify(v ?? null));
    const read = list(int(io, bytes.length, 5), (i) => io.bits(bytes[i], 8));
    return JSON.parse(new TextDecoder().decode(new Uint8Array(read)));
}

/** `[id, level]`. Fleets repeat gear a lot, so a pair is written once and then pointed at. */
function gear(io, pair, { group, max }) {
    if (!io.bits(!!pair, 1)) return null;
    const known = pair ? io.seen.findIndex(([id, level]) => id === pair[0] && level === pair[1]) : -1;
    if (io.bits(known >= 0, 1)) {
        const hit = io.seen[io.bits(known, 32 - Math.clz32(io.seen.length - 1))];
        if (!hit) throw new RangeError('unknown gear');
        return [...hit];
    }
    // Every game id is a multiple of 20 today; the lowest bit marks one that is not.
    const packed = int(io, pair && (pair[0] % 20 ? pair[0] * 2 + 1 : pair[0] / 10), group);
    const id = packed % 2 ? (packed - 1) / 2 : packed * 10;
    const level = io.bits(pair?.[1] !== max, 1) ? io.bits(pair?.[1], 4) : max;
    io.seen.push([id, level]);
    return [id, level];
}

function equip(io, e) {
    const main = gear(io, e, EQUIP);
    const alt = main && gear(io, e?.length > 2 ? e.slice(2) : null, EQUIP);
    return alt ? [...main, ...alt] : main;
}

function ship(io, s, isAlt = false) {
    if (!io.bits(!!s, 1)) return null;
    const out = { g: int(io, s?.g, 17) };
    out.l = io.bits(s?.l !== 125, 1) ? io.bits(s?.l, 7) : 125;
    out.a = io.bits(s?.a !== 'love', 1) ? value(io, s?.a) : 'love';
    out.e = list(5, (i) => equip(io, s?.e?.[i]));
    // Three states: worn, taken off by the user (null), and a link older than the field (absent).
    const sp = gear(io, s?.sp, SP);
    if (sp || !io.bits(s?.sp === undefined, 1)) out.sp = sp;
    for (const flag of ['r', 'f']) if (io.bits(s?.[flag] !== undefined, 1)) out[flag] = io.bits(s?.[flag], 1);
    const alt = isAlt ? null : ship(io, s?.x, true);
    if (alt) out.x = alt;
    return out;
}

const slots = (io, ships, size) => list(size, (i) => ship(io, ships?.[i]));

function target(io, t) {
    if (!io.bits(!!t, 1)) return null;
    const out = io.bits(t?.k === 'meta', 1)
        ? { k: 'meta', b: value(io, t?.b), ti: value(io, t?.ti) }
        : { k: 'preset', p: value(io, t?.p), ad: value(io, t?.ad), df: value(io, t?.df) };
    const edits = Object.entries(t?.o || {});
    const count = int(io, edits.length, 3);
    if (count) out.o = Object.fromEntries(list(count, (i) => [value(io, edits[i]?.[0]), value(io, edits[i]?.[1])]));
    if (io.bits(t?.w !== undefined, 1)) out.w = value(io, t?.w);
    return out;
}

function config(io, c) {
    const out = {};
    const from = c && (c.f || [c.s]);
    const fleets = list(io.bits(from?.length - 1, 2) + 1, (i) => slots(io, from?.[i], 6));
    if (fleets.length > 1) {
        out.f = fleets;
        out.af = io.bits(c?.af || 0, 2);
    } else out.s = fleets[0];
    const subs = list(io.bits(c?.sb?.length || 0, 2), (i) => slots(io, c?.sb?.[i], 3));
    if (subs.length) out.sb = subs;
    if (subs.length > 1 && io.bits(c?.asb || 0, 1)) out.asb = 1;
    if (io.bits(!!c?.su, 1)) out.su = slots(io, c?.su, 6);
    const t = target(io, c?.t);
    if (t) out.t = t;
    return out;
}

/** Without it a link that a chat app cut would open as a different fleet. Letters and digits only: apps drop a trailing `-`. */
function check(body) {
    let sum = 7;
    for (const ch of body) sum = (sum * 33 + ch.charCodeAt(0)) % 3844;
    return ALPHABET[Math.floor(sum / 62)] + ALPHABET[sum % 62];
}

export function packConfig(c) {
    const io = new Writer();
    config(io, c);
    let body = '';
    for (let i = 0; i < io.out.length; i += 6) {
        let n = 0;
        for (let k = 0; k < 6; k++) n = n * 2 + (io.out[i + k] || 0);
        body += ALPHABET[n];
    }
    return VERSION + body + check(body);
}

/** The config, or null for anything that is not an intact code of this version. */
export function unpackConfig(code) {
    const [, body, sum] = /^1([\w-]+)([A-Za-z0-9]{2})$/.exec(String(code)) || [];
    if (!body || check(body) !== sum) return null;
    const bits = [...body].flatMap((ch) => list(6, (i) => (ALPHABET.indexOf(ch) >> (5 - i)) & 1));
    try {
        return config(new Reader(bits), null);
    } catch {
        return null;
    }
}
