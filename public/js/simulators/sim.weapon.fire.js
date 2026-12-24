/**
 * sim.weapon.fire.js
 * Fires weapons and launches planes. Shared by the weapon sim, the cross-fleet page and the
 * aircraft sim. Timing and geometry live in physics/launch.js; shots wait on the physics
 * clock, so the speed buttons and the pause apply to them too.
 */
import { AircraftEntity } from './sim.engine.aircraft.js';
import { emitterShots } from '../engine/damage/salvo-timing.js';
import { BULLET_HEIGHT, AIRCRAFT_HEIGHT } from './physics/constants.js';

/**
 * Fire every barrage of one weapon.
 *
 * @param {object} opts
 * @param {() => {x,y}} opts.from  the shooter's position, read again for each shell
 * @param {boolean} opts.aim       turn the pattern toward the enemy; otherwise straight ahead.
 *   A skill shot aims when the skill picked an enemy; a plane's weapon when aim_type is 1.
 *   weapon.angle / axis_angle are the weapon's search arc, never a firing angle.
 * @param {boolean} [opts.hasTarget=opts.aim]  bombs come down on the enemy, not at weapon range
 * @param {number} [opts.altitude] height of the shooter
 * @param {string} [opts.emitter]  Lua emitter class named by the skill
 * @param {number} [opts.delay]    seconds before the weapon goes off
 */
export function fireWeaponShells(simEngine, weapon, {
    from, aim, hasTarget = aim, altitude = BULLET_HEIGHT, emitter, delay = 0,
}) {
    const engine = simEngine.bulletEngine;
    (weapon.barrage_ID || []).forEach((barrageId, i) => {
        const barrage = simEngine.allBarrageData[barrageId];
        const bulletInfo = simEngine.allBulletData[weapon.bullet_ID?.[i]];
        if (!barrage || !bulletInfo) return;
        const shots = emitterShots(barrage, {
            shotgun: emitter === 'BattleShotgunEmitter', angleRange: weapon.angle || 0,
        });
        for (const shot of shots) {
            engine.schedule(delay + shot.t, () => {
                const enemy = simEngine.getEntityGameCoords('enemy');
                const host = from();
                engine.launchShell({
                    bulletInfo,
                    from: host,
                    altitude,
                    offset: { x: shot.x, y: shot.y },
                    offsetPriority: barrage.offset_prioritise,
                    target: aim ? enemy : null,
                    explodeAt: hasTarget ? enemy : null,
                    homing: enemy,
                    baseAngle: 0,
                    barrageAngle: shot.angle,
                    source: { host, range: weapon.range || 0 },
                });
            });
        }
    });
}

/** Seconds a plane takes to straighten out before it may fire (battlehiveunit.lua SingleFire). */
const LAUNCH_TIME = 1;
/**
 * battleaircraftunit.lua SetTargetZ on the usual stage (rows 20 to 88): the middle 60%, 33.6 to 74.4.
 * Capped so a plane at flying height (15 up) stays below the top of our stage (85).
 */
const PLANE_ROWS = { min: 33.6, max: 66 };
/**
 * A plane's AA guns (weapon_property.type ANTI_AIR). battleantiairunit.lua FilterTarget only ever
 * picks enemy aircraft, and our stage has none. ANTI_SEA (17) guns do strafe ships and still fire.
 */
const ANTI_AIR = 4;

/**
 * Launch the planes of one launcher; its barrage pattern says how many and when. They all leave
 * from the ship itself (the game drops the pattern's offsets) and spread out by wandering.
 * battlehiveunit.lua SingleFire: the shotgun emitter unless the skill names another.
 * `onLaunch` gets each plane as it leaves, so the caller can clear it.
 * @returns {boolean} whether the planes carry anything to fire at a ship
 */
export function launchPlanes(simEngine, { aircraftData, launcher, from, getWeapon, onLaunch, emitter, delay = 0 }) {
    const weapons = (aircraftData.weapon_ID || [])
        .map((id) => ({ id, weapon: getWeapon(id) }))
        .filter(({ weapon }) => weapon && weapon.type !== ANTI_AIR);
    for (const barrageId of launcher?.barrage_ID || []) {
        const barrage = simEngine.allBarrageData[barrageId];
        if (!barrage) continue;
        const shots = emitterShots(barrage, {
            shotgun: emitter !== 'BattleBulletEmitter', angleRange: launcher.angle || 0,
        });
        for (const shot of shots) {
            simEngine.bulletEngine.schedule(delay + shot.t, () => {
                const { x: startX, y: startY } = from();
                const enemy = simEngine.getEntityGameCoords('enemy');
                const plane = new AircraftEntity({
                    engine: simEngine, aircraftData, weapons, startX, startY, rows: PLANE_ROWS,
                    targetX: enemy.x, targetY: enemy.y, launchAngle: shot.angle, launchTime: LAUNCH_TIME,
                });
                plane.onFireWeapon = (id) => firePlaneWeapon(simEngine, getWeapon(id), () => ({ x: plane.x, y: plane.y }));
                onLaunch(plane);
            });
        }
    }
    return weapons.length > 0;
}

/** A plane always has its target; aim_type only decides whether the pattern turns toward it. */
export function firePlaneWeapon(simEngine, weapon, from) {
    fireWeaponShells(simEngine, weapon, {
        from, altitude: AIRCRAFT_HEIGHT, aim: weapon.aim_type === 1, hasTarget: true,
    });
}
