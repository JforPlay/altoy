/**
 * equip-skin.preview.js
 * Canvas-based preview engine for equipment skins. Fires what the game's own preview fires
 * (view/common/weaponpreviewer.lua) through the weapon sim's engine: the skin's weapons one
 * after another, straight ahead, a plane skin as a flight of planes and then a sample drop.
 * Part of the equip skin viewer group (equip-skin-viewer.js + equip-skin.data.js + equip-skin.preview.js).
 * Provides loop/pause/speed playback controls on top of the underlying engine.
 */
import { showElement, hideElement } from '../utils.js';
import { SimulationEngine } from '../simulators/sim.engine.common.js';
import { AircraftEntity } from '../simulators/sim.engine.aircraft.js';
import { fireWeaponShells } from '../simulators/sim.weapon.fire.js';
import { emitterShots } from '../engine/damage/salvo-timing.js';
import { isAircraftSkin, shellSpriteName } from './equip-skin.data.js';

// Zoomed-in view centered on vanguard↔enemy area
// Slightly wider for aircraft to have room to fly. 110 units X, ~1.8x zoom vs full sim.
const GAME_COORDS = {
    totalArea: { minX: -65, minY: 38, maxX: 45, maxY: 78 },
    playerArea: { minX: -65, minY: 38, maxX: 15, maxY: 78 }
};
const VANGUARD_POS = { x: -36, y: 58 };
const ENEMY_POS = { x: 15, y: 58 };
const TARGET_FPS = 30;
const DEFAULT_SPEED = 1;

/** Seconds between two weapons, and from the last one to the next round (SeaFire's timers). */
const WEAPON_GAP = 1.5;
const ROUND_GAP = 6;

/** Weapon type whose "bullets" are aircraft_template ids: planes that only fly past. */
const PREVIEW_AIRCRAFT = 99;
// ponytail: every plane those weapons name flies at 45; read aircraft_template (2 MB) if one ever differs.
const PLANE_SPEED = 45;
/** Rows the planes drift between, low enough to stay on this stage at flying height. */
const PLANE_ROWS = { min: 46, max: 60 };

function cssUrl(url) {
    return String(url).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n]/g, '');
}

class EquipSkinPreview {
    constructor(container, dataModule) {
        this.container = container;
        this.data = dataModule;
        this.engine = null;
        this.currentSkin = null;
        this.activeAircraft = [];
        this.isLooping = false;
        this.isPaused = false;
        this.onError = null;
        this._fireToken = 0;
        this._loadingEl = container.querySelector('#preview-loading');

        // Dynamic style element for skin sprite overrides
        this._styleEl = document.createElement('style');
        this._styleEl.id = 'esv-skin-style';
        document.head.appendChild(this._styleEl);
    }

    /**
     * Create and configure the SimulationEngine: register vanguard/enemy entities,
     * set layout/scale, and wire the pixel area to the DOM container.
     */
    init() {
        this.engine = new SimulationEngine({
            container: this.container,
            gameCoords: GAME_COORDS,
            targetFps: TARGET_FPS,
            gSpeed: DEFAULT_SPEED
        });

        const vanguard = document.getElementById('vanguard');
        const enemy = document.getElementById('enemy');

        this.engine.registerEntities({
            vanguard: {
                element: vanguard,
                baseWidth: 6.5,
                aspectRatio: 178 / 226,
                gamePos: VANGUARD_POS
            },
            enemy: {
                element: enemy,
                baseWidth: 7.0,
                aspectRatio: 369 / 300
            }
        });

        this.engine.registerEntityState('enemy', {
            getGamePos: () => ENEMY_POS
        });
        this.engine.setEntityState('enemy', 'centered', true);

        const playerArea = document.getElementById('player-area');
        this.engine.updateLayoutAndScale(playerArea);
    }

    setSimData(barrageData, bulletData) {
        this.engine.setData(barrageData, bulletData);
    }

    /**
     * Dress the stage in the skin: its planes and its shells. The shell picture sits centred
     * on the engine's own (much smaller) shell element, so it follows its position and turn.
     */
    applySkinSprites(planeImg, shellImg) {
        const plane = planeImg ? `
            #simulation-container .aircraft-entity .aircraft-icon {
                width: 48px;
                height: auto;
                transform: scaleX(-1); /* skins face right; AircraftEntity flips for icons that face left */
            }` : '';
        const height = 48; // Large enough to clearly see skin sprite details
        const shell = shellImg ? `
            #simulation-container .bullet {
                background: none;
                box-shadow: none;
                opacity: 1 !important;
            }
            #simulation-container .bullet::before {
                content: '';
                position: absolute;
                left: 50%;
                top: 50%;
                width: ${Math.round(height * shellImg.width / shellImg.height)}px;
                height: ${height}px;
                transform: translate(-50%, -50%);
                background: url('${cssUrl(shellImg.src)}') center / contain no-repeat;
            }` : '';
        this._styleEl.textContent = plane + shell;
    }

    /**
     * Fire one round of the skin's preview; while looping, the next round follows it.
     */
    async fireSkin(skin) {
        const fireToken = ++this._fireToken;
        this.clearAll();
        this.currentSkin = skin;

        // The first fire downloads the simulator data (~32 MiB raw) with nothing
        // on the stage. Only the cold path gets the spinner: once loaded,
        // startLoop re-fires every few seconds and a per-cycle flash would strobe.
        if (!this.data.simDataLoaded) showElement(this._loadingEl);
        try {
            await this.data.loadSimData();
            if (fireToken !== this._fireToken) return false;
            this.setSimData(this.data.barrageData, this.data.bulletData);

            const [planeImg, shellImg] = await Promise.all([
                isAircraftSkin(skin) ? this.data.preloadSprite(skin.bullet_name) : null,
                this.data.preloadSprite(shellSpriteName(skin)),
            ]);
            if (fireToken !== this._fireToken) return false;

            this.applySkinSprites(planeImg, shellImg);
            const weaponIds = skin.weapon_ids || [];
            weaponIds.forEach((id, i) => this._fireWeapon(id, i * WEAPON_GAP, planeImg));
            if (this.isLooping) {
                const round = (weaponIds.length - 1) * WEAPON_GAP + ROUND_GAP;
                this.engine.bulletEngine.schedule(round, () => { if (this.isLooping) this._playRound(skin); });
            }
            return true;
        } catch (error) {
            if (fireToken === this._fireToken) {
                this.clearAll();
            }
            throw error;
        } finally {
            hideElement(this._loadingEl);
        }
    }

    _fireWeapon(weaponId, delay, planeImg) {
        const weapon = this.engine.resolveWeapon(weaponId, this.data.weaponData);
        if (!weapon) return;
        if (weapon.type === PREVIEW_AIRCRAFT) this._launchPlanes(weapon, delay, planeImg);
        else fireWeaponShells(this.engine, weapon, { from: () => VANGUARD_POS, aim: false, hasTarget: true, delay });
    }

    _launchPlanes(weapon, delay, planeImg) {
        for (const barrageId of weapon.barrage_ID || []) {
            const barrage = this.data.barrageData[barrageId];
            if (!barrage) continue;
            for (const shot of emitterShots(barrage)) {
                this.engine.bulletEngine.schedule(delay + shot.t, () => this.activeAircraft.push(new AircraftEntity({
                    engine: this.engine,
                    aircraftData: { speed: PLANE_SPEED * Math.cos(shot.angle * Math.PI / 180) },
                    iconUrl: planeImg?.src,
                    startX: VANGUARD_POS.x + shot.x,
                    startY: VANGUARD_POS.y + shot.y,
                    rows: PLANE_ROWS,
                })));
            }
        }
    }

    // === PLAYBACK CONTROLS ===

    startLoop(skin) {
        this.stopLoop();
        this.isLooping = true;
        this._playRound(skin);
    }

    async _playRound(skin) {
        try {
            await this.fireSkin(skin);
        } catch (error) {
            this.stopLoop();
            if (typeof this.onError === 'function') {
                this.onError(error);
            } else {
                console.error('Equipment skin preview loop failed:', error);
            }
        }
    }

    stopLoop() {
        this.isLooping = false;
    }

    clearAll() {
        this._styleEl.textContent = '';
        this.activeAircraft.forEach(a => a.destroy());
        this.activeAircraft = [];
        if (this.engine) {
            this.engine.clearBullets();
        }
    }

    cancelPending() {
        this._fireToken++;
        this.clearAll();
    }

    setSpeed(speed) {
        if (this.engine) {
            this.engine.bulletEngine.gSpeed = speed;
        }
    }

    pause() {
        this.isPaused = true;
        if (this.engine) this.engine.bulletEngine.gSpeed = 0;
    }

    resume(speed) {
        this.isPaused = false;
        if (this.engine) this.engine.bulletEngine.gSpeed = speed;
    }

    destroy() {
        this.stopLoop();
        this.cancelPending();
        if (this._styleEl.parentNode) {
            this._styleEl.parentNode.removeChild(this._styleEl);
        }
    }
}

export { EquipSkinPreview };
