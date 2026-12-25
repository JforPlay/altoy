import { World } from './physics/world.js';
import { drainAccumulator } from './physics/accumulator.js';
import { launchGeometry } from './physics/launch.js';
import { BULLET_HEIGHT } from './physics/constants.js';
import { airdropExplodeBase } from './sim.weapon.stats.js';

// Keys are game BattleConst.BulletType.
const BULLET_TYPE_CLASSES = {
    2: 'bomb-bullet',        // BOMB
    3: 'torpedo-bullet',     // TORPEDO
    5: 'shrapnel-bullet',    // SHRAPNEL
    9: 'effect-bullet',      // EFFECT
    13: 'missile-bullet',    // MISSILE
    14: 'space-laser-bullet',// SPACE_LASER
    15: 'scale-bullet',      // SCALE
};

export class BulletEngine {
    constructor(options) {
        this.container = options.container;
        this.gameCoords = options.gameCoords;
        this.targetFps = options.targetFps || 30;
        // `??`, not `||`: an explicit 0 means paused.
        this.gSpeed = options.gSpeed ?? 1.0;

        this.allBarrages = {};
        this.allBullets = {};

        this.world = new World();
        this.world.onEmit = (spec) => this.launchShell(spec);
        // The game's margins around the field (battledataproxy.lua).
        const { minX, maxX, minY, maxY } = this.gameCoords.totalArea;
        this.world.bounds = { l: minX - 10, r: maxX + 10, u: maxY + 3, uv: maxY + 30, d: minY - 10 };
        this._worldViews = new Map();   // BulletUnit -> { element, bulletInfo, baseWidth, baseHeight }
        // unit -> { beamEls: Map<i, el>, columnEls: Map<i, el> }
        this._worldWeaponViews = new Map();
        this._worldLoopId = null;
        this._worldAccumulatorMs = 0;
        this._worldLastTime = 0;

        this.updateScale();
        this._resizeHandler = () => this.updateScale();
        window.addEventListener('resize', this._resizeHandler);
    }

    setData(allBarrages, allBullets) {
        this.allBarrages = allBarrages;
        this.allBullets = allBullets;
    }

    updateScale() {
        const gameWidth = this.gameCoords.totalArea.maxX - this.gameCoords.totalArea.minX;
        this.scale = this.container.offsetWidth / gameWidth;
    }

    gameToScreen(gameX, gameY) {
        return {
            x: (gameX - this.gameCoords.totalArea.minX) * this.scale,
            y: (this.gameCoords.totalArea.maxY - gameY) * this.scale,
        };
    }

    screenToGame(screenX, screenY) {
        const gameX = (screenX / this.scale) + this.gameCoords.totalArea.minX;
        const gameY = this.gameCoords.totalArea.maxY - (screenY / this.scale);

        return { x: gameX, y: gameY };
    }

    schedule(delay, fn) {
        this.world.schedule(delay, fn);
        this._ensureWorldLoop();
    }

    /**
     * Positions are game coords. `altitude`: where it leaves; `target` null: fire along baseAngle;
     * `explodeAt`: where a bomb or a lobbed shell comes down; `homing`: what a tracking shell looks for;
     * `source`: the ship and its weapon range.
     */
    launchShell(s) {
        const ep = s.bulletInfo.extra_param || {};
        const scatter = (r) => (r ? Math.random() * r * 2 - r : 0);
        const offset = {
            x: s.offset.x + scatter(ep.randomLaunchOffsetX),
            y: s.offset.y + scatter(ep.randomLaunchOffsetZ),
        };
        const spot = launchGeometry({ ...s, offset, gravity: ep.gravity || this._isBomb(s.bulletInfo) });
        const screen = this.gameToScreen(spot.x, spot.y);
        return this.createBullet({
            startX: screen.x, startY: screen.y, angle: spot.angle, altitude: spot.altitude,
            bulletInfo: s.bulletInfo,
            barrageAngle: s.barrageAngle,
            baseAngle: s.baseAngle,
            offset,
            enemyTarget: s.homing,
            explodePos: this._isBomb(s.bulletInfo) ? this._bombTarget(s, ep) : s.explodeAt,
            source: s.source,
        });
    }

    _isBomb(bulletInfo) {
        return bulletInfo.type === 2 || bulletInfo.type === 16;
    }

    /**
     * battlebombbulletunit.lua SetTemplateData / SetExplodePosition. `accuracy` narrows the scatter with a
     * buff the sim does not have.
     */
    _bombTarget({ explodeAt, source }, ep) {
        const spot = airdropExplodeBase({
            aimAtEnemy: !!explodeAt, enemy: explodeAt, host: source.host, range: source.range,
            targetFixX: ep.targetFixX, targetFixZ: ep.targetFixZ,
        });
        if (ep.barragePriority) return spot;
        const scatter = (size, shift) => (size ? size * (Math.random() - 0.5) + (shift || 0) : 0);
        spot.x += scatter(ep.randomOffsetX, ep.offsetX) + (ep.targetOffsetX || 0);
        spot.y += scatter(ep.randomOffsetZ, ep.offsetZ) + (ep.targetOffsetZ || 0);
        return spot;
    }

    /**
     * startX / startY are SCREEN coords, every other position game coords. Without an explodePos a bomb lands
     * on enemyTarget.
     */
    createBullet(options) {
        const { startX, startY, angle, bulletInfo } = options;
        if (isNaN(startX) || isNaN(startY) || isNaN(angle)) {
            console.error('Invalid bullet position:', { startX, startY, angle });
            return;
        }
        const ep = bulletInfo.extra_param || {};
        const start = this.screenToGame(startX, startY);
        const explodePos = options.explodePos ?? (this._isBomb(bulletInfo) ? options.enemyTarget : null);
        const spec = {
            type: bulletInfo.type,
            velocity: bulletInfo.velocity,
            velocityOffset: ep.velocity_offset,
            yAngle: angle,
            range: bulletInfo.range,
            rangeOffset: bulletInfo.range_offset || 0,
            outBound: bulletInfo.out_bound,
            spawnX: start.x,
            spawnY: start.y,
            spawnAltitude: options.altitude ?? BULLET_HEIGHT,
            gravity: ep.gravity,
            barrageAngle: options.barrageAngle,
            explodePos,
        };
        const unit = this._isBomb(bulletInfo)
            ? this.world.spawnBomb({
                ...spec,
                airdrop: !!(ep.airdrop && explodePos),
                offsetY: ep.offsetY ?? options.altitude,
                dropOffset: ep.dropOffset,
                launchVrtSpeed: ep.launchVrtSpeed,
                explodeTime: ep.timeToExplode,
                barragePriority: ep.barragePriority,
                barrageLowPriority: ep.barrageLowPriority,
                fixToRange: ep.fixToRange,
                offset: options.offset,
                ...(ep.barrageLowPriority ? { yAngle: (options.baseAngle ?? angle) + (options.barrageAngle ?? 0) } : {}),
            })
            : this.world.spawnBullet({
                ...spec,
                acceleration: bulletInfo.acceleration,
                target: options.enemyTarget,
                extraParam: ep,
                hitTypeTime: bulletInfo.hit_type?.time,
                bulletTemplates: this.allBullets,
                barrages: this.allBarrages,
                source: options.source,
            });
        if (!unit) return;

        const element = this._createBulletElement(bulletInfo);
        const baseWidth = bulletInfo.cld_box[0] * this.scale;
        const baseHeight = bulletInfo.cld_box[1] * this.scale;
        Object.assign(element.style, {
            width: `${baseWidth}px`,
            height: `${baseHeight}px`,
            opacity: 0.85,
            zIndex: Math.floor(unit.position.y * 0.1) + 5,
        });
        this.container.appendChild(element);

        this._worldViews.set(unit, { element, bulletInfo, baseWidth, baseHeight, shadowEl: null });
        this._renderWorldBullet(unit);
        this._ensureWorldLoop();
        return element;
    }

    _createBulletElement(bulletInfo) {
        const element = document.createElement('div');
        element.className = 'bullet';
        if (bulletInfo.modle_ID) element.classList.add(bulletInfo.modle_ID);
        const typeClass = BULLET_TYPE_CLASSES[bulletInfo.type];
        if (typeClass) element.classList.add(typeClass);
        return element;
    }

    spawnWeaponDriver(opts) {
        const unit = this.world.spawnWeapon(opts);
        if (!unit) return null;
        this._worldWeaponViews.set(unit, { beamEls: new Map(), columnEls: new Map() });
        this._ensureWorldLoop();
        return unit;
    }

    _renderWeaponDrivers() {
        const world = this.world;
        if (!world) return;
        const live = new Set(world.weapons);

        for (const [unit, view] of this._worldWeaponViews) {
            if (!live.has(unit)) {
                for (const el of view.beamEls.values()) el.remove();
                for (const el of view.columnEls.values()) el.remove();
                this._worldWeaponViews.delete(unit);
            }
        }

        for (const unit of world.weapons) {
            let view = this._worldWeaponViews.get(unit);
            if (!view) { view = { beamEls: new Map(), columnEls: new Map() }; this._worldWeaponViews.set(unit, view); }

            if (typeof unit.getBeams === 'function') {
                this._renderBeams(unit, view);
            } else if (typeof unit.getColumns === 'function') {
                this._renderColumns(unit, view);
            }
        }
    }

    _renderBeams(unit, view) {
        const beams = unit.getBeams();
        const seen = new Set();
        beams.forEach((b, i) => {
            seen.add(i);
            let el = view.beamEls.get(i);
            if (!el) { el = document.createElement('div'); el.className = 'beam-segment'; this.container.appendChild(el); view.beamEls.set(i, el); }
            const s = this.gameToScreen(b.position.x, b.position.y);
            const lengthPx = Math.abs(b.dims.dx) * this.scale * s.scale;
            const widthPx = Math.max(2, Math.abs(b.dims.dy) * this.scale * s.scale);
            el.style.left = `${s.x}px`;
            el.style.top = `${s.y - widthPx / 2}px`;
            el.style.width = `${lengthPx}px`;
            el.style.height = `${widthPx}px`;
            el.style.transform = `rotate(${-b.angle}deg)`;
            el.style.transformOrigin = '0 50%';
        });
        for (const [i, el] of view.beamEls) { if (!seen.has(i)) { el.remove(); view.beamEls.delete(i); } }
    }

    _renderColumns(unit, view) {
        const cols = unit.getColumns();
        const seen = new Set();
        cols.forEach((c, i) => {
            seen.add(i);
            let el = view.columnEls.get(i);
            if (!el) { el = document.createElement('div'); el.className = 'space-laser-column'; this.container.appendChild(el); view.columnEls.set(i, el); }
            el.classList.toggle('is-alert', c.stage === 'alert');
            el.classList.toggle('is-attack', c.stage === 'attack');
            const s = this.gameToScreen(c.position.x, c.position.y);
            const rPx = Math.max(4, c.cylinder.radius * this.scale * s.scale);
            const tPx = Math.max(4, c.cylinder.thickness * this.scale * s.scale);
            el.style.left = `${s.x - rPx}px`;
            el.style.top = `${s.y - tPx / 2}px`;
            el.style.width = `${rPx * 2}px`;
            el.style.height = `${tPx}px`;
        });
        for (const [i, el] of view.columnEls) { if (!seen.has(i)) { el.remove(); view.columnEls.delete(i); } }
    }

    _renderWorldBullet(unit) {
        const view = this._worldViews.get(unit);
        if (!view) return;

        const screenPos = this.gameToScreen(unit.position.x, unit.position.y);

        if (view.bulletInfo.type === 11 && unit.openedAt !== null) {
            this._renderGravitationPulse(unit, view, screenPos);
            return;
        }

        const { baseWidth: w, baseHeight: h } = view;
        const altitudeOffset = Math.max(0, unit.altitude - BULLET_HEIGHT) * this.scale;   // sea level draws flat

        view.element.style.left = `${screenPos.x - w / 2}px`;
        view.element.style.top = `${screenPos.y - h / 2 - altitudeOffset}px`;

        if (view.bulletInfo.extra_param?.dontRotate !== true) {
            // Rising and falling moves a shell on screen as well.
            const visualAngle = -Math.atan2(unit.speed.y + unit.verticalSpeed, unit.speed.x) * 180 / Math.PI;
            view.element.style.transform = `rotate(${visualAngle}deg)`;
        }

        if (altitudeOffset > 1) {
            if (!view.shadowEl) {
                view.shadowEl = document.createElement('div');
                view.shadowEl.className = 'bullet-shadow';
                this.container.appendChild(view.shadowEl);
            }
            const shadowScale = Math.max(0.3, 1 - unit.altitude * 0.05);
            Object.assign(view.shadowEl.style, {
                left: `${screenPos.x - (w * shadowScale) / 2}px`,
                top: `${screenPos.y - 1}px`,
                width: `${w * shadowScale}px`,
                height: '2px',
                opacity: `${shadowScale * 0.5}`,
            });
        }
    }

    _renderGravitationPulse(unit, view, screenPos) {
        const { bulletInfo } = view;
        const alertDuration = bulletInfo.extra_param?.alert_duration ?? 0.1;
        const hitInterval = bulletInfo.hit_type?.interval ?? 0.2;
        const elapsed = unit.timeElapsed - unit.openedAt;
        const inAlert = elapsed < alertDuration;

        view.element.classList.add('gravitation-bullet');
        if (!inAlert) {
            view.element.classList.add('gravitation-active');
        }

        const baseSize = (bulletInfo.hit_type?.range ?? 12) * this.scale;
        const pulsePhase = (elapsed % hitInterval) / hitInterval;
        const pulseScale = inAlert
            ? 1.0 - (elapsed / alertDuration) * 0.4
            : 0.8 + pulsePhase * 0.2;
        const size = baseSize * pulseScale;

        Object.assign(view.element.style, {
            width: `${size}px`,
            height: `${size}px`,
            left: `${screenPos.x - size / 2}px`,
            top: `${screenPos.y - size / 2}px`,
            borderRadius: '50%',
        });
    }

    _renderWorld() {
        for (const [unit, view] of this._worldViews) {
            if (unit.reachDestFlag) {
                view.element.remove();
                if (view.shadowEl) view.shadowEl.remove();
                this._worldViews.delete(unit);
                continue;
            }
            this._renderWorldBullet(unit);
        }
        this._renderWeaponDrivers();
    }

    _ensureWorldLoop() {
        if (this._worldLoopId !== null) return;
        this._worldLastTime = performance.now();
        this._worldAccumulatorMs = 0;

        const loop = () => {
            const now = performance.now();
            const realMs = Math.max(now - this._worldLastTime, 0);
            this._worldLastTime = now;

            this._worldAccumulatorMs += realMs * this.gSpeed;
            const { ticks, remainder } = drainAccumulator(this._worldAccumulatorMs);
            this._worldAccumulatorMs = remainder;
            for (let i = 0; i < ticks; i++) this.world.step();

            this._renderWorld();

            // A weapon driver or a waiting shot ticks with no bullets present, so the loop runs until all
            // three lists are empty.
            if (this.world.bullets.length === 0 && this.world.weapons.length === 0 && this.world.pending.length === 0) {
                this._worldLoopId = null;
                return;
            }
            this._worldLoopId = requestAnimationFrame(loop);
        };
        this._worldLoopId = requestAnimationFrame(loop);
    }

    clearAllBullets() {
        this.world.clear();
        for (const view of this._worldViews.values()) {
            view.element.remove();
            if (view.shadowEl) view.shadowEl.remove();
        }
        this._worldViews.clear();
        // Weapon-driver views aren't culled by the loop once it stops, so drop
        // their beam/column elements here too (else orphan DOM survives a clear).
        for (const view of this._worldWeaponViews.values()) {
            for (const el of view.beamEls.values()) el.remove();
            for (const el of view.columnEls.values()) el.remove();
        }
        this._worldWeaponViews.clear();
        if (this._worldLoopId !== null) {
            cancelAnimationFrame(this._worldLoopId);
            this._worldLoopId = null;
        }
    }

    destroy() {
        window.removeEventListener('resize', this._resizeHandler);
        this.clearAllBullets();
    }
}
