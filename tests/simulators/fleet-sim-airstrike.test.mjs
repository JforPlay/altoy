import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeWeaponWithBase } from '../../public/js/simulators/fleet-sim.data.js';
import { barrageBulletCount, attackAttributeKey, resolveWeaponDescriptors, resolveBarrageDot } from '../../public/js/simulators/fleet-sim.damage.js';
import { calculateAirAssistReloadMax, calculateReloadTime } from '../../public/js/engine/damage/reload.js';
import { statTableKey } from '../../public/js/ship-stat-table.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../public/data/${p}`, import.meta.url), 'utf8'));

const WEAPONS = read('sim/weapon_property.json');
const AIRCRAFT = read('sim/aircraft_template.json');
const BARRAGES = read('sim/barrage_template.json');
const EQUIPS = read('equip/equip_data_full.json');
const BULLETS = read('sim/bullet_template.json');
const SHIPS = read('ship_info_data.json');

const getWeapon = (id) => WEAPONS[String(id)] || null;
const getAircraft = (id) => AIRCRAFT[String(id)] || null;
const getBarrage = (id) => BARRAGES[String(id)] || null;
const getBullet = (id) => BULLETS[String(id)] || null;
const equipById = (id) => (Array.isArray(EQUIPS) ? EQUIPS : Object.values(EQUIPS)).find((e) => e.id === id);
const shipByName = (n) => Object.values(SHIPS).find((s) => s.name === n);

const launchers = (equipId) => {
    const e = equipById(equipId);
    const wid = e.levels[e.levels.length - 1].weapon_id;
    return (Array.isArray(wid) ? wid : [wid]).map((id) => mergeWeaponWithBase(getWeapon(id), getWeapon));
};

const STRIKE_AIRCRAFT_TYPE = 10;
const AIRCRAFT_GUN_TYPE = 4;
const LA9 = 85600;           // 시제형 함상식 La-9 — a fighter whose ordnance is the S-21 rocket
const F6F_HVAR = 17440;      // F6F 헬캣(HVAR 탑재형) — 키어사지's stock aviation slot

test('the F6F HVAR launcher is a hive, and its bullet_ID is empty', () => {
    const [launcher] = launchers(F6F_HVAR);
    assert.equal(launcher.type, STRIKE_AIRCRAFT_TYPE);
    // The surface path looks up bullet_ID[0], and an airstrike launcher carries aircraft, not bullets.
    assert.deepEqual(launcher.bullet_ID, []);
});

test('the launcher id doubles as the aircraft_template id', () => {
    const [launcher] = launchers(F6F_HVAR);
    const ac = mergeWeaponWithBase(getAircraft(launcher.id), getAircraft);
    assert.ok(Array.isArray(ac.weapon_ID) && ac.weapon_ID.length > 0);
});

test('the plane drops one real ordnance; its strafing guns are anti-air only', () => {
    const [launcher] = launchers(F6F_HVAR);
    const ac = mergeWeaponWithBase(getAircraft(launcher.id), getAircraft);
    const subs = ac.weapon_ID.map((id) => mergeWeaponWithBase(getWeapon(id), getWeapon));

    const guns = subs.filter((w) => w.type === AIRCRAFT_GUN_TYPE);
    const ordnance = subs.filter((w) => w.type !== AIRCRAFT_GUN_TYPE);
    assert.equal(guns.length, 2, 'the two strafing autocannons');
    assert.equal(ordnance.length, 1, 'the HVAR rocket');

    // A strafing gun is BattleAntiAirUnit and can never touch a boss. Its flat [1,1,1] mods are the giveaway.
    for (const g of guns) assert.deepEqual(getBulletMods(g), [1, 1, 1]);

    const [rocket] = ordnance;
    assert.equal(attackAttributeKey(rocket.attack_attribute), 'air');
    assert.ok(barrageBulletCount(rocket.barrage_ID, getBarrage) > 0);
});

function getBulletMods(w) {
    const bullets = read('sim/bullet_template.json');
    const id = Array.isArray(w.bullet_ID) ? w.bullet_ID[0] : w.bullet_ID;
    return bullets[String(id)].damage_type;
}

test('키어사지 airstrike reload = avg(hive reload_max) × 2.2, not the bare launcher reload', () => {
    const ship = shipByName('키어사지');
    assert.equal(ship.type, 10, '항전');

    // base_list at max limit break: [주포 1, 함재기 4, 대공 1].
    const baseList = Object.values(ship.base_list).pop();
    assert.deepEqual(baseList, [1, 4, 1]);

    const [launcher] = launchers(F6F_HVAR);
    const hiveReloads = Array(baseList[1]).fill(launcher.reload_max);
    const combined = calculateAirAssistReloadMax(hiveReloads);
    assert.equal(combined, launcher.reload_max * 2.2);

    // At the card's 장전 193 the game shows ~19.4s.
    const seconds = calculateReloadTime(combined, 193);
    assert.ok(seconds > 19.2 && seconds < 19.5, `expected ~19.35s, got ${seconds}`);
    assert.ok(Math.abs(calculateReloadTime(launcher.reload_max, 193) - 8.8) < 0.01);
});

test('a 3/3/2 carrier weighs its slots by plane count, not 1:1:1', () => {
    // The slots must differ: with equal reloads an unweighted mean passes unnoticed.
    const weighted = calculateAirAssistReloadMax([100, 100, 100, 200, 200, 200, 300, 300]);
    const unweighted = calculateAirAssistReloadMax([100, 200, 300]);
    assert.notEqual(weighted, unweighted);
    assert.equal(weighted, (1500 / 8) * 2.2);   // 3×100 + 3×200 + 2×300
});

/** These are WEAPON ids, not equip ids. 엔터프라이즈's own defaults are 109/111/110. */
test('the default aircraft ids resolve as strike-aircraft weapons, not equips', () => {
    for (const [id, expected] of [[109, 1800], [110, 3114], [111, 3600]]) {
        const w = mergeWeaponWithBase(getWeapon(id), getWeapon);
        assert.ok(w, `weapon_property[${id}] missing — the empty-slot fallback has no source`);
        assert.equal(w.type, STRIKE_AIRCRAFT_TYPE, `default ${id} must be a hive`);
        assert.equal(w.reload_max, expected);
    }

    // 엔터프라이즈 base_list 3/3/2 with only the fighter slot filled (F6F+13 = 1639): the game shows 37.2s,
    // ignoring the defaults gives 22.3s.
    const equipped = calculateAirAssistReloadMax(Array(3).fill(1639));
    const withDefaults = calculateAirAssistReloadMax(
        [...Array(3).fill(1639), ...Array(3).fill(3600), ...Array(2).fill(3114)]);
    assert.ok(calculateReloadTime(withDefaults, 132) - calculateReloadTime(equipped, 132) > 10);
});

/**
 * 나히모프's 19810 → weapon 164770 and 프리츠 루메이's 150750 → 167000 are STRIKE_AIRCRAFT weapons with an EMPTY
 * bullet_ID. A skill hive has no `base_list`: its plane count is its OWN barrage expansion
 * (battlehiveunit.lua SingleFire).
 */
test('a barrage-fired hive expands into its planes ordnance, not nothing', () => {
    const deps = { getAircraft, getWeapon, getBullet, getBarrage };

    for (const [weaponId, planes, subDamage] of [[164770, 5, 200], [167000, 3, 160]]) {
        const hive = mergeWeaponWithBase(getWeapon(weaponId), getWeapon);
        assert.equal(hive.type, STRIKE_AIRCRAFT_TYPE);
        assert.deepEqual(hive.bullet_ID, [], 'a hive carries no bullets — that is why it used to resolve to nothing');
        assert.equal(barrageBulletCount(hive.barrage_ID, getBarrage), planes);

        const out = resolveWeaponDescriptors(hive, { aviation: 1000 }, { ...deps, mountCount: 1 });
        assert.equal(out.length, 1, `weapon ${weaponId} should yield exactly one ordnance descriptor`);
        const { d, weapon } = out[0];
        assert.equal(d.attackAttribute, 'air');
        assert.equal(d.damage, subDamage);
        assert.equal(d.stat, 1000, 'aviation is the scaling stat');
        assert.equal(d.bulletsPerSalvo, barrageBulletCount(weapon.barrage_ID, getBarrage) * planes);
        // the DOT lane reads bullets off the ORDNANCE, never off the bulletless hive
        assert.ok(weapon.bullet_ID.length > 0);
    }

    const hive = mergeWeaponWithBase(getWeapon(164770), getWeapon);
    assert.deepEqual(resolveWeaponDescriptors(hive, { aviation: 1000 }, { ...deps, getAircraft: undefined }), []);
});

/**
 * The plane count is `mountCount × hive barrage expansion` for BOTH callers: a launcher that spawns more than
 * one plane per hive would silently double every carrier.
 */
test('every equipped strike launcher spawns exactly one plane per hive', () => {
    let checked = 0;
    for (const equip of Object.values(EQUIPS)) {
        for (const level of equip.levels || []) {
            for (const id of [].concat(level?.weapon_id ?? [])) {
                const w = mergeWeaponWithBase(getWeapon(id), getWeapon);
                if (!w || w.type !== STRIKE_AIRCRAFT_TYPE) continue;
                assert.equal(barrageBulletCount(w.barrage_ID, getBarrage), 1,
                    `equip ${equip.id} launcher ${id} spawns more than one plane per hive`);
                checked++;
            }
        }
    }
    assert.ok(checked > 1600, `expected the full launcher corpus, saw ${checked}`);
});

/**
 * One hive row expands into one descriptor PER ORDNANCE, each carrying the row's full activation count, so a
 * per-descriptor sum multiplies the burn. No graph hive carries a DOT, so nothing else would catch it.
 */
test('a burn counts activations once per row, not once per descriptor', () => {
    const dot = { a: 'air', v: 100, int: 3, life: 9, stack: 1 };
    const bullet = { attach_buff: [{ buff_id: 7, rant: 10000, buff_level: 1 }] };
    const weapon = { bullet_ID: [1], barrage_ID: [] };
    const deps = {
        getDot: (id) => (id === 7 ? dot : null),
        getBullet: () => bullet,
        getBarrage: () => null,
        stats: { aviation: 0 },
        simCtx: { window: 60 },
        hitRate: 1,
    };
    const d = () => ({ activations: 4, damage: 10, corrected: 100, bulletsPerSalvo: 2 });
    const row = { weaponId: 99 };

    const oneRow = resolveBarrageDot(
        [{ d: d(), weapon, weaponId: 99, row }, { d: d(), weapon, weaponId: 99, row }], '', deps,
    );
    const twoRows = resolveBarrageDot(
        [{ d: d(), weapon, weaponId: 99, row }, { d: d(), weapon, weaponId: 99, row: { weaponId: 99 } }], '', deps,
    );
    assert.ok(oneRow && twoRows, 'both cases must produce a burn');
    assert.ok(twoRows.descriptor.activations > oneRow.descriptor.activations,
        'two triggers must out-tick two ordnance off one trigger');
});

/**
 * Two orderings are load-bearing. The aircraft test runs AFTER the bullet lookup: 1537 weapons carry an
 * aircraft_template entry AND a real bullet. It runs BEFORE attack_attribute: the LAUNCHER's own is 0 on 20
 * of the 33, only the ordnance carries the real one.
 */
test('a skill-fired INTERCEPT_AIRCRAFT resolves to its ordnance', () => {
    const deps = { getWeapon, getAircraft, getBullet, getBarrage };
    // 인트레피드 13070 w69170: launcher attr 4, 3 planes, two bombs (380 + 220).
    // 다이호 11620 w67310: launcher attr 0 — the case an attribute pre-filter kills.
    for (const [id, planes] of [[69170, 3], [67310, 1]]) {
        const w = mergeWeaponWithBase(getWeapon(id), getWeapon);
        assert.equal(w.type, 11, `w${id} must be INTERCEPT_AIRCRAFT`);
        assert.equal(getBullet(w.bullet_ID[0]), null, `w${id} bullet_ID must hold an aircraft id`);
        const out = resolveWeaponDescriptors(w, { aviation: 1000, firepower: 1000, torpedo: 1000 },
            { ...deps, mountCount: 1 });
        assert.ok(out.length > 0, `w${id} must resolve to ordnance`);
        assert.equal(barrageBulletCount(w.barrage_ID, getBarrage), planes, `w${id} plane count`);
        for (const { d } of out) assert.ok(d.damage > 0 && d.bulletsPerSalvo > 0);
    }
});

test('a gun whose id also exists in aircraft_template stays on the bullet path', () => {
    const deps = { getWeapon, getAircraft, getBullet, getBarrage };
    let checked = 0;
    for (const id of Object.keys(WEAPONS)) {
        const w = mergeWeaponWithBase(getWeapon(id), getWeapon);
        if (!w || w.type === 10 || !getAircraft(id)) continue;
        const bid = Array.isArray(w.bullet_ID) ? w.bullet_ID[0] : w.bullet_ID;
        if (!getBullet(bid) || !attackAttributeKey(w.attack_attribute)) continue;
        const [first] = resolveWeaponDescriptors(w, { aviation: 1, firepower: 1, torpedo: 1 }, deps);
        assert.equal(first?.weapon?.id, w.id, `w${id} must resolve as itself, not as its aircraft`);
        checked++;
    }
    assert.ok(checked > 500, `expected many gun/aircraft id collisions, saw ${checked}`);
});

// barrage 2221 states primal_repeat 3 and the count is primal+1: the repeats are IN ADDITION to the first
// shot. 프리츠 루메이's 함재기 수 is 2/2/1 at base and 4/4/1 at MLB.
test('a fighter with air-to-surface rockets counts them, planes x rockets', () => {
    const rumey = shipByName('프리츠 루메이');
    assert.deepEqual(rumey.mounts[statTableKey(rumey, true)], [4, 4, 1], '루메이 MLB 함재기 수');

    const planes = rumey.mounts[statTableKey(rumey, true)][0];
    const [hive] = launchers(LA9);                     // 시제형 함상식 La-9 +13
    assert.equal(hive.type, STRIKE_AIRCRAFT_TYPE);
    const out = resolveWeaponDescriptors(hive, { aviation: 1000 }, {
        getWeapon, getAircraft, getBarrage, getBullet, mountCount: planes,
    });

    // A fighter is NOT damage-less: only weapon type 4 (기총) may be dropped.
    assert.equal(out.length, 1, 'the S-21 rocket, with the strafing gun dropped');
    const [{ d, weapon }] = out;
    assert.notEqual(weapon.type, AIRCRAFT_GUN_TYPE);
    assert.equal(d.mounts, planes, 'planes per slot, reported for display');
    assert.equal(d.bulletsPerSalvo, barrageBulletCount(weapon.barrage_ID, getBarrage) * planes);
    assert.equal(barrageBulletCount(weapon.barrage_ID, getBarrage), 4, 'S-21 x4 = primal_repeat 3 + 1');
    assert.equal(d.bulletsPerSalvo, 16, '4 planes x 4 S-21 rockets');
});
