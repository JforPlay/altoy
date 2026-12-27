/** The counts in the weapon rows are the shells and planes that really leave, for every skill at its top level. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness } from './barrage-harness.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(`../../public/data/sim/${name}.json`, import.meta.url), 'utf8'));
const skills = read('skill_weapon_data'), barrages = read('barrage_template'), bullets = read('bullet_template');
const weapons = read('weapon_property');

await createHarness({ weapons, barrages, bullets, random: 0.5 }); // the stand-in page the modules need
const { createWeaponSim } = await import('../../public/js/simulators/sim.weapon.controller.js');
const { AircraftEntity } = await import('../../public/js/simulators/sim.engine.aircraft.js');
const { skillWeaponRows, castInterval, computeBarrageStats, computeBeamStats } = await import('../../public/js/simulators/sim.weapon.stats.js');

const ANTI_AIR = 4;
let shells = 0, beams = 0, planes = [];
AircraftEntity.prototype._startAnimation = function () { planes.push(this); };
AircraftEntity.prototype._createElement = function () {};
const sim = createWeaponSim({ container: document.body, entities: {}, visualLog: null });
const { simEngine, data } = sim;
Object.assign(simEngine, { allAircraftData: read('aircraft_template'), logToScreen() {} });
simEngine.setData(barrages, bullets);
Object.assign(simEngine, { getEntityGamePos: () => ({ x: -105, y: 58 }), getEntityGameCoords: () => ({ x: 15, y: 72 }) });
Object.assign(simEngine.bulletEngine, {
    scale: 5, schedule: (t, fn) => fn(), launchShell: () => shells++, spawnWeaponDriver: () => beams++,
});
Object.assign(data, { allWeaponData: weapons, allSkillData: skills, ensureSkillWeaponsLoaded: async () => {} });

const stores = {
    barrageData: barrages, bulletData: bullets,
    getWeapon: (id) => data.getWeaponById(id), getAircraft: (id) => simEngine.getAircraft(id),
};
const rowsOf = (id) => skillWeaponRows(data.getWeaponIdsFromSkill(id, '10'), stores);
const repeats = (row) => row.casts.length * (row.planes ?? 1);

test('rows add up to what leaves', async () => {
    const wrong = [];
    for (const id of Object.keys(skills)) {
        shells = 0; beams = 0; planes = [];
        await sim.fireSkill(id, '10');
        for (const plane of planes) while (!plane.shouldRemove) plane._update(1);
        let expected = 0, expectedBeams = 0;
        for (const row of rowsOf(id)) {
            const weapon = data.getWeaponById(row.weaponId);
            // Nothing to drop, or no planes on the stage to shoot at.
            if (!weapon || row.unarmed || (row.planes && weapon.type === ANTI_AIR)) continue;
            if (row.mounted && computeBeamStats(weapon, stores)) expectedBeams += repeats(row);
            else expected += repeats(row) * (computeBarrageStats(weapon, stores)?.totalBullets || 0);
        }
        if (shells !== expected || beams !== expectedBeams) wrong.push(`${id} ${skills[id].name}: left ${shells}/${beams}, rows say ${expected}/${expectedBeams}`);
    }
    assert.deepEqual(wrong, []);
});

test('a repeated cast and a flight of planes are counted', () => {
    const [arrows] = rowsOf('150092'); // 알자스
    assert.deepEqual([arrows.weaponId, arrows.casts.length, castInterval(arrows.casts)], ['164530', 8, 0.2]);
    assert.deepEqual(rowsOf('16781').map((row) => row.casts), [[0, 0]]); // 비스마르크 Zwei: two volleys at once
    assert.deepEqual(rowsOf('12150').map((row) => row.casts.length), [1, 1, 1, 1]); // 킹 조지 5세: three alternatives
    assert.deepEqual(rowsOf('150781').map((row) => [row.casts.length, row.planes]).at(-1), [1, 2]); // 프리츠 루메이
    assert.ok(rowsOf('12010')[0].unarmed); // 이13's 사이운
    assert.equal(castInterval([0, 1, 3]), null);
    assert.equal(castInterval([0]), null);
});
