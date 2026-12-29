/** The per-page weapon files must resolve exactly what the full data/sim tables do. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildFiles } from '../../scripts/split_simulator_data.mjs';
import { SimulationEngine } from '../../public/js/simulators/sim.engine.common.js';
import { WeaponSimData } from '../../public/js/simulators/sim.weapon.data.js';
import * as equipData from '../../public/js/equip/equip.data.js';

const read = (path) => JSON.parse(readFileSync(new URL(`../../public/data/${path}`, import.meta.url), 'utf8'));
const files = buildFiles();
const full = {
    weapons: read('sim/weapon_property.json'), barrages: read('sim/barrage_template.json'),
    bullets: read('sim/bullet_template.json'), aircraft: read('sim/aircraft_template.json'),
    skills: read('sim/skill_data_template.json'),
};
const equips = Object.values(read('equip/equip_data_full.json'));
const { resolveWeapon, getAircraft } = SimulationEngine.prototype;
const engine = { resolveWeapon, getAircraft, allAircraftData: full.aircraft };
const list = (v) => (v == null ? [] : [].concat(v));

function assertSame(slim, id) {
    const weapon = resolveWeapon.call(engine, id, full.weapons);
    if (!weapon) return 0;
    assert.deepEqual(resolveWeapon.call(engine, id, slim.weapons), weapon, `weapon ${id}`);
    for (const b of list(weapon.barrage_ID)) assert.deepEqual(slim.barrages[b], full.barrages[b], `barrage ${b}`);
    for (const b of list(weapon.bullet_ID)) {
        assert.deepEqual(slim.bullets[b], full.bullets[b], `bullet ${b}`);
        for (const part of Object.values(full.bullets[b]?.extra_param?.shrapnel || {})) {
            if (part?.bullet_ID) assert.deepEqual(slim.bullets[part.bullet_ID], full.bullets[part.bullet_ID]);
            if (part?.barrage_ID) assert.deepEqual(slim.barrages[part.barrage_ID], full.barrages[part.barrage_ID]);
        }
    }
    return 1;
}

test('every weapon a skill or aircraft fires is in the chunk the index names', () => {
    const { weaponToChunk } = files['chunk_index.json'];
    const chunkOf = (id) => files[`chunk_${String(weaponToChunk[id]).padStart(3, '0')}.json`];
    const data = new WeaponSimData(engine);
    data.allSkillData = read('sim/skill_weapon_data.json');
    const ids = new Set();
    for (const [skillId, skill] of Object.entries(data.allSkillData)) {
        for (const level of ['1', ...Object.keys(skill).filter((k) => /^\d+$/.test(k))]) {
            for (const { weaponId } of data.getWeaponIdsFromSkill(skillId, level)) ids.add(String(weaponId));
        }
    }
    for (const e of equips) if (equipData.AIRCRAFT_TYPES.has(e.type)) for (const l of e.levels) for (const id of l.weapon_id || []) ids.add(String(id));
    for (const id of [...ids]) for (const sub of engine.getAircraft(id)?.weapon_ID || []) ids.add(String(sub));
    let checked = 0;
    for (const id of ids) checked += full.weapons[id] ? assertSame(chunkOf(id) || assert.fail(`no chunk for ${id}`), id) : 0;
    assert.ok(checked > 5000, `${checked} weapons checked`);
});

test('the aircraft simulator finds what every plane launches at every level', () => {
    const planes = equips.filter((e) => equipData.AIRCRAFT_TYPES.has(e.type));
    assert.ok(planes.length > 100);
    assert.deepEqual(files['planes.json'], Object.fromEntries(planes.map((e) => [e.id, e.levels.map((l) => l.weapon_id || [])])));
});

test('the equipment pages compute the same figures from the slim file', () => {
    const figures = (weaponData) => {
        equipData.setup({ weaponData });
        return equips.flatMap((e) => e.levels.map((l) => {
            const weapons = equipData.getMergedWeaponProperties(e, l);
            const skills = [...(l.skill_id || []), ...(l.hidden_skill_id || [])].map(([id]) => equipData.getSkillData(id));
            return [weapons, weapons.map(equipData.getFiringPattern), weapons.flatMap((w) => list(w.bullet_ID)).map(equipData.getBulletTemplate),
                equipData.getPrimaryWeaponProperty(e, l), equipData.getTheoreticalSurfaceDps(e, l), skills];
        }));
    };
    const slim = figures(files['equips.json']);
    equipData.clearResolvedWeapons();
    assert.deepEqual(slim, figures(full));
    equipData.setup({ weaponData: files['equips.json'] });
    for (const w of Object.values(read('sim/spweapon_data.json'))) {
        for (const id of (w.skill_upgrade || []).flat()) assert.deepEqual(equipData.getSkillData(id), full.skills[id] || null);
    }
});

test('the equipment-skin preview has every weapon it fires', () => {
    for (const s of Object.values(read('equip/equip_skin_template.json'))) for (const id of s?.weapon_ids || []) assertSame(files['equip_skins.json'], id);
});

test('the fleet simulator has every weapon an equip, an empty slot or a skill can fire', () => {
    const slim = files['fleet_sim.json'];
    const ids = new Set(equips.flatMap((e) => e.levels.flatMap((l) => l.weapon_id || [])));
    for (const ship of read('ship_info_data.json')) for (const id of ship.default_equip_list || []) ids.add(id);
    (function walk(node) {
        if (!node || typeof node !== 'object') return;
        if (node.weapon_id != null) list(node.weapon_id).forEach((id) => ids.add(id));
        Object.values(node).forEach(walk);
    })(read('sim/fleet_sim_graph.json'));
    let checked = 0;
    for (const id of ids) {
        checked += assertSame(slim, id);
        const plane = engine.getAircraft(id);
        assert.deepEqual(resolveWeapon.call(engine, id, slim.aircraft), plane, `aircraft ${id}`);
        for (const sub of plane?.weapon_ID || []) assertSame(slim, sub);
    }
    assert.ok(checked > 8000, `${checked} weapons checked`);
});

test('the equip file names every skill a 특수장비 upgrades', () => {
    const { skills } = files['equips.json'];
    const ids = Object.values(read('sim/spweapon_data.json').weapons)
        .flatMap((w) => (w.skill_upgrade || []).flat()).filter((id) => full.skills[id]);
    assert.ok(ids.length > 400);
    for (const id of ids) assert.deepEqual(skills[id], full.skills[id], `skill ${id}`);
});

test('the 지원 탄막 file holds every skill its page fires, exactly as the full tables do', async () => {
    const whole = new WeaponSimData(engine);
    whole.allSkillData = read('sim/skill_weapon_data.json');
    whole.skillTemplateData = full.skills;
    const slim = new WeaponSimData(engine);
    slim.loadIndex = async () => {};
    globalThis.window ??= { location: { pathname: '/' } };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        assert.match(String(url), /weapon_chunks\/cross_fleet\.json/);
        return new Response(JSON.stringify(files['cross_fleet.json']));
    };
    try { await slim.loadSupportData(); } finally { globalThis.fetch = realFetch; }

    const ids = read('sim/cross_fleet_skills.json').flatMap((row) => row.fs_skill_id.map(String));
    assert.ok(ids.length > 20);
    for (const id of ids) {
        assert.deepEqual(slim.getSkillById(id), whole.getSkillById(id), `skill ${id}`);
        for (const level of ['1', '10']) {
            assert.deepEqual(slim.getWeaponIdsFromSkill(id, level), whole.getWeaponIdsFromSkill(id, level));
        }
    }
    assert.ok(JSON.stringify(files['cross_fleet.json']).length < 100_000);
});
