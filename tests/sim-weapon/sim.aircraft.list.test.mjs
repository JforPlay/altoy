import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findPlanes, planesFromEquips, topGrade } from '../../public/js/simulators/sim.aircraft.list.js';

const equips = Object.values(JSON.parse(readFileSync(new URL('../../public/data/equip/equip_data_lite.json', import.meta.url))))
    .filter((e) => [7, 8, 9, 12, 15].includes(e.type));
const planes = planesFromEquips(equips);

test('every aircraft equipment is a grade of exactly one plane', () => {
    assert.equal(planes.flatMap((plane) => plane.grades).length, equips.length);
    const wildcat = planes.find((plane) => plane.name === 'F4F 와일드캣');
    assert.deepEqual(wildcat.grades.map((g) => g.label), ['N T1', 'R T2', 'SR T3']);
    assert.equal(topGrade(wildcat).id, '17140');
});

test('the page has a filter button for every type of plane', () => {
    const page = readFileSync(new URL('../../src/pages/simulators/sim-aircraft.astro', import.meta.url), 'utf8');
    for (const type of new Set(planes.map((plane) => plane.type))) assert.ok(page.includes(`['${type}'`), type);
});

test('search finds a name, a type or a nation, inside the picked type', () => {
    assert.ok(findPlanes(planes, { query: '와일드 캣' }).length);
    assert.ok(findPlanes(planes, { query: '사쿠라', type: '뇌격기' }).every((p) => p.type === '뇌격기' && p.nation.includes('사쿠라')));
    assert.equal(findPlanes(planes, { query: '없는 이름' }).length, 0);
});
