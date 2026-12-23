import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => JSON.parse(readFileSync(new URL(`../../public/data/${path}`, import.meta.url), 'utf8'));
const node = () => ({ style: {}, classList: { add() {} }, appendChild() {}, querySelector: () => null });
Object.assign(globalThis, { document: { createElement: node, head: node() }, requestAnimationFrame: () => 1 });

const { shellSpriteName, isAircraftSkin } = await import('../../public/js/skin/equip-skin.data.js');
const { EquipSkinPreview } = await import('../../public/js/skin/equip-skin.preview.js');
const { SimulationEngine } = await import('../../public/js/simulators/sim.engine.common.js');

const skins = Object.values(read('equip/equip_skin_template.json')).filter((s) => s?.id);
const data = {
    weaponData: read('sim/weapon_property.json'),
    barrageData: read('sim/barrage_template.json'),
    bulletData: read('sim/bullet_template.json'),
};

/** What one weapon puts on the stage: shells (with their launch time) and planes. */
function fire(weaponId, delay) {
    const preview = new EquipSkinPreview(node(), data);
    const shells = [];
    let at = 0;
    preview.engine = {
        allBarrageData: data.barrageData, allBulletData: data.bulletData,
        resolveWeapon: SimulationEngine.prototype.resolveWeapon,
        container: node(),
        getEntityGameCoords: () => ({ x: 15, y: 58 }),
        bulletEngine: {
            gameToScreen: (x, y) => ({ x, y }),
            schedule: (t, fn) => { at = t; fn(); },
            launchShell: (s) => shells.push({ t: at, type: s.bulletInfo.type, angle: s.barrageAngle, aimed: !!s.target }),
        },
    };
    preview._fireWeapon(weaponId, delay, null);
    return { shells, planes: preview.activeAircraft.length };
}

test('every weapon a skin previews fires its full pattern, straight ahead', () => {
    const seen = {};
    for (const id of new Set(skins.flatMap((s) => s.weapon_ids))) {
        const { shells, planes } = fire(id, 1.5);
        assert.ok(shells.every((s) => !s.aimed && s.t >= 1.5));
        seen[id] = `${shells.length} type ${[...new Set(shells.map((s) => s.type))]}, ${planes} planes`;
    }
    assert.deepEqual(seen, {
        101: '3 type 1, 0 planes', 107: '4 type 3, 0 planes', 24000: '4 type 2, 0 planes',
        54010: '4 type 2, 0 planes', 54014: '10 type 2, 0 planes', 61504: '4 type 3, 0 planes',
        61501: '0 type , 4 planes', 61503: '0 type , 4 planes', 61505: '0 type , 4 planes',
    });
    assert.deepEqual(fire(107, 0).shells.map((s) => s.angle), [-24, -8, 8, 24]);
});

test('a plane skin drops its own bombs or torpedoes, not copies of the plane', () => {
    for (const skin of skins.filter(isAircraftSkin)) {
        assert.ok(shellSpriteName(skin), `${skin.id} has no drop picture`);
        assert.notEqual(shellSpriteName(skin), skin.bullet_name);
    }
    assert.equal(shellSpriteName({ equip_type: [5, 13], bullet_name: 'Torpedo_haibao' }), 'Torpedo_haibao');
});
