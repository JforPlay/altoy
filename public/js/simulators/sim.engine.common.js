import { OceanBackground } from './sim.engine.oceanbg.js';
import { BulletEngine } from './sim.engine.bullet.js';

export class SimulationEngine {
    constructor(options) {
        this.container = options.container;
        this.gameCoords = options.gameCoords;
        this.targetFps = options.targetFps || 30;
        // `??`, not `||`: an explicit 0 means paused.
        this.gSpeed = options.gSpeed ?? 1.0;

        this.allBarrageData = {};
        this.allBulletData = {};
        this.allAircraftData = {};

        this.visualLog = options.visualLog;

        this.entities = {};
        this.entityStates = {};

        this.bulletEngine = new BulletEngine({
            container: this.container,
            gameCoords: this.gameCoords,
            targetFps: this.targetFps,
            gSpeed: this.gSpeed
        });

        if (this.container) {
            this.oceanBackground = new OceanBackground(this.container, this.gameCoords);
        }
    }

    setData(barrageData, bulletData) {
        this.allBarrageData = barrageData;
        this.allBulletData = bulletData;
        this.bulletEngine.setData(barrageData, bulletData);
    }

    registerEntities(entityConfig) {
        this.entities = entityConfig;
    }

    registerEntityState(entityName, stateConfig) {
        if (!this.entityStates[entityName]) {
            this.entityStates[entityName] = { 
                config: stateConfig,
                state: {}
            };
        }
    }

    setEntityState(entityName, stateKey, value) {
        if (this.entityStates[entityName]) {
            this.entityStates[entityName].state[stateKey] = value;
        }
    }

    getEntityState(entityName, stateKey) {
        return this.entityStates[entityName]?.state[stateKey];
    }

    getEntityGamePos(entityName) {
        const entity = this.entities[entityName];
        if (!entity) return null;

        if (this.entityStates[entityName]?.config?.getGamePos) {
            return this.entityStates[entityName].config.getGamePos(
                this.entityStates[entityName].state,
                this.gameCoords
            );
        }

        return entity.gamePos;
    }

    updateLayoutAndScale(playerAreaElement = null) {
        this.bulletEngine.updateScale();

        if (playerAreaElement && this.gameCoords.playerArea) {
            const { minX, minY, maxX, maxY } = this.gameCoords.playerArea;
            const paScreenPos = this.bulletEngine.gameToScreen(minX, maxY);
            const paWidth = (maxX - minX) * this.bulletEngine.scale;
            const paHeight = (maxY - minY) * this.bulletEngine.scale;
            
            Object.assign(playerAreaElement.style, {
                left: `${paScreenPos.x}px`,
                top: `${paScreenPos.y}px`,
                width: `${paWidth}px`,
                height: `${paHeight}px`
            });
        }

        for (const [entityName, entity] of Object.entries(this.entities)) {
            if (!entity.element) continue;
            
            const gamePos = this.getEntityGamePos(entityName);
            if (!gamePos) continue;

            const baseWidth = entity.baseWidth || 6.5;
            const aspectRatio = entity.aspectRatio || 1;
            const width = baseWidth * this.bulletEngine.scale;
            const height = width * aspectRatio;
            
            entity.element.style.width = `${width}px`;
            const screenPos = this.bulletEngine.gameToScreen(gamePos.x, gamePos.y);
            Object.assign(entity.element.style, {
                left: `${screenPos.x - width / 2}px`,
                top: `${screenPos.y - height / 2}px`
            });
        }
    }

    getEntityScreenCenter(entityName) {
        const entity = this.entities[entityName];
        if (!entity?.element) return null;

        const rect = entity.element.getBoundingClientRect();
        const containerRect = this.container.getBoundingClientRect();
        
        return {
            x: rect.left - containerRect.left + rect.width / 2,
            y: rect.top - containerRect.top + rect.height / 2
        };
    }

    getEntityGameCoords(entityName) {
        const screenCenter = this.getEntityScreenCenter(entityName);
        if (!screenCenter) return null;
        
        return this.bulletEngine.screenToGame(screenCenter.x, screenCenter.y);
    }

    logToScreen(message, type = 'info') {
        if (!this.visualLog) return;
        const p = document.createElement('p');
        p.textContent = message;
        if (type === 'error') p.style.color = '#ff7675';
        else p.style.color = '#55efc4';
        this.visualLog.appendChild(p);
        setTimeout(() => p.style.opacity = '0', 4000);
        setTimeout(() => p.remove(), 5000);
    }

    resolveWeapon(weaponId, weaponData, depth = 0) {
        const record = weaponData?.[weaponId];
        if (!record) return null;
        const base = record.base && depth < 10 ? this.resolveWeapon(record.base, weaponData, depth + 1) : null;
        return base ? { ...base, ...record } : record;
    }

    /** The plane a launcher weapon sends out (aircraft_template shares the weapon's id), or null. */
    getAircraft(weaponId) {
        return this.resolveWeapon(weaponId, this.allAircraftData);
    }

    clearBullets() {
        this.bulletEngine.clearAllBullets();
        document.querySelectorAll('.bullet').forEach(b => b.remove());
    }

    destroy() {
        if (this.bulletEngine) {
            this.bulletEngine.destroy();
        }
        if (this.oceanBackground) {
            this.oceanBackground.destroy();
        }
    }
}