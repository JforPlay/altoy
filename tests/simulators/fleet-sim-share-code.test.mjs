import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { packConfig, unpackConfig } from '../../public/js/simulators/fleet-sim.share-code.js';
import { decodeFleetConfig, encodeFleetConfig, presetCode } from '../../public/js/simulators/fleet-sim.saves.js';

const FILE = new URL('../../src/data/fleet_sim_presets.json', import.meta.url);
const presets = JSON.parse(readFileSync(FILE, 'utf8')).presets;
const toLegacy = (config) => btoa(unescape(encodeURIComponent(JSON.stringify(config))));

const none = [null, null, null, null, null];
const ship = (g, extra = {}) => ({ g, l: 125, a: 'love', e: none, sp: null, ...extra });
const fleet = (...ships) => [...ships, ...new Array(6 - ships.length).fill(null)];

/** mulberry32: a failing case must fail again on the next run. */
function random(seed) {
    let a = seed;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function randomConfig(rnd) {
    const int = (n) => Math.floor(rnd() * n);
    const pick = (list) => list[int(list.length)];
    const id = () => pick([20 * (1 + int(7600)), 1 + int(200000), 1000000 + int(90000), 1]);
    const gear = () => (rnd() < 0.2 ? null : [id(), int(14)]);
    const slotGear = () => {
        const main = gear();
        const alt = main && rnd() < 0.4 ? gear() : null;
        return alt ? [...main, ...alt] : main;
    };
    const one = (nested) => {
        if (!nested && rnd() < 0.2) return null;
        const s = {
            g: pick([10000 + int(90000), 900000 + int(90000), 1050000 + int(200000), 1]),
            l: pick([125, 1 + int(125)]),
            a: pick(['love', 'oath', 'oath200', 'other', 'friendly', 'crush', '새 호감도']),
            e: Array.from({ length: 5 }, slotGear),
        };
        if (rnd() < 0.9) s.sp = rnd() < 0.3 ? null : [id(), int(11)];
        if (rnd() < 0.5) s.r = int(2);
        if (rnd() < 0.5) s.f = int(2);
        if (!nested && rnd() < 0.4) s.x = one(true);
        return s;
    };
    const slots = (n) => Array.from({ length: n }, () => one(false));
    const c = {};
    const fleets = 1 + int(4);
    if (fleets > 1) { c.f = Array.from({ length: fleets }, () => slots(6)); c.af = int(fleets); } else c.s = slots(6);
    const subs = int(3);
    if (subs) c.sb = Array.from({ length: subs }, () => slots(3));
    if (subs > 1 && rnd() < 0.5) c.asb = 1;
    if (rnd() < 0.4) c.su = slots(6);
    if (rnd() < 0.8) {
        c.t = rnd() < 0.5
            ? { k: 'meta', b: pick([970112, '970112', null]), ti: pick([null, 1 + int(20)]) }
            : { k: 'preset', p: pick(['light', 'medium', 'heavy', 'later']), ad: pick(['base', 'noAdapt', 'full']), df: pick(['hard', 'normal']) };
        if (rnd() < 0.5) c.t.o = { hp: int(9e9), evasion: -3, armorReduce: 0.15, antiAir: 0, other: 1e21 };
        if (rnd() < 0.5) c.t.w = 10 + int(590);
    }
    return c;
}

test('packing loses nothing: 3,000 random configs come back as they went in', () => {
    const rnd = random(20261231);
    for (let i = 0; i < 3000; i++) {
        const config = randomConfig(rnd);
        assert.deepEqual(unpackConfig(packConfig(config)), config, `config ${i}`);
    }
});

test('every preset decodes to the same fleet from its packed code, in a fifth of the length', () => {
    for (const { id, code } of presets) {
        const old = presetCode(code);
        const before = decodeFleetConfig(old);
        const state = { ...before, damageTarget: before.target };
        const packed = encodeFleetConfig(state);
        assert.deepEqual(decodeFleetConfig(packed), before, id);
        assert.ok(packed.length * 5 < toLegacy(unpackConfig(packed)).length, `${id}: ${packed.length}`);
    }
});

test('a packed code needs no escaping in a URL and never ends in punctuation a chat app drops', () => {
    const rnd = random(7);
    for (let i = 0; i < 500; i++) {
        const code = packConfig(randomConfig(rnd));
        assert.equal(encodeURIComponent(code), code);
        assert.match(code, /^1[\w-]*[A-Za-z0-9]$/);
    }
});

test('gear worn twice is written once', () => {
    const e = [[17440, 13], [22280, 13], [26640, 13], [3580, 13], [620, 11]];
    const one = packConfig({ s: fleet(ship(10101, { e })) }).length;
    const six = packConfig({ s: Array.from({ length: 6 }, (_, i) => ship(10101 + i, { e })) }).length;
    assert.ok(six < one * 4, `${one} for one ship, ${six} for six`);
});

test('a cut, altered or foreign code reads as null, never as another fleet', () => {
    const code = packConfig({ s: fleet(ship(20516, { e: [[17440, 13], null, [500, 3], null, null] }), ship(10706)), t: { k: 'meta', b: 970112, ti: 15 } });
    for (let n = 0; n < code.length; n++) assert.equal(unpackConfig(code.slice(0, n)), null, `cut at ${n}`);
    for (let n = 0; n < code.length; n++) {
        const other = code[n] === 'A' ? 'B' : 'A';
        assert.equal(unpackConfig(code.slice(0, n) + other + code.slice(n + 1)), null, `changed at ${n}`);
    }
    for (const junk of ['', '1', '1!!', '2abc', 'not-a-payload!!', null, undefined, code + 'A', ` ${code}`]) {
        assert.equal(unpackConfig(junk), null, String(junk));
    }
});

test('the layout is frozen: a link shared today still opens', () => {
    const config = {
        f: [
            fleet(ship(20516, { l: 120, a: 'oath', e: [[17440, 13, 500, 3], null, [22280, 10], null, null], sp: [1070220, 10], r: 1, x: ship(10706, { e: [[17440, 13], null, null, null, null], f: 0 }) })),
            fleet(null, { g: 1050001, l: 1, a: 'love', e: none }),
        ],
        af: 1,
        sb: [[ship(20801), null, null]],
        t: { k: 'preset', p: 'medium', ad: 'full', df: 'normal', o: { hp: 1000000 }, w: 120 },
    };
    assert.equal(packConfig(config), '1ZQJHxkhtAgDJNEWjQtEHGinSGAEBAsjAAQgQEAsooIAAU9dpXIMsPlxGbO');
    assert.deepEqual(unpackConfig('1ZQJHxkhtAgDJNEWjQtEHGinSGAEBAsjAAQgQEAsooIAAU9dpXIMsPlxGbO'), config);
});
