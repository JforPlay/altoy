import { fetchJSONWithCache } from '../utils.js';

const CHUNK_DIR = 'data/sim/weapon_chunks';

export class WeaponChunkData {
    constructor(simEngine) {
        this.simEngine = simEngine;
        this.allWeaponData = {};
        this.chunkIndex = null;
        this._chunks = new Map();        // chunk number -> load promise
    }

    /** The two small tables every lookup needs; call once before ensureWeapons(). */
    async loadIndex() {
        const [chunkIndex, aircraftData] = await Promise.all([
            fetchJSONWithCache(`${CHUNK_DIR}/chunk_index.json`),
            fetchJSONWithCache('data/sim/aircraft_template.json')
        ]);
        this.chunkIndex = chunkIndex;
        this.simEngine.allAircraftData = aircraftData;
        this.simEngine.setData({}, {});
    }

    async ensureWeapons(weaponIds) {
        const ids = weaponIds.flatMap((id) => [id, ...(this.simEngine.getAircraft(id)?.weapon_ID || [])]);
        const chunks = [...new Set(ids.map((id) => this.chunkIndex?.weaponToChunk[id]).filter((n) => n !== undefined))];
        const missing = chunks.filter((n) => !this._chunks.has(n)).length;
        if (missing) this.simEngine.logToScreen(`Loading ${missing} weapon chunk(s)...`);
        await Promise.all(chunks.map((n) => this._loadChunk(n)));
    }

    _loadChunk(n) {
        if (!this._chunks.has(n)) {
            const load = fetchJSONWithCache(`${CHUNK_DIR}/chunk_${String(n).padStart(3, '0')}.json`).then((chunk) => {
                Object.assign(this.allWeaponData, chunk.weapons);
                Object.assign(this.simEngine.allBarrageData, chunk.barrages);
                Object.assign(this.simEngine.allBulletData, chunk.bullets);
            });
            load.catch(() => this._chunks.delete(n)); // the next click tries again
            this._chunks.set(n, load);
        }
        return this._chunks.get(n);
    }

    getWeaponById(weaponId) {
        return this.simEngine.resolveWeapon(weaponId, this.allWeaponData);
    }
}
