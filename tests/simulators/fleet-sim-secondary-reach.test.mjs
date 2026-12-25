/**
 * A back-row 부포 has a weapon `range` of 50–70 and cannot reach the boss; the skills that buy the reach back
 * are an allowlist, because the buffs are runtime and absent from the equipment. An equippable 80+ range gun
 * makes the allowlist incomplete and must fail here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hasSecondaryReach } from '../../public/js/simulators/fleet-sim.damage.js';
import { simulateAttacker } from '../../public/js/engine/damage/index.js';
import { makeTarget } from '../../public/js/engine/damage/targets.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const SHIPS = read('../../public/data/ship_info_data.json');
const EQUIPS = read('../../public/data/equip/equip_data_full.json');
const WEAPONS = read('../../public/data/sim/weapon_property.json');

const byName = (n) => SHIPS.find((s) => s.name === n);

function mergeWeapon(w, depth = 0) {
    if (!w || w.base == null || depth > 8) return w;
    const base = WEAPONS[w.base];
    return base ? { ...mergeWeapon(base, depth + 1), ...w } : w;
}

// Derived from `equip_2` on the back-row hulls that have a 부포 slot (4 = BC, 5 = BB). Hardcoding it picks up a
// submarine 203mm at range 80 that no BB can equip.
const SECONDARY_EQUIP_TYPES = new Set(
    SHIPS.filter((s) => s.type === 4 || s.type === 5).flatMap((s) => s.equip_2 || []));

test('no equippable 부포 reaches the boss natively — the allowlist is the whole exception set', () => {
    let checked = 0;
    let longest = 0;
    for (const equip of Object.values(EQUIPS)) {
        if (!equip || !SECONDARY_EQUIP_TYPES.has(equip.type) || !equip.levels?.length) continue;
        const lv = equip.levels[equip.levels.length - 1];
        const wid = Array.isArray(lv.weapon_id) ? lv.weapon_id[0] : lv.weapon_id;
        const w = mergeWeapon(WEAPONS[wid]);
        if (!w || w.range == null) continue;
        checked++;
        longest = Math.max(longest, w.range);
    }
    assert.ok(SECONDARY_EQUIP_TYPES.size > 0, 'no 부포 slot types found — ship_info_data shape moved');
    assert.ok(checked > 100, `only ${checked} secondary-capable equips found — data shape moved`);
    // The skills that grant reach set it to 80/95/105, so 80 is the bar they clear.
    assert.ok(longest < 80, `a 부포 now reaches ${longest} natively — revisit SECONDARY_REACH_SKILLS`);
});

test('hasSecondaryReach names exactly the ships whose skill text extends a short-range slot', () => {
    const reaching = SHIPS.filter((s) => hasSecondaryReach(s, true, true)).map((s) => s.name).sort();
    assert.deepEqual(reaching, ['발파라이소', '비스마르크', '오미', '타마키', '플랑드르',
        '베아른', '베아른·META', '이글', '프리츠 루메이', '샤른호르스트·META'].sort());
});

test('알자스 has no reach skill; 발파라이소 does', () => {
    assert.equal(hasSecondaryReach(byName('알자스'), true, true), false);
    assert.equal(hasSecondaryReach(byName('발파라이소'), true, true), true);
});

test('an excluded weapon keeps its row but leaves the ship total and the damage curve', () => {
    const profile = { accuracy: 100, luck: 30, level: 125, reload: 200 };
    const gun = {
        attackAttribute: 'cannon', stat: 900, damage: 100, corrected: 100, ratio: 100,
        potential: 1, bulletsPerSalvo: 3, damageType: 1, ammoType: 1,
        reloadMax: 300, cycleExtra: 0, initialDelay: 0, startsOnCooldown: false,
        preloadShare: 0, label: '주포',
    };
    const secondary = { ...gun, reloadMax: 60, label: '부포' };
    const target = makeTarget('heavy');

    const both = simulateAttacker(profile, [gun, secondary], target, { window: 60 });
    const dropped = simulateAttacker(profile, [gun, { ...secondary, excluded: true }], target, { window: 60 });
    const gunOnly = simulateAttacker(profile, [gun], target, { window: 60 });

    assert.equal(dropped.perWeapon.length, 2);
    assert.equal(dropped.perWeapon[1].excluded, true);
    assert.ok(dropped.perWeapon[1].dps > 0);
    assert.equal(dropped.perWeapon[1].dps, both.perWeapon[1].dps);
    assert.equal(dropped.total, gunOnly.total);
    assert.ok(both.total > dropped.total * 2, 'fixture no longer exercises a dominating 부포');
    // One schedule means the kill-time solve cannot see it either.
    assert.equal(dropped.schedules.length, 1);
});
