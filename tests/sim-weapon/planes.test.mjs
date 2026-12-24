import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => JSON.parse(readFileSync(new URL(`../../public/data/${path}`, import.meta.url), 'utf8'));
const node = () => ({ style: {}, offsetWidth: 1000, classList: { add() {}, contains: () => true }, appendChild() {} });
Object.assign(globalThis, { document: { createElement: node }, requestAnimationFrame: () => 1 });

const { SimulationEngine } = await import('../../public/js/simulators/sim.engine.common.js');
const { launchPlanes } = await import('../../public/js/simulators/sim.weapon.fire.js');
const { weaponSees } = await import('../../public/js/simulators/sim.engine.aircraft.js');

const weapons = read('sim/weapon_property.json');
const SHIP = { x: -105, y: 58 };

/** Launch one weapon's planes, fly them across, and list where each left, flew and fired. */
function launch(weaponId, { enemy = { x: 15, y: 72 }, emitter } = {}) {
    const planes = [];
    let at = 0;
    const engine = {
        resolveWeapon: SimulationEngine.prototype.resolveWeapon,
        getAircraft: SimulationEngine.prototype.getAircraft,
        allAircraftData: launch.aircraft ??= read('sim/aircraft_template.json'),
        allBarrageData: launch.barrages ??= read('sim/barrage_template.json'),
        allBulletData: {},
        container: node(),
        getEntityGameCoords: () => enemy,
        bulletEngine: { gameToScreen: (x, y) => ({ x: (x + 120) * 5, y }), schedule: (t, fn) => { at = t; fn(); } },
    };
    const aircraftData = engine.getAircraft(weaponId);
    const armed = launchPlanes(engine, {
        aircraftData, launcher: engine.resolveWeapon(weaponId, weapons), emitter,
        from: () => SHIP, getWeapon: (id) => engine.resolveWeapon(id, weapons),
        onLaunch: (plane) => {
            const log = { t: at, speed: plane.speed, start: [plane.x, plane.y], fired: [], path: [] };
            plane.onFireWeapon = (id) => log.fired.push({ id, age: plane.age });
            while (!plane.shouldRemove) { plane._update(1); log.path.push([plane.x, plane.y, plane.altitude]); }
            planes.push(log);
        },
    });
    return { aircraftData, planes, armed };
}

test('the launcher pattern decides how many planes leave, all from the ship', () => {
    const skill = Object.values(read('sim/skill_weapon_data.json'));
    const counts = {};
    for (const s of skill) for (const level of Object.values(s)) for (const e of level?.effect_list || []) {
        const id = e?.arg_list?.weapon_id;
        if (weapons[id]?.barrage_ID?.length === 1 && [12008, 12009, 12010].includes(weapons[id].barrage_ID[0])) {
            counts[weapons[id].barrage_ID[0]] ??= id;
        }
    }
    for (const [barrage, planes] of [[12008, 1], [12009, 2], [12010, 3]]) {
        const flight = launch(counts[barrage]).planes;
        assert.equal(flight.length, planes, `barrage ${barrage}`);
        assert.ok(flight.every((p) => p.start[0] === SHIP.x && p.start[1] === SHIP.y));
    }
});

test('an upgraded plane keeps its base picture, speed and payload', () => {
    const aircraft = read('sim/aircraft_template.json');
    const { aircraftData } = launch(4201);
    assert.equal(aircraft[4201].speed, undefined);
    assert.equal(aircraftData.speed, aircraft[4200].speed);
    assert.equal(aircraftData.model_ID, aircraft[4200].model_ID);
    assert.deepEqual(aircraftData.weapon_ID, aircraft[4201].weapon_ID);
});

test('planes climb to 15, wander inside the rows at half speed, and fire only after the launch second', () => {
    const { planes: [plane] } = launch(4201);
    assert.equal(plane.path.at(-1)[2], 15);
    const rows = plane.path.map((p) => p[1]);
    assert.ok(Math.min(...rows) >= 33 && Math.max(...rows) <= 75 && new Set(rows).size > 5);
    for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i] - rows[i - 1]) <= plane.speed * 0.5 + 1e-9);
    assert.ok(plane.fired.every((f) => f.age >= 1));
});

test('weaponSees: a sector looks along its axis, a square between two distances; no torpedo plane leaves empty', () => {
    const torpedo = { search_type: 1, range: 75, angle: 25, axis_angle: 0 };
    assert.ok(weaponSees(torpedo, 70, 10));
    assert.ok(!weaponSees(torpedo, 70, 20) && !weaponSees(torpedo, 80, 0) && !weaponSees(torpedo, -5, 0));
    assert.ok(weaponSees(torpedo, 37, 30)); // last chance at half range
    const bomb = { search_type: 2, range: 1, angle: 25, axis_angle: -10 };
    assert.ok(weaponSees(bomb, 24, 30));
    assert.ok(!weaponSees(bomb, 26, 0) && !weaponSees(bomb, 9, 0) && !weaponSees(bomb, -5, 0));
});

test('AA guns stay silent on a stage with no enemy planes; every other weapon still fires', () => {
    const { resolveWeapon, getAircraft } = SimulationEngine.prototype;
    const sim = { resolveWeapon, getAircraft, allAircraftData: read('sim/aircraft_template.json') };
    const typeOf = (id) => sim.resolveWeapon(id, weapons)?.type;
    // One plane per payload that player equipment carries: guns only, guns + ordnance.
    const seen = { only: 0, mixed: 0 };
    for (const equip of Object.values(read('equip/equip_data_full.json'))) {
        for (const id of equip.levels?.at(-1)?.weapon_id || []) {
            const plane = sim.getAircraft(id);
            const types = (plane?.weapon_ID || []).map(typeOf).filter(Boolean);
            if (!types.includes(4)) continue;
            const kind = types.every((type) => type === 4) ? 'only' : 'mixed';
            if (seen[kind]++ >= 5) continue;
            const { planes, armed } = launch(id);
            assert.ok(planes.length, `${equip.name} still flies`);
            for (const { fired } of planes) {
                assert.ok(fired.every((f) => typeOf(f.id) !== 4), equip.name);
                assert.equal(fired.length > 0, kind === 'mixed', equip.name);
            }
            assert.equal(armed, kind === 'mixed', equip.name);
        }
    }
    assert.ok(seen.only && seen.mixed);
});
