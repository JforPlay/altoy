/** The 함순이 list of the skill barrage page, on the committed data. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shipsFromSkills, findShips, findSupports, requirementText } from '../../public/js/simulators/sim.weapon.list.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../../public/data/sim/${name}.json`, import.meta.url), 'utf8'));
const skills = read('skill_weapon_data'), templates = read('skill_data_template');
const ships = shipsFromSkills(skills, (id) => templates[id]?.name || skills[id].name);
const names = (found) => found.map(({ ship }) => ship.name);

test('every skill is under its 함순이, once', () => {
    assert.equal(ships.flatMap((ship) => ship.skills).length, Object.keys(skills).length);
    assert.equal(new Set(ships.map((ship) => ship.name)).size, ships.length);
    assert.equal(ships.find((ship) => ship.name === '벨파스트').skills.length, 5);
});

test('two skills of one 함순이 never read the same', () => {
    for (const ship of ships) {
        const labels = ship.skills.map((skill) => skill.name);
        assert.equal(new Set(labels).size, labels.length, `${ship.name}: ${labels}`);
    }
});

test('search finds a 함순이 by name, and by a skill, which it then opens', () => {
    const byName = findShips(ships, { query: '벨파 스트' });
    assert.ok(names(byName).includes('벨파스트'));
    assert.equal(byName[0].skill, null);
    const [bySkill] = findShips(ships, { query: '사운드라스' });
    assert.deepEqual([bySkill.ship.name, bySkill.skill.id], ['2대', '108280']);
    assert.deepEqual(findShips(ships, { query: '없는이름' }), []);
});

test('search finds a whole class', () => {
    const found = findShips(ships, { query: '비스마르크급' });
    assert.deepEqual(names(found).filter((name) => ['비스마르크', '티르피츠'].includes(name)), ['비스마르크', '티르피츠']);
    assert.ok(found.every(({ skill }) => skill === null));
});

test('the row filter keeps only that row', () => {
    const subs = findShips(ships, { position: '잠수' });
    assert.ok(subs.length > 0 && subs.length < ships.length);
    assert.ok(subs.every(({ ship }) => ship.position === '잠수'));
});

test('every requirement in the data has Korean text', () => {
    for (const { requirement } of Object.values(skills)) assert.doesNotMatch(requirementText(requirement), /[A-Za-z]/, requirement);
    assert.equal(requirementText('Default'), '');
    assert.equal(requirementText('Limit Break 3'), '한계돌파 3');
});

test('a support skill is found by 함순이, skill or faction, within its type', () => {
    const rows = read('cross_fleet_skills');
    const find = (query, type) => findSupports(rows, { query, type }).map((row) => row.skill_name.trim());
    assert.equal(findSupports(rows).length, rows.length);
    assert.equal(find('알자스').length, 2);
    assert.deepEqual(find('알자스', 'buff'), ['감정 모듈 오작동 "임계 폭발"']);
    assert.deepEqual(find('동결요새'), ['동결 요새']);
    assert.ok(findSupports(rows, { query: '메탈 블러드' }).every((row) => row.faction === '메탈 블러드'));
});
