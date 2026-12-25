/**
 * sim.aircraft.data.js
 * Data loader for the aircraft simulator page (sim.aircraft.main.js).
 * Loads equipment data (aircraft types 7, 8, 9, 12, 15) for the selector,
 * and resolves aircraft_template → weapon chunks for simulation.
 * Part of the simulators module group (weapon simulator + aircraft simulator + fleet sim + shared engine).
 */

import { fetchJSONWithCache } from '../utils.js';
import { WeaponChunkData } from './sim.weapon.chunks.js';

const AIRCRAFT_EQUIP_TYPES = new Set([7, 8, 9, 12, 15]);

export class AircraftSimData extends WeaponChunkData {
    constructor(simEngine) {
        super(simEngine);
        this.equipList = [];
        this.equipFullData = {};
    }

    async loadData() {
        try {
            this.simEngine.logToScreen('Loading aircraft data...');
            const [equipLite, equipFull] = await Promise.all([
                fetchJSONWithCache('data/equip/equip_data_lite.json'),
                fetchJSONWithCache('data/equip/equip_data_full.json'),
                this.loadIndex()
            ]);
            this.equipList = Object.values(equipLite).filter((e) => AIRCRAFT_EQUIP_TYPES.has(e.type));
            this.equipFullData = equipFull;
            this.simEngine.logToScreen(`Aircraft data loaded (${this.equipList.length} aircraft equipment)`);
        } catch (error) {
            console.error('Error loading aircraft simulation data:', error);
            this.simEngine.logToScreen(`Error: ${error.message}`, 'error');
            throw error;
        }
    }

    /** Deduplicate by name, keeping the highest rarity entry — presents one option per aircraft upgrade tier */
    getDeduplicatedList() {
        const byName = {};
        for (const equip of this.equipList) {
            if (!byName[equip.name] || equip.rarity > byName[equip.name].rarity) {
                byName[equip.name] = equip;
            }
        }
        return Object.values(byName).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    }

    getEquipFull(equipId) {
        return this.equipFullData[String(equipId)] || null;
    }

    getAircraftTemplate(weaponId) {
        return this.simEngine.getAircraft(weaponId);
    }

    getWeaponIdsForLevel(equipId, levelIndex) {
        const full = this.getEquipFull(equipId);
        if (!full?.levels) return [];
        const level = full.levels[levelIndex];
        return level?.weapon_id || [];
    }

    getMaxLevelIndex(equipId) {
        const full = this.getEquipFull(equipId);
        return full?.levels ? full.levels.length - 1 : 0;
    }

    /** Load everything an aircraft drops. Call this before launching it or drawing its weapon cards. */
    async ensureAircraftWeaponsLoaded(equipId, levelIndex) {
        await this.ensureWeapons(this.getWeaponIdsForLevel(equipId, levelIndex));
    }
}
