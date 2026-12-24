/**
 * sim.engine.aircraft.js
 * One carrier plane on the stage (sim.engine.common.js). Mirrors BattleAircraftUnit: it leaves
 * the ship already moving, climbs, and wanders between rows while it flies on. It fires each of
 * its weapons once, when that weapon first sees the enemy.
 * Used by the weapon / cross-fleet / aircraft sims and the equipment skin preview.
 */

import { DATA_FOR_TOY_BASE } from '../utils.js';

const CLIMB_HEIGHT = 10;    // BattleConfig.AircraftHeight
const CRUISE_HEIGHT = 15;   // BattleAircraftUnit.HEIGHT
const SQUARE = 2;           // BattleConst.WeaponSearchType

/**
 * Whether a plane's weapon can see an enemy dx ahead and dy to the side (battleweaponunit.lua
 * GetFilteredList). A square search reads `angle` / `axis_angle` as distances ahead / behind and
 * ignores `range`. Unlike the game, a plane still off the enemy's row at half its range fires
 * anyway: on a stage with one enemy it would otherwise often fly past without dropping.
 */
export function weaponSees(weapon, dx, dy) {
    const angle = weapon.angle ?? 360;
    const axis = weapon.axis_angle || 0;
    if (weapon.search_type === SQUARE) return dx > 0 ? dx <= angle && dx >= -axis : -dx < axis;
    const range = weapon.range ?? 30;
    if (Math.hypot(dx, dy) > range) return false;
    return angle >= 360 || (dx > 0 && dx < range / 2)
        || Math.abs(Math.atan2(dy, dx) * 180 / Math.PI + axis) < angle / 2;
}

export class AircraftEntity {
    /**
     * @param {object} options
     * @param {object} options.aircraftData  aircraft_template record, base already merged in
     * @param {{min,max}} options.rows       rows the plane wanders between
     * @param {{id, weapon}[]} [options.weapons]  what it carries, for onFireWeapon(id)
     * @param {number} [options.launchAngle] degrees; slows the plane down until `launchTime` is over
     * @param {number} [options.launchTime]  seconds before it flies straight and may fire
     */
    constructor(options) {
        this.engine = options.engine;
        this.aircraftData = options.aircraftData;
        this.waiting = [...(options.weapons || [])]; // not fired yet
        this.targetX = options.targetX;
        this.targetY = options.targetY;
        this.iconUrl = options.iconUrl;

        this.x = options.startX;
        this.y = options.startY;
        this.altitude = 0;
        this.speed = (this.aircraftData.speed || 50) * 0.01; // AircraftSpeedConvertConst, per tick
        this.launchSpeed = this.speed * Math.cos((options.launchAngle || 0) * Math.PI / 180);
        this.launchTime = options.launchTime || 0;
        this.rows = options.rows;
        this.targetRow = this._pickRow();

        this.age = 0; // seconds of game time
        this.lastFrameTime = 0;
        this._rafId = null;

        this.element = null;
        this.shouldRemove = false;
        this.onFireWeapon = null; // called once per weapon: (weaponId)

        this._createElement();

        this._startAnimation();
    }

    _pickRow() {
        return this.rows.min + Math.random() * (this.rows.max - this.rows.min);
    }

    _createElement() {
        this.element = document.createElement('div');
        this.element.className = 'aircraft-entity';

        const modelId = this.aircraftData.model_ID;
        if (modelId || this.iconUrl) {
            const img = document.createElement('img');
            // aircrafticon/ is lowercase-only; model_ID spells one model as `f4f` and `F4F`
            img.src = this.iconUrl || `${DATA_FOR_TOY_BASE}/aircrafticon/${String(modelId).toLowerCase()}.webp`;
            img.alt = modelId || '';
            img.draggable = false;
            img.className = 'aircraft-icon';
            this.element.appendChild(img);
            this.element.classList.add('has-icon');
        }

        const screenPos = this.engine.bulletEngine.gameToScreen(this.x, this.y);
        Object.assign(this.element.style, {
            position: 'absolute',
            left: `${screenPos.x - 10}px`,
            top: `${screenPos.y - 10}px`,
            zIndex: '20'
        });

        this.engine.container.appendChild(this.element);
    }

    _startAnimation() {
        this.lastFrameTime = performance.now();
        const animate = () => {
            if (this.shouldRemove) {
                if (this.element) {
                    this.element.remove();
                    this.element = null;
                }
                this._rafId = null;
                return;
            }

            const now = performance.now();
            const deltaMs = Math.max(now - this.lastFrameTime, 1);
            this.lastFrameTime = now;
            const speed = this.engine.bulletEngine?.gSpeed ?? this.engine.gSpeed;
            this._update(deltaMs / (1000 / this.engine.targetFps) * speed);
            this._render();

            this._rafId = requestAnimationFrame(animate);
        };
        this._rafId = requestAnimationFrame(animate);
    }

    /** Advance by `delta` game ticks (1/30 s). battleaircraftunit.lua Update / UpdateSpeed. */
    _update(delta) {
        this.age += delta / 30;
        const launched = this.age >= this.launchTime;
        this.x += (launched ? this.speed : this.launchSpeed) * delta;

        const gap = this.targetRow - this.y;
        if (Math.abs(gap) > this.speed) this.y += Math.sign(gap) * Math.min(Math.abs(gap), this.speed * 0.5 * delta);
        else this.targetRow = this._pickRow();

        if (this.altitude < CRUISE_HEIGHT) {
            this.altitude = Math.min(CRUISE_HEIGHT, this.altitude + Math.max(0.4, 1 - this.altitude / CLIMB_HEIGHT) * delta);
        }

        if (launched && this.waiting.length) {
            const dx = this.targetX - this.x;
            const dy = this.targetY - this.y;
            this.waiting = this.waiting.filter(({ id, weapon }) => {
                if (!weaponSees(weapon, dx, dy)) return true;
                this.onFireWeapon?.(id);
                return false;
            });
        }

        const { x } = this.engine.bulletEngine.gameToScreen(this.x, this.y);
        if (x < -50 || x > this.engine.container.offsetWidth + 50) this.shouldRemove = true;
    }

    _render() {
        if (!this.element) return;
        const screenPos = this.engine.bulletEngine.gameToScreen(this.x, this.y);
        const scale = this.engine.bulletEngine.scale;

        const sizeScale = Math.max(0.1, this.altitude / CRUISE_HEIGHT); // grows while it climbs

        const altitudeOffset = this.altitude * scale;
        const baseSize = this.element.classList.contains('has-icon') ? 40 : 20;
        const size = baseSize * sizeScale;

        Object.assign(this.element.style, {
            left: `${screenPos.x - size / 2}px`,
            top: `${screenPos.y - size / 2 - altitudeOffset}px`,
            transform: `scale(${sizeScale}) scaleX(-1)` // icons face left, planes fly right
        });
    }

    /** Immediately stop the aircraft: cancel animation frame, remove DOM element. */
    destroy() {
        this.shouldRemove = true;
        if (this._rafId) {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        if (this.element) {
            this.element.remove();
            this.element = null;
        }
    }
}
