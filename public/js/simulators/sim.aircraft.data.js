import { fetchJSONWithCache } from '../utils.js';
import { WeaponChunkData } from './sim.weapon.chunks.js';

const AIRCRAFT_EQUIP_TYPES = new Set([7, 8, 9, 12, 15]);

export class AircraftSimData extends WeaponChunkData {
    constructor(simEngine) {
        super(simEngine);
        this.equipList = [];
        this.launchersByLevel = {};
    }

    async loadData() {
        try {
            const [equipLite, launchersByLevel] = await Promise.all([
                fetchJSONWithCache('data/equip/equip_data_lite.json'),
                fetchJSONWithCache('data/sim/weapon_chunks/planes.json'),
                this.loadIndex()
            ]);
            this.equipList = Object.values(equipLite).filter((e) => AIRCRAFT_EQUIP_TYPES.has(e.type));
            this.launchersByLevel = launchersByLevel;
        } catch (error) {
            console.error('Error loading aircraft simulation data:', error);
            throw error;
        }
    }

    getAircraftTemplate(weaponId) {
        return this.simEngine.getAircraft(weaponId);
    }

    getWeaponIdsForLevel(equipId, levelIndex) {
        return this.launchersByLevel[equipId]?.[levelIndex] || [];
    }

    getMaxLevelIndex(equipId) {
        return Math.max(0, (this.launchersByLevel[equipId]?.length || 0) - 1);
    }

    async ensureAircraftWeaponsLoaded(equipId, levelIndex) {
        await this.ensureWeapons(this.getWeaponIdsForLevel(equipId, levelIndex));
    }
}
