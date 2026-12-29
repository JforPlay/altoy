import { fetchJSONWithCache } from '../utils.js';
import { WeaponChunkData } from './sim.weapon.chunks.js';

/** A period this long is how often the skill comes round, not a pause inside one volley. */
const CADENCE_SECONDS = 10;

const isTimedCast = (effect) => effect.quota != null && (effect.time || 0) < CADENCE_SECONDS;

/**
 * The pipeline copies `time` (cast period, seconds) and `quota` (most casts) from the buff that casts the
 * skill. 비토리오 쿠니베르티 0.5 × 6 is six casts half a second apart; 20 with no quota is "every 20 s", of which the
 * sim shows one. Times count from the skill's first cast.
 */
function castDelays(effect, firstCast) {
    if (!isTimedCast(effect) || !effect.time) return [0];
    return Array.from({ length: effect.quota }, (_, i) => effect.time * (i + 1) - firstCast);
}

export class WeaponSimData extends WeaponChunkData {
    constructor(simEngine) {
        super(simEngine);
        this.allSkillData = {};
        this.skillTemplateData = {};
    }

    async loadData() {
        try {
            [this.allSkillData, this.skillTemplateData] = await Promise.all([
                fetchJSONWithCache('data/sim/skill_weapon_data.json'),
                fetchJSONWithCache('data/sim/skill_data_template.json'),
                this.loadIndex()
            ]);
        } catch (error) {
            console.error('Error loading weapon simulation data:', error);
            throw error;
        }
    }

    /** 지원 탄막 fires about thirty skills: its own slice of the two tables above (split_simulator_data.mjs). */
    async loadSupportData() {
        const [{ skills, templates }] = await Promise.all([
            fetchJSONWithCache('data/sim/weapon_chunks/cross_fleet.json'),
            this.loadIndex()
        ]);
        this.allSkillData = skills;
        this.skillTemplateData = templates;
    }

    async ensureSkillWeaponsLoaded(skillId, level = '1') {
        await this.ensureWeapons(this.getWeaponIdsFromSkill(skillId, level).map((info) => info.weaponId));
    }

    /**
     * Falls back through level → '1' → root effect_list to handle different data shapes. The list also bundles
     * the alternatives of a skill (킹 조지 5세 12150), so a weapon that comes twice at one moment is fired once,
     * unless the pipeline marks a second `volley` (뱅가드 15680).
     */
    getWeaponIdsFromSkill(skillId, level = '1') {
        const weaponInfoList = [];
        const foundCasts = new Set();
        const skill = this.allSkillData[skillId];
        if (!skill) return weaponInfoList;

        let effectList = null;

        if (skill[level]?.effect_list) {
            effectList = skill[level].effect_list;
        } else if (skill['1']?.effect_list) {
            effectList = skill['1'].effect_list;
        } else if (skill.effect_list) {
            effectList = skill.effect_list;
        }

        if (!effectList) return weaponInfoList;

        // "TargetSameToLastEffect" inherits the last effect's target_choise (battleskillunit.lua:68,
        // _lastEffectTarget is set per effect).
        let lastTargetChoise;
        const firstCast = Math.min(...effectList
            .filter((e) => e.arg_list?.weapon_id && isTimedCast(e))
            .map((e) => e.time || 0));
        for (const effect of effectList) {
            let targetChoise = effect.target_choise;
            if (targetChoise === 'TargetSameToLastEffect') targetChoise = lastTargetChoise;
            if (targetChoise !== undefined) lastTargetChoise = targetChoise;

            if (effect.arg_list && effect.arg_list.weapon_id) {
                const weaponId = effect.arg_list.weapon_id.toString();

                for (const castDelay of castDelays(effect, firstCast)) {
                    // battleskilleffect.lua:15 — arg_list.delay, seconds before this effect fires.
                    const delay = castDelay + (effect.arg_list.delay || 0);
                    const castKey = `${weaponId}|${delay.toFixed(3)}|${effect.volley || 1}`;
                    if (foundCasts.has(castKey)) continue;
                    foundCasts.add(castKey);
                    weaponInfoList.push({
                        weaponId,
                        delay,
                        // The Lua emitter class.
                        emitter: effect.arg_list.emitter,
                        // null = the effect resolved no enemy → fire forward.
                        targetChoise: targetChoise ?? null,
                        // A buff puts the weapon on the ship, and takes it off again after buffTime seconds.
                        mounted: effect.type === 'BattleBuffNewWeapon',
                        buffTime: effect.arg_list.buff_time,
                    });
                }
            }
        }
        return weaponInfoList;
    }

    getSkillById(skillId) {
        const skillData = this.allSkillData[skillId];
        if (!skillData) return null;

        const templateData = this.skillTemplateData[skillId];
        if (templateData) {
            return {
                ...skillData,
                name: templateData.name || skillData.name,
                desc: templateData.desc || skillData.desc,
                desc_get_add: templateData.desc_get_add,
                desc_get: templateData.desc_get
            };
        }

        return skillData;
    }

    getAllSkills() {
        return this.allSkillData;
    }

    getSkillName(skillId) {
        const templateData = this.skillTemplateData[skillId];
        return templateData?.name || this.allSkillData[skillId]?.name || `Skill ${skillId}`;
    }
}
