/**
 * `weaponReloadRatio` + `wtype` (weapon_property.type: 23 전함 주포, 16 어뢰, "airAssist")
 * `slotDamageRatio` + `slots` (1-based equip index)
 * A MATCHED PAIR: honouring only the reload half reports 괴츠 ~1.8x too high.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, resolvePassiveBuffs, sumWeaponModifiers, sumDamageBuffs } from '../../public/js/simulators/fleet-sim.calc.js';
import { _applyWeaponModifiers, weaponEvents } from '../../public/js/simulators/fleet-sim.damage.js';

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

const modsOf = (...skills) => sumWeaponModifiers(skills.flatMap((skill) => topLevel(PASSIVES[skill]).map((r) => ({ ...r, skill }))));
/** What a weapon's reload (1000) becomes after 0, 1, 2 ... salvos; 0 is the opening cooldown. */
const reloads = (weapon, mods) => {
    const w = { reloadMax: 1000, startsOnCooldown: true, ...weapon };
    _applyWeaponModifiers([w], mods);
    return [0, 1, 2, 3, 4].map((n) => Math.round(w.reloadMax + (w.reloadAfter?.(n) ?? 0)));
};

test('a reload that is shorter for the first salvos only', () => {
    const gun = { weaponType: BB_MAIN_GUN };
    const torpedo = { weaponType: 16 };
    assert.deepEqual(reloads(gun, modsOf('17200')), [200, 1000, 1000, 1000, 1000]);      // 상 마르티뉴: the first
    assert.deepEqual(reloads(gun, modsOf('13200')), [600, 600, 600, 1000, 1000]);        // 꼬마 리나운: three
    assert.deepEqual(reloads(torpedo, modsOf('18270')), [300, 300, 1000, 1000, 1000]);   // 체셔 (운명): two
    assert.deepEqual(reloads(torpedo, modsOf('17200')), [1000, 1000, 1000, 1000, 1000]);
    assert.deepEqual(modsOf('17200').reloadByWeaponType, {}, 'the card shows the reload she has from then on');
    // A loaded gun or tube leaves at once, and the reload that starts then is the first (스트라스부르, 맨체스터).
    assert.deepEqual(reloads({ ...gun, readySalvos: 1 }, modsOf('150250')), [500, 1000, 1000, 1000, 1000]);
    assert.deepEqual(reloads({ ...torpedo, readySalvos: 1 }, modsOf('16140')), [300, 1000, 1000, 1000, 1000]);
});

test('shares of a reload add up, and it never goes below nothing', () => {
    // 프린스 오브 웨일즈 (-85%) with 고성능 사격 제어 레이더 (-15%) and 급속 장전 (-10%)
    const mods = sumWeaponModifiers([...[[-0.85, 1], [-0.15, 1], [-0.1]].map(([value, first]) =>
        ({ attr: 'weaponReloadRatio', wtype: BB_MAIN_GUN, value, first }))]);
    assert.deepEqual(reloads({ weaponType: BB_MAIN_GUN }, mods), [0, 900, 900, 900, 900]);
});

test('airstrikes: shorter first reloads, and strikes that are ready at the start', () => {
    const air = { plane: true, weaponType: 10 };
    assert.deepEqual(reloads(air, modsOf('10420')), [500, 1000, 1000, 1000, 1000]);      // 아카기, 카가
    assert.deepEqual(reloads(air, modsOf('106160')), [500, 500, 1500, 1500, 1500]);      // 루나: two faster, then slower
    assert.deepEqual(reloads(air, modsOf('13410')), [1900, 1900, 1900, 1900, 1900]);     // 퍼시어스
    const planes = { ...air, reloadMax: 1000, startsOnCooldown: true };
    const gun = { weaponType: BB_MAIN_GUN, reloadMax: 1000 };
    _applyWeaponModifiers([planes, gun], modsOf('13410'));
    assert.deepEqual([planes.readySalvos, gun.readySalvos], [2, undefined]);
});

test('barrages hear a ready airstrike, and the first one when it leaves', () => {
    const times = (skill) => {
        const air = { plane: true, reloadMax: 2000, startsOnCooldown: true };
        _applyWeaponModifiers([air], modsOf(skill));
        return weaponEvents([], 100, 90, air).map((e) => [Math.round(e.t * 10) / 10, e.names.includes('onAirAssistReady')]);
    };
    const [first, second] = times('6310').slice(0, 2).map(([t]) => t / 0.96);           // 호밍 비컨: every reload -4%
    assert.ok(Math.abs(second - 2 * first) < 0.3);
    assert.ok(Math.abs(times('10420')[0][0] - first / 2) < 0.1);
    // 유니콘: hers does not come from a reload, so nothing says "ready" (battleallinstrike.lua QuickCoolDown).
    assert.deepEqual(times('15670')[0], [0, false]);
    assert.ok(times('15670')[1][1]);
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
    for (const skill of ['152990']) {
        const rows = topLevel(PASSIVES[skill]).map((r) => ({ ...r, skill }));
        assert.ok(rows.some((r) => ['weaponReloadRatio', 'slotDamageRatio'].includes(r.attr)), `${skill} has nothing to leave out`);
        const mods = sumWeaponModifiers(rows);
        assert.deepEqual([mods.reloadByWeaponType, mods.damageBySlot], [{}, {}], skill);
    }
});

test('a 주포 reload that follows the salvos fired is no flat bonus', () => {
    const after = (skill, over = {}) => {
        const mods = sumWeaponModifiers(topLevel(PASSIVES[skill]).map((r) => ({ ...r, skill })));
        assert.equal(mods.reloadByWeaponType[BB_MAIN_GUN], undefined, skill);
        const gun = { weaponType: BB_MAIN_GUN, reloadMax: 1000, ...over };
        const secondary = { weaponType: 2, reloadMax: 1000 };
        _applyWeaponModifiers([gun, secondary], mods);
        assert.deepEqual([gun.reloadMax, secondary.reloadAfter], [1000, undefined], skill);
        return [1, 2, 3, 4, 5, 6].map(gun.reloadAfter);
    };
    assert.deepEqual(after('6780'), [0, 0, 0, 350, 350, 350]);          // 연장 406mm Mk4: from the 4th salvo on
    assert.deepEqual(after('6780', { readySalvos: 1 }), [0, 0, 350, 350, 350, 350], 'the loaded salvo is one of the four');
    assert.deepEqual(after('6450'), [0, 300, 0, 0, 300, 0]);            // 381mm Model1934: every third reload
    assert.deepEqual(after('17890'), [-100, -100, -100, -100, -100, -100]);   // 콘고(μ장비): her second stack adds nothing
});

test('every skill that changes one weapon has been read against its KR text', () => {
    // A new id here: does it last the whole battle (or say `first`), and does the data hold both its good and its bad half? If not it
    // belongs in HALF_READ_SKILLS, and one that follows the salvos fired in SALVO_RELOAD (fleet-sim.calc.js).
    const live = new Set([
        ...shipList.flatMap((s) => Object.keys(s.skill || {})),
        ...Object.values(read('equip/equip_data_full.json')).flatMap((e) => (e.levels || []).flatMap((l) => (l.skill_id || []).map(([id]) => id))),
        ...Object.values(read('sim/spweapon_data.json').weapons).flatMap((w) => [w.effect_id, ...(w.skill_upgrade || []).map(([, id]) => id)]),
    ].map(String));
    const found = Object.keys(PASSIVES).filter((id) => live.has(id)
        && topLevel(PASSIVES[id]).some((r) => ['weaponReloadRatio', 'slotDamageRatio', 'airstrikeReady'].includes(r.attr)));
    assert.deepEqual(found.sort((a, b) => a - b), [
        '4161', '6260', '6265', '6310', '6450', '6480', '6780', '10420', '10540', '11800', '12120', '12150', '12750', '12780', '13050',
        '13200', '13260', '13340', '13410', '13520', '13900', '14320', '14350', '14380', '15060', '15360', '15370', '15420',
        '15460', '15610', '15670', '15860', '16140', '16510', '17200', '17810', '17890', '18270', '18350', '19270', '19350', '19670',
        '60380', '60870', '105090', '106160', '106190', '107060', '108140', '110180', '110190', '110210', '111150', '118020', '118030',
        '150250', '150480', '151230', '151520', '152200', '152340', '152990', '153070', '800390', '800550', '801220', '902100', '902120',
        '1010540', '1011330', '1013050', '1017200']);
});

test('the permanent ones reach the weapons', () => {
    const expected = {
        152340: { reload: { [BB_MAIN_GUN]: -0.5 }, damage: { [MAIN_GUN_SLOT]: -0.45 } },
        18350: { reload: { [BB_MAIN_GUN]: -0.4 }, damage: {} },
        19350: { reload: { [BB_MAIN_GUN]: -0.4 }, damage: {} },
        15460: { reload: {}, damage: { [MAIN_GUN_SLOT]: 0.1 } },
        151230: { reload: {}, damage: { [MAIN_GUN_SLOT]: 0.08 } },
        110190: { reload: {}, damage: { [MAIN_GUN_SLOT]: 0.1 } },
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
