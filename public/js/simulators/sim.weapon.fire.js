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

/**
 * Launch one plane per barrage of the launcher; each fires its own weapons once in range.
 * Returns the planes so the caller can clear them.
 */
export function launchPlanes(simEngine, { aircraftData, launcher, spawnPos, getWeapon }) {
    const enemy = simEngine.getEntityGameCoords('enemy');
    const count = launcher?.barrage_ID?.length || 1;
    const weaponIds = aircraftData.weapon_ID || [];

    return Array.from({ length: count }, (_, i) => {
        const startY = spawnPos.y + (i - (count - 1) / 2) * 3;
        const plane = new AircraftEntity({
            engine: simEngine, aircraftData, weaponIds,
            startX: spawnPos.x - 20, startY, targetX: enemy?.x || 50, targetY: enemy?.y || startY,
            direction: 1, startDelay: i * 200,
            weaponRanges: weaponIds.map((id) => getWeapon(id)?.range || 30),
        });
        plane.onFireWeapon = (x, y, id) => {
            const weapon = getWeapon(id);
            if (weapon) firePlaneWeapon(simEngine, weapon, () => ({ x: plane.x, y: plane.y }));
        };
        return plane;
    });
}

/** A plane always has its target; aim_type only decides whether the pattern turns toward it. */
export function firePlaneWeapon(simEngine, weapon, from) {
    fireWeaponShells(simEngine, weapon, {
        from, altitude: AIRCRAFT_HEIGHT, aim: weapon.aim_type === 1, hasTarget: true,
    });
}
