import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bulletLook } from '../../public/js/simulators/sim.engine.bullet.js';

const bullets = JSON.parse(readFileSync(new URL('../../public/data/sim/bullet_template.json', import.meta.url)));
const look = (id) => bulletLook(bullets[id]);

test('알자스: the eight diving arrows look like her four snaking ones', () => {
    assert.deepEqual(look('160906'), look('160907'));
});

test('a bomb whose model is a column of light is drawn as one, and has a timer to fade by', () => {
    assert.ok(look('160905').light);
    for (const b of Object.values(bullets)) {
        if (b.cld_box && bulletLook(b).light) assert.ok(b.extra_param.timeToExplode > 0, `${b.id} ${b.modle_ID}`);
    }
});

test('other bombs keep their own look', () => {
    const plain = Object.values(bullets).find((b) => b.type === 2 && b.modle_ID === 'kuasheAP');
    assert.deepEqual(bulletLook(plain).classes, ['bomb-bullet']);
    assert.deepEqual(look('19544').classes, ['bomb-bullet']);   // 신죠 아카네: dives, but has no model
});
