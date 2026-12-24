/**
 * sim.weapon.controller.js
 * Reusable weapon-sim engine controller: owns the SimulationEngine, WeaponSimData,
 * and all barrage/aircraft firing logic. Consumed by sim.weapon.main.js (skill
 * dropdown page) and cross-fleet.main.js (catalog page). Page-specific UI stays
 * in the respective main.js. Part of the simulators module group.
 */
import { SimulationEngine } from './sim.engine.common.js';
import { WeaponSimData } from './sim.weapon.data.js';
import { targetChoiceAimsAtEnemy } from './sim.weapon.stats.js';
import { fireWeaponShells, launchPlanes } from './sim.weapon.fire.js';
import { SIM_DEFAULT_SPEED, SIM_GAME_COORDS, SIM_TARGET_FPS, registerDefaultBattleEntities } from './sim.ui.js';
import { isWeaponDriverType, buildWeaponDriverOpts } from './physics/weapons/weapon-registry.js';

export function createWeaponSim({ container, entities, visualLog }) {
    const simEngine = new SimulationEngine({
        container, gameCoords: SIM_GAME_COORDS, targetFps: SIM_TARGET_FPS,
        gSpeed: SIM_DEFAULT_SPEED, visualLog,
    });
    const data = new WeaponSimData(simEngine);
    registerDefaultBattleEntities(simEngine, entities);

    let activeAircraft = [];

    function clearActiveFire() {
        activeAircraft.forEach(a => a.destroy());
        activeAircraft = [];
        simEngine.clearBullets();
    }

    // ===== Firing Logic =====

    async function fireSkill(skillId, level) {
        const skill = data.getSkillById(skillId);
        if (!skill) { simEngine.logToScreen(`Skill ${skillId} not found`, 'error'); return; }

        await data.ensureSkillWeaponsLoaded(skillId, level);

        const weaponInfoList = data.getWeaponIdsFromSkill(skillId, level);
        const aircraftSubWeaponLoads = [];
        for (const info of weaponInfoList) {
            const aircraftData = simEngine.getAircraft(info.weaponId);
            if (aircraftData?.weapon_ID) {
                aircraftData.weapon_ID.forEach(subId => aircraftSubWeaponLoads.push(data.ensureWeaponLoaded(subId)));
            }
        }
        if (aircraftSubWeaponLoads.length > 0) await Promise.all(aircraftSubWeaponLoads);

        simEngine.logToScreen(`Firing: ${data.getSkillName(skillId)} (Lv.${level})`);
        weaponInfoList.forEach((weaponInfo) => fireWeapon(weaponInfo, skill.position));
    }

    function fireWeapon(weaponInfo, skillPosition = null) {
        const weapon = data.getWeaponById(weaponInfo.weaponId);
        if (!weapon || !Array.isArray(weapon.barrage_ID)) {
            simEngine.logToScreen(`Weapon ${weaponInfo.weaponId} has invalid data`, 'error');
            return;
        }

        const spawnLocation = skillPosition
            ? (skillPosition === '전열' ? 'vanguard' : 'mainfleet')
            : (weapon.spawn_bound === 'vanguard' || weapon.spawn_bound === 'cannon' ? 'vanguard' : 'mainfleet');
        const from = () => simEngine.getEntityGamePos(spawnLocation);

        // §D1/§D5 weapon-driver routing (Phase 4b — harness-only, DOM deferred).
        // A BEAM (type 24) or SPACE_LASER (type 28) weapon ADDITIONALLY spawns a
        // physics weapon-driver for its state/geometry. It runs ALONGSIDE the
        // normal barrage below (e.g. skill 112130 keeps firing its bomb payload
        // unchanged), so in-browser behaviour is identical until a renderer is
        // added in Phase 5. weapon.type undefined -> isWeaponDriverType false -> no-op.
        if (isWeaponDriverType(weapon.type)) {
            const hostPos = from();
            const enemyPos = simEngine.getEntityGameCoords('enemy');
            simEngine.bulletEngine.spawnWeaponDriver(buildWeaponDriverOpts(weapon, {
                hostPos, enemyPos,
                barrageTemplates: simEngine.allBarrageData,
                bulletTemplates: simEngine.allBulletData,
            }));
        }

        const aircraftData = simEngine.getAircraft(weaponInfo.weaponId);
        if (aircraftData?.weapon_ID) {
            launchPlanes(simEngine, {
                aircraftData, launcher: weapon, from, getWeapon: (id) => data.getWeaponById(id),
                onLaunch: (plane) => activeAircraft.push(plane), emitter: weaponInfo.emitter, delay: weaponInfo.delay,
            });
            return;
        }

        // SingleFire (battleweaponunit.lua) aims iff the skill picked an enemy and never waits
        // for precast_param, which belongs to a ship's ordinary attacks.
        fireWeaponShells(simEngine, weapon, {
            from,
            aim: targetChoiceAimsAtEnemy(weaponInfo.targetChoise),
            emitter: weaponInfo.emitter,
            delay: weaponInfo.delay,
        });
    }

    return {
        simEngine, data,
        loadData: () => data.loadData(),
        fireSkill,                 // async (skillId, level)
        clearActiveFire,
        updateLayoutAndScale: (el) => simEngine.updateLayoutAndScale(el),
    };
}
