import { SimulationEngine } from './sim.engine.common.js';
import { WeaponSimData } from './sim.weapon.data.js';
import { skillWeaponRows, targetChoiceAimsAtEnemy } from './sim.weapon.stats.js';
import { fireWeaponShells, launchPlanes } from './sim.weapon.fire.js';
import { SIM_DEFAULT_SPEED, SIM_GAME_COORDS, SIM_TARGET_FPS, markChoice, registerDefaultBattleEntities, renderWeaponRows } from './sim.ui.js';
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

        // A mounted weapon attacks like the ship's own guns (DoAttack): it aims by aim_type, and only this way
        // does a beam (24) or space laser (28) come out. A skill that fires one itself (유미아 112130, SingleFire)
        // gets its shells, below.
        if (weaponInfo.mounted) {
            const { delay, buffTime } = weaponInfo;
            if (isWeaponDriverType(weapon.type)) {
                simEngine.bulletEngine.schedule(delay, () => simEngine.bulletEngine.spawnWeaponDriver(buildWeaponDriverOpts(weapon, {
                    hostPos: from(),
                    enemyPos: simEngine.getEntityGameCoords('enemy'),
                    maxTime: buffTime,
                    barrageTemplates: simEngine.allBarrageData,
                    bulletTemplates: simEngine.allBulletData,
                })));
            } else {
                fireWeaponShells(simEngine, weapon, { from, aim: weapon.aim_type === 1, hasTarget: true, delay });
            }
            return;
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

/**
 * The skill level, ▶ and the weapon rows of the skills on show (스킬 탄막 one, 지원 탄막 all that a support sets off).
 * The level stays when others are shown.
 */
export function setupSkillWeapons(sim, fireButton) {
    const { simEngine, data } = sim;
    const [levels, title, box] = ['skill-level', 'weapon-title', 'weapon-cards-container'].map((id) => document.getElementById(id));
    let skillIds = [];
    let level = '1';
    let token = 0;

    markChoice(levels, level);
    levels.addEventListener('click', (event) => {
        const button = event.target.closest('[data-value]');
        if (!button) return;
        level = button.dataset.value;
        markChoice(levels, level);
        render();
    });
    fireButton.addEventListener('click', () => {
        sim.clearActiveFire();
        // The panel already says so when the weapons did not load.
        skillIds.forEach((id) => sim.fireSkill(id, level).catch(() => {}));
    });

    async function render() {
        const current = ++token;
        box.setAttribute('aria-busy', 'true');
        let failed = false;
        try {
            await Promise.all(skillIds.map((id) => data.ensureSkillWeaponsLoaded(id, level)));
        } catch (error) {
            console.error('Weapon data load failed', error);
            failed = true;
        }
        if (current !== token) return;
        box.removeAttribute('aria-busy');

        const stores = {
            failed,
            bulletData: simEngine.allBulletData,
            barrageData: simEngine.allBarrageData,
            getWeapon: (id) => data.getWeaponById(id),
            getAircraft: (id) => simEngine.getAircraft(id),
        };
        const rows = failed ? [] : skillIds.flatMap((id) => skillWeaponRows(data.getWeaponIdsFromSkill(id, level), stores));
        renderWeaponRows(box, title, rows, stores);
    }

    return {
        show(ids) {
            skillIds = ids;
            render();
        },
    };
}
