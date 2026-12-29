import { AircraftEntity } from './sim.engine.aircraft.js';
import { emitterShots } from '../engine/damage/salvo-timing.js';
import { BULLET_HEIGHT, AIRCRAFT_HEIGHT } from './physics/constants.js';

/**
 * `from` is read again for each shell. aim: turn the pattern toward the enemy, otherwise straight ahead;
 * weapon.angle / axis_angle are the search arc, never a firing angle. hasTarget: bombs come down on the
 * enemy, not at weapon range. `delay` is in seconds.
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
const ANTI_AIR = 4;

/**
 * battlehiveunit.lua SingleFire: the shotgun emitter unless the skill names another. Returns whether the
 * planes carry anything to fire at a ship.
 */
export function launchPlanes(simEngine, { aircraftData, launcher, from, getWeapon, onLaunch, emitter, delay = 0, fallbackIcon }) {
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
                    targetX: enemy.x, targetY: enemy.y, launchAngle: shot.angle, launchTime: LAUNCH_TIME, fallbackIcon,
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
