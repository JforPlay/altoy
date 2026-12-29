/**
 * `weaponReloadRatio` + `wtype` (weapon_property.type: 23 전함 주포, 16 어뢰, "airAssist")
 * `slotDamageRatio` + `slots` (1-based equip index)
 * A MATCHED PAIR: honouring only the reload half reports 괴츠 ~1.8x too high.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, resolvePassiveBuffs, sumWeaponModifiers, sumDamageBuffs } from '../../public/js/simulators/fleet-sim.calc.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../../public/data/${path}`, import.meta.url), 'utf8'));
const PASSIVES = read('sim/fleet_sim_passive_skills.json');
const SHIPS = read('ship_info_data.json');
const shipList = Array.isArray(SHIPS) ? SHIPS : Object.values(SHIPS);
const byName = (name) => shipList.find((s) => s.name === name);

/** 괴츠 폰 베를리힝겐 — the worked example. */
const GOETZ_SKILL = '152340';
const BB_MAIN_GUN = 23;      // weapon_property.type
const MAIN_GUN_SLOT = 1;     // 1-based equip index, the game's own numbering

const topLevel = (entry) => entry.levels[Math.max(...Object.keys(entry.levels).map(Number))];
const fleetOf = (ship) => [ship, null, null, null, null, null];

test('괴츠 152340 emits BOTH halves of the pair at max level', () => {
    const rows = topLevel(PASSIVES[GOETZ_SKILL]);
    const reload = rows.filter((r) => r.attr === 'weaponReloadRatio');
    const damage = rows.filter((r) => r.attr === 'slotDamageRatio');

    assert.deepEqual(reload, [{ src: 152342, attr: 'weaponReloadRatio', value: -0.5, type: 'flat', wtype: BB_MAIN_GUN }]);
    assert.deepEqual(damage, [{ src: 152343, attr: 'slotDamageRatio', value: -0.45, type: 'flat', slots: [MAIN_GUN_SLOT] }]);
});

test('그 스킬은 괴츠의 것 — the roster still pins the pair to her', () => {
    const goetz = byName('괴츠 폰 베를리힝겐');
    assert.ok(goetz, '괴츠 폰 베를리힝겐 missing from the roster');
    assert.ok(GOETZ_SKILL in (goetz.skill || {}), 'skill 152340 no longer hers');
});

test('sumWeaponModifiers resolves a fleet into per-weapon-type and per-slot totals', () => {
    setup({ passiveSkillData: PASSIVES });
    const goetz = byName('괴츠 폰 베를리힝겐');
    const buffs = resolvePassiveBuffs(goetz, fleetOf(goetz), 0);
    const mods = sumWeaponModifiers(buffs);

    assert.equal(mods.reloadByWeaponType[BB_MAIN_GUN], -0.5);
    assert.equal(mods.damageBySlot[MAIN_GUN_SLOT], -0.45);
});

test('the two attrs never leak into the stat total or the flat damage ratio', () => {
    setup({ passiveSkillData: PASSIVES });
    const goetz = byName('괴츠 폰 베를리힝겐');
    const buffs = resolvePassiveBuffs(goetz, fleetOf(goetz), 0);

    assert.deepEqual(sumDamageBuffs(buffs), {
        bullet: 0, cannon: 0, air: 0, torpedo: 0, byArmor: {}, byAmmo: {}, byTag: {},
    });

    const statAttrs = new Set(['durability', 'cannonPower', 'airPower', 'torpedoPower',
        'antiAirPower', 'dodgeRate', 'attackRating', 'loadSpeed', 'antiSubPower']);
    for (const attr of ['weaponReloadRatio', 'slotDamageRatio']) {
        assert.ok(!statAttrs.has(attr), `${attr} collides with a ship stat`);
    }
});

test('a bonus that ends with the first salvo is not in the data', () => {
    // 상 마르티뉴 17200: its -80% is real in the config and lasts exactly one salvo in the fight.
    assert.deepEqual((PASSIVES['17200'] ? topLevel(PASSIVES['17200']) : []).filter((r) => r.attr === 'weaponReloadRatio'), []);
});

test('울리히 폰 후텐 has both halves too, but only as a consort', () => {
    setup({ passiveSkillData: PASSIVES });
    const ulrich = byName('울리히 폰 후텐');
    const mods = (fleet) => sumWeaponModifiers(resolvePassiveBuffs(ulrich, fleet, fleet.indexOf(ulrich)));
    const as = (...fleet) => [mods(fleet).reloadByWeaponType[BB_MAIN_GUN], mods(fleet).damageBySlot[MAIN_GUN_SLOT]];
    assert.deepEqual(as(byName('후드'), ulrich, null, null, null, null), [-0.5, -0.45]);
    assert.deepEqual(as(ulrich, byName('후드'), null, null, null, null), [undefined, undefined]);
});

test('a skill read only in part does not reach the weapons', () => {
    setup({ passiveSkillData: PASSIVES });
    for (const skill of ['13410', '152990', '17890', '110190', '110210']) {
        const rows = topLevel(PASSIVES[skill]).map((r) => ({ ...r, skill }));
        assert.ok(rows.some((r) => ['weaponReloadRatio', 'slotDamageRatio'].includes(r.attr)), `${skill} has nothing to leave out`);
        const mods = sumWeaponModifiers(rows);
        assert.deepEqual([mods.reloadByWeaponType, mods.damageBySlot], [{}, {}], skill);
    }
});

test('every skill that changes one weapon has been read against its KR text', () => {
    // A new id here: does it last the whole battle, and does the data hold both its good and its bad half? If not it
    // belongs in HALF_READ_SKILLS or, for gear, HALF_READ_GEAR_SKILLS (fleet-sim.calc.js).
    const live = new Set([
        ...shipList.flatMap((s) => Object.keys(s.skill || {})),
        ...Object.values(read('equip/equip_data_full.json')).flatMap((e) => (e.levels || []).flatMap((l) => (l.skill_id || []).map(([id]) => id))),
        ...Object.values(read('sim/spweapon_data.json').weapons).flatMap((w) => [w.effect_id, ...(w.skill_upgrade || []).map(([, id]) => id)]),
    ].map(String));
    const found = Object.keys(PASSIVES).filter((id) => live.has(id)
        && topLevel(PASSIVES[id]).some((r) => ['weaponReloadRatio', 'slotDamageRatio'].includes(r.attr)));
    assert.deepEqual(found.sort((a, b) => a - b), ['6310', '6450', '6480', '6780', '12120', '13260', '13410', '14380', '15060',
        '15460', '17890', '18350', '19350', '60380', '105090', '110190', '110210', '111150', '151230', '152340', '152990', '902100', '1011330']);
});

test('the permanent ones reach the weapons', () => {
    const expected = {
        152340: { reload: { [BB_MAIN_GUN]: -0.5 }, damage: { [MAIN_GUN_SLOT]: -0.45 } },
        18350: { reload: { [BB_MAIN_GUN]: -0.4 }, damage: {} },
        19350: { reload: { [BB_MAIN_GUN]: -0.4 }, damage: {} },
        15460: { reload: {}, damage: { [MAIN_GUN_SLOT]: 0.1 } },
        151230: { reload: {}, damage: { [MAIN_GUN_SLOT]: 0.08 } },
    };
    setup({ passiveSkillData: PASSIVES });
    for (const [skillId, want] of Object.entries(expected)) {
        const owner = shipList.find((s) => skillId in (s.skill || {}));
        assert.ok(owner, `no ship carries skill ${skillId}`);
        const mods = sumWeaponModifiers(resolvePassiveBuffs(owner, fleetOf(owner), 0));
        assert.deepEqual(mods.reloadByWeaponType, want.reload, `${skillId} reload`);
        assert.deepEqual(mods.damageBySlot, want.damage, `${skillId} damage`);
    }
});
