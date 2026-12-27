/** Weapons a skill's buff puts on the ship (beams, space lasers, extra guns), fired from the committed data. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WeaponSimData } from '../../public/js/simulators/sim.weapon.data.js';
import { SimulationEngine } from '../../public/js/simulators/sim.engine.common.js';
import { createHarness, ENEMY } from './barrage-harness.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(`../../public/data/sim/${name}.json`, import.meta.url), 'utf8'));
const weapons = read('weapon_property'), barrages = read('barrage_template'), bullets = read('bullet_template');
const data = new WeaponSimData({});
data.allSkillData = read('skill_weapon_data');
const run = await createHarness({ weapons, barrages, bullets, random: 0.5 });
const SHIP = { hx: -36, hz: 58 };
const mounted = (skillId) => data.getWeaponIdsFromSkill(skillId, '10').filter((w) => w.mounted);
const fire = (skillId, i = 0) => run({ w: mounted(skillId)[i].weaponId, mounted: true, buffTime: mounted(skillId)[i].buffTime, ...SHIP });
const seconds = (beams) => beams.length / 30;
const near = (a, b, e = 0.1) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);

test('a mounted weapon keeps its own start and end', () => {
    const [beam] = mounted('115050');   // 이츠카 코토리
    assert.deepEqual([beam.weaponId, beam.delay, beam.buffTime], ['169310', 1, 2]);
    assert.ok(data.getWeaponIdsFromSkill('115050', '10').some((w) => !w.mounted));
});

test('every mounted weapon draws something', async () => {
    let count = 0;
    for (const id of Object.keys(data.allSkillData)) for (const [i, w] of mounted(id).entries()) {
        const { type } = SimulationEngine.prototype.resolveWeapon(w.weaponId, weapons);
        const { shells, beams } = await fire(id, i);
        count++;
        assert.equal(beams.length > 0, type === 24 || type === 28, `${id} ${w.weaponId}: beam`);
        assert.equal(shells.length > 0, type !== 24 && type !== 28, `${id} ${w.weaponId}: shells`);
        for (const b of beams) assert.ok(parseFloat(b.style.width) > 1 && parseFloat(b.style.height) > 1, `${id}: ${JSON.stringify(b)}`);
    }
    assert.ok(count >= 29, `${count} weapons`);
});

test('a beam that does not aim goes straight ahead, one that does points at the enemy', async () => {
    assert.equal((await fire('108300')).beams[0].angle, 0);   // 2대
    const { beams } = await fire('115050');
    near(beams[0].angle, Math.atan2(ENEMY.y - SHIP.hz, ENEMY.x - SHIP.hx) * 180 / Math.PI, 0.5);
    assert.match(beams[0].style.transform, /rotate\(-1\d/, 'up in the game is up on screen');
});

test('a beam ends with its own time or with its buff, whichever is first', async () => {
    near(seconds((await fire('108030')).beams), 3);   // 타카라다 릿카: beam 3 s, buff 3.5 s
    near(seconds((await fire('109040')).beams), 6);   // 라이잘린 스타우트: beam 8 s, buff 6 s
});

test('a beam whose effect opens with a warning shows it first, any other shines at once', async () => {
    const warns = async (id) => seconds((await fire(id)).beams.filter((b) => b.i === 0 && b.stage === 'alert'));
    near(await warns('150310'), 0.6);    // 엘드릿지
    near(await warns('109040'), 2);      // 라이잘린 스타우트
    near(await warns('1012480'), 2);     // 볼티모어: charges
    assert.equal(await warns('108300'), 0);   // 2대
    near(seconds((await fire('150310')).beams.filter((b) => b.i === 0)), 2.6);
});

test('a space laser opens on the enemy, warns, then hits', async () => {
    const { beams } = await fire('801650');   // 호넷·META: 1 s warning, 3 s laser, 5 wide
    near(seconds(beams.filter((b) => b.stage === 'alert')), 1);
    near(seconds(beams.filter((b) => b.stage === 'attack')), 3);
    near(beams[0].position.x, ENEMY.x, 0.01);
    near(beams[0].position.y, ENEMY.y, 0.01);
    assert.equal(beams[0].size, 5);
});

test('a beam weapon that the skill itself fires shoots its shells', async () => {
    const { shells, beams } = await run({ w: 168391, aim: true, ...SHIP });   // 유미아
    assert.ok(shells.length > 0);
    assert.equal(beams.length, 0);
});
