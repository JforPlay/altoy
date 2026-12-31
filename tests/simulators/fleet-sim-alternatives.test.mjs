import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { state } from './real-fleet.mjs';
import { simulateFleetDamage } from '../../public/js/simulators/fleet-sim.damage.js';
import { setGear, swapGear, withShip, swapShip } from '../../public/js/simulators/fleet-sim.alternatives.js';
import {
    serializeFleet, deserializeFleet, encodeFleetConfig, decodeFleetConfig, serializeSections, deserializeSections,
    presetCode,
} from '../../public/js/simulators/fleet-sim.saves.js';

const A = { id: 17440, level: 13 };
const B = { id: 22280, level: 10 };
const C = { id: 500, level: 3 };
const ship = (gid, extra = {}) => ({
    gid, level: 125, affinity: 'love', equips: [null, null, null, null, null], spWeapon: null, ...extra,
});
const worn = (gear) => ship(1, { equips: [gear, null, null, null, null] });

test('a gear alternative is set, replaced, swapped and removed without touching the worn gear', () => {
    const cfg = worn({ ...A });
    setGear(cfg, 0, { ...B }, true);
    assert.deepEqual(cfg.equips[0], { ...A, alt: B });
    setGear(cfg, 0, { ...C }, true);
    assert.deepEqual(cfg.equips[0], { ...A, alt: C });
    swapGear(cfg, 0);
    assert.deepEqual(cfg.equips[0], { ...C, alt: A });
    swapGear(cfg, 0);
    assert.deepEqual(cfg.equips[0], { ...A, alt: C }, 'two swaps are no swap');
    setGear(cfg, 0, null, true);
    assert.deepEqual(cfg.equips[0], A);
    assert.equal('alt' in cfg.equips[0], false);
});

test('new worn gear keeps the alternative; taking the gear off empties the slot', () => {
    const cfg = worn({ ...A, alt: { ...B } });
    setGear(cfg, 0, { ...C });
    assert.deepEqual(cfg.equips[0], { ...C, alt: B });
    setGear(cfg, 0, null);
    assert.equal(cfg.equips[0], null);
});

test('an empty slot takes no alternative, and a swap without one does nothing', () => {
    const cfg = worn(null);
    setGear(cfg, 0, { ...B }, true);
    assert.equal(cfg.equips[0], null);
    swapGear(cfg, 0);
    assert.equal(cfg.equips[0], null);
    const plain = worn({ ...A });
    swapGear(plain, 0);
    assert.deepEqual(plain.equips[0], A);
    const bare = { gid: 1 };
    setGear(bare, 2, { ...A });
    assert.deepEqual(bare.equips, [null, null, A, null, null]);
});

test('a ship swap trades the whole card, and two swaps are no swap', () => {
    const main = ship(1, { level: 120, equips: [{ ...A, alt: { ...B } }, null, null, null, null], retrofit: true });
    const alt = ship(2, { affinity: 'oath', spWeapon: { id: 10000, level: 8 }, fate: false });
    const card = { ...main, alt };
    assert.deepEqual(swapShip(card), { ...alt, alt: main });
    assert.deepEqual(swapShip(swapShip(card)), card);
    assert.equal(swapShip(main), main);
});

test('a new main ship keeps the alternative of the card', () => {
    const alt = ship(2);
    assert.deepEqual(withShip({ ...ship(1), alt }, ship(3)), { ...ship(3), alt });
    assert.deepEqual(withShip(ship(1), ship(3)), ship(3));
    assert.deepEqual(withShip(null, ship(3)), ship(3));
});

const rich = () => ship(20516, {
    equips: [{ ...A, alt: { ...B } }, null, { ...C }, null, null],
    spWeapon: { id: 1070220, level: 10 }, retrofit: true,
    alt: ship(10706, { level: 100, affinity: 'oath', equips: [{ ...B, alt: { ...C } }, null, null, null, null], fate: false }),
});

test('saves and links carry both kinds of alternative, in every section', () => {
    const main = [rich(), null, null, null, null, null];
    assert.deepEqual(deserializeFleet(JSON.parse(JSON.stringify(serializeFleet(main)))), main);

    const state = {
        fleets: [main, main], activeFleet: 1, damageTarget: null,
        subFleets: [[rich(), null, null]], activeSubFleet: 0, support: [rich(), null, null, null, null, null],
    };
    const out = decodeFleetConfig(encodeFleetConfig(state));
    assert.deepEqual(out.fleets, state.fleets);
    assert.deepEqual(out.subFleets, state.subFleets);
    assert.deepEqual(out.support, state.support);
    const back = deserializeSections(JSON.parse(JSON.stringify(serializeSections(state))));
    assert.deepEqual([back.subFleets, back.support], [state.subFleets, state.support]);
});

test('a save without alternatives keeps the shape older builds wrote', () => {
    const [saved] = serializeFleet([worn({ ...A })]);
    assert.deepEqual(saved.equips[0], A);
    assert.equal('alt' in saved, false);
});

test('a damaged alternative is dropped or clamped, and never nests', () => {
    const [saved, broken] = deserializeFleet([
        { ...worn({ ...A, alt: { id: 500, level: 99 } }), alt: { ...ship(2, { level: 999 }), alt: ship(3) } },
        { ...worn({ ...A, alt: { id: '<img>', level: 1 } }), alt: { gid: '__proto__' } },
    ]);
    assert.deepEqual(saved.equips[0].alt, { id: 500, level: 13 });
    assert.equal(saved.alt.level, 125);
    assert.equal('alt' in saved.alt, false);
    assert.deepEqual(broken.equips[0], A);
    assert.equal('alt' in broken, false);

    const legacy = btoa(JSON.stringify({ s: [
        { g: 1, l: 1, e: [[17440, 13, 'x', 5], [500, 1, 22280, 99]], x: { g: 2, l: 999, e: [], sp: [9000, 10], x: { g: 3 } } },
        { g: 1, l: 1, e: [], x: 7 },
    ] }));
    const [linked, junk] = decodeFleetConfig(legacy, () => 0).fleets[0];
    assert.deepEqual(linked.equips, [A, { id: 500, level: 1, alt: { id: 22280, level: 13 } }]);
    assert.deepEqual([linked.alt.level, linked.alt.spWeapon.level, 'alt' in linked.alt], [125, 0, false]);
    assert.equal('alt' in junk, false);
});

test('no calculation reads an alternative: every preset deals the same damage with and without them', async () => {
    const file = new URL('../../src/data/fleet_sim_presets.json', import.meta.url);
    for (const { id, code } of JSON.parse(readFileSync(file, 'utf8')).presets) {
        const { fleets, activeFleet } = decodeFleetConfig(presetCode(code));
        const plain = fleets[activeFleet];
        // 렉싱턴Ⅱ and 요크타운Ⅱ buff others and each other: as alternatives they must not.
        const waiting = ['렉싱턴Ⅱ', '요크타운Ⅱ'].map((name) => state.shipData.find((s) => s.name === name).gid);
        const rich = plain.map((s, i) => s && {
            ...s, equips: s.equips.map((g) => g && { ...g, alt: { ...B } }), alt: ship(waiting[i % 2], { equips: s.equips }),
        });
        const target = { kind: 'preset', presetKey: 'heavy' };
        const run = async (fleet) => JSON.stringify(await simulateFleetDamage(fleet, target));
        assert.equal(await run(rich), await run(plain), id);
        assert.notEqual(await run(rich.map(swapShip)), await run(plain), `${id}: the check sees a real change`);
    }
});

test('a ship on two cards has a result row for each card', async () => {
    const gid = (name) => state.shipData.find((x) => x.name === name).gid;
    const lion = (gear) => ship(gid('라이온'), { equips: [gear, null, null, null, null] });
    const fleet = [lion({ id: 14440, level: 13 }), null, lion(null), null, null, null];
    const { perShip } = await simulateFleetDamage(fleet, { kind: 'preset', presetKey: 'heavy' });
    assert.deepEqual(perShip.map((r) => r.slot), [0, 2]);
    assert.notEqual(Math.round(perShip[0].dps), Math.round(perShip[1].dps));
});
