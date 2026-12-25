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
    let fireToken = 0; // bumped by every clear, so a salvo still loading its chunks is dropped

    function clearActiveFire() {
        fireToken++;
        activeAircraft.forEach(a => a.destroy());
        activeAircraft = [];
        simEngine.clearBullets();
    }

    async function fireSkill(skillId, level) {
        const skill = data.getSkillById(skillId);
        if (!skill) { simEngine.logToScreen(`Skill ${skillId} not found`, 'error'); return; }

        const token = fireToken;
        await data.ensureSkillWeaponsLoaded(skillId, level);

        const weaponInfoList = data.getWeaponIdsFromSkill(skillId, level);
        if (token !== fireToken) return;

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

        // A BEAM (24) or SPACE_LASER (28) driver runs alongside the normal barrage below: skill 112130 keeps
        // firing its bomb payload.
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

        // SingleFire (battleweaponunit.lua) never waits for precast_param, which belongs to a ship's ordinary
        // attacks.
        fireWeaponShells(simEngine, weapon, {
            from,
            aim: targetChoiceAimsAtEnemy(weaponInfo.targetChoise),
            emitter: weaponInfo.emitter,
            delay: weaponInfo.delay,
        });
    }

    return {
        simEngine, data,
        fireSkill,
        clearActiveFire,
    };
}
