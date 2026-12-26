import { fetchJSON, fetchJSONWithCache } from '../utils.js';
import { buildSkillTagRows } from './skill-tags.js';
import { archiveDropEntries } from './ship-acquisition.js';

'use strict';

let state;
let archiveDropPromise = null;
let shipGroupPromise = null;

export function setup(stateRef) {
    state = stateRef;
}

export async function loadData() {
    state.shipgirlData = await fetchJSONWithCache('data/ship_info_lite.json');
    state.filteredData = [...state.shipgirlData];
}

export function loadFullData() {
    if (!state.fullShipDataPromise) state.fullShipDataPromise = doLoadFullData();
    return state.fullShipDataPromise;
}

async function doLoadFullData() {
    try {
        console.log('Loading full ship data on demand...');
        const data = await fetchJSONWithCache('data/ship_info_data.json');
        if (!Array.isArray(data)) {
            throw new Error('Invalid full ship data format');
        }
        state.fullShipData = data;
        state.retrofitGidSet = new Set(
            state.fullShipData
                .filter(s => s?.retrofit?.id)
                .map(s => s.gid)
        );
        console.log("Full ship data loaded successfully.");
        return state.fullShipData;
    } catch (error) {
        state.fullShipDataPromise = null;
        console.warn('Full ship data load failed:', error);
        throw error;
    }
}

export function loadArchiveDropEntries() {
    archiveDropPromise ??= fetchJSONWithCache('data/shipgirl/archive_drop_index.json')
        .then(archiveDropEntries, () => null)
        .then((entries) => { state.archiveDropEntries = entries || {}; });
    return archiveDropPromise;
}

export function loadShipGroupData() {
    shipGroupPromise ??= fetchJSONWithCache('data/ship_group_data.json')
        .catch(() => null)
        .then((data) => { state.shipGroupData = data || {}; });
    return shipGroupPromise;
}

const MAPPING_FILES = {
    nationalityData: 'nationality_mapping',
    attrTypeData: 'attr_type_mapping',
    shipTypeData: 'ship_type_mapping',
    equipTypeData: 'equip_data_by_type',
};

export async function loadMappings() {
    await Promise.all(Object.entries(MAPPING_FILES).map(async ([key, file]) => {
        state[key] = await fetchJSON(`data/mapping/${file}.json`);
    }));
}

function optionalSkillFile(key, path) {
    let promise = null;
    return () => promise ??= fetchJSON(path).then(
        (data) => { state[key] = data; },
        (error) => {
            promise = null;
            console.warn(`${path} failed to load`, error);
        },
    );
}

export const loadSkillIconData = optionalSkillFile('skillIconData', 'data/skill_icon_mapping.json');

export const loadSkillToIconId = optionalSkillFile('skillToIconId', 'data/skill_to_icon_id.json');

export const loadSkillDataTemplate = optionalSkillFile('skillDataTemplate', 'data/sim/skill_data_template.json');

export const loadSkillTags = optionalSkillFile('skillTags', 'data/sim/skill_tags.json');

/**
 * `isBarrage` is the skill's `weapon_true` flag. Do not re-derive the 탄막 tag from the tag data: the flag
 * already drives the sim-weapon link and the two disagree.
 */
export function getSkillTagRows(skillId, isBarrage = false) {
    return buildSkillTagRows(
        state.skillTags?.[String(skillId)] || null,
        { shipTypes: state.shipTypeData, nationalities: state.nationalityData },
        { isBarrage }
    );
}

export function getSkillIconUrl(skillId) {
    const id = String(skillId);
    const iconId = state.skillToIconId?.[id];
    if (iconId !== undefined) {
        return state.skillIconData[String(iconId)] ?? null;
    }
    const baseId = String(Math.floor(Number(skillId) / 10) * 10);
    return state.skillIconData[id] || state.skillIconData[baseId] || null;
}

export function processSkillDescription(desc, descGetAdd) {
    if (!desc) return '설명 없음';
    // desc_get_add is Lua-derived: a skill with no parameters has {} or "" here, not [].
    if (!Array.isArray(descGetAdd) || descGetAdd.length === 0) return desc;

    let processed = desc;
    descGetAdd.forEach((params, index) => {
        const placeholder = `$${index + 1}`;
        const value = Array.isArray(params) ? params.join('/') : params;
        processed = processed.replace(new RegExp(`\\${placeholder}`, 'g'), value);
    });

    return processed;
}

export function getSkillInfo(skillId) {
    const skill = state.skillDataTemplate[String(skillId)];

    if (!skill) {
        console.warn('Skill not found:', skillId);
        return {
            name: `스킬 ${skillId}`,
            description: '정보 없음',
            iconUrl: getSkillIconUrl(skillId)
        };
    }

    return {
        name: skill.name || `스킬 ${skillId}`,
        description: processSkillDescription(skill.desc, skill.desc_get_add),
        iconUrl: getSkillIconUrl(skillId)
    };
}

export function getAttrKoreanName(attrName) {
    if (!attrName) return '';
    const lowerAttrName = attrName.toLowerCase();

    const attr = Object.values(state.attrTypeData).find(a =>
        a.name === lowerAttrName || a.name2 === lowerAttrName
    );

    return attr ? attr.condition : attrName;
}

/** `type_name2` is the game's more specific label (함포(구축)/함포(전함) vs the generic 함포). */
export function getEquipTypeName(typeId) {
    const entry = state.equipTypeData && state.equipTypeData[String(typeId)];
    if (!entry) return `타입 ${typeId}`;
    return entry.type_name2 || entry.type_name || `타입 ${typeId}`;
}

export function getShipType(type) {
    const shipType = state.shipTypeData[String(type)];
    if (shipType) {
        return `
            ${shipType.icon ? `<img src="${shipType.icon}" alt="${shipType.type_name}" style="height: 20px; vertical-align: middle; margin-right: 5px;">` : ''}
            ${shipType.type_name}
        `;
    }
    return `함종 ${type}`;
}

export function createAttrMapping() {
    const mapping = {};
    Object.values(state.attrTypeData).forEach(attr => {
        mapping[attr.name] = attr;
        if (attr.name2) {
            mapping[attr.name2] = attr;
        }
    });
    return mapping;
}
