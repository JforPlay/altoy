/**
 * sim.engine.bullet.js
 * Low-level bullet engine: coordinate transforms, bullet DOM creation,
 * per-frame physics dispatch, and rendering for all bullet types.
 * Part of the simulators shared engine (common → bullet + aircraft + oceanbg).
 *
 * The physics core (physics/) is the sole bullet pipeline; BattleConfig game
 * constants (bullet-speed convert, bomb-detonate height, …) live in
 * physics/constants.js.
 */

import { World } from './physics/world.js';
import { drainAccumulator } from './physics/accumulator.js';
import { launchGeometry } from './physics/launch.js';
import { BULLET_HEIGHT } from './physics/constants.js';
import { airdropExplodeBase } from './sim.weapon.stats.js';

// Bullet type → CSS placeholder class. Keys are game BattleConst.BulletType.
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
        // Pure playback-speed multiplier: 1.0 = real game time. Only use is
        // scaling real elapsed ms in the world-loop accumulator. Use ?? so
        // an explicit 0 (pause) is preserved rather than coerced to the default.
        this.gSpeed = options.gSpeed ?? 1.0;

        this.allBarrages = {};
        this.allBullets = {};

        // --- Physics core (the sole bullet pipeline as of Phase 5b) ---
        // The pure fixed-timestep core (physics/) runs EVERY bullet through one
        // shared 30 fps loop (world.step). The legacy per-bullet rAF path was
        // deleted in Phase 5b. See dev/active/2026-05-17-weapon-physics-rework.md.
        this.world = new World();
        this.world.onEmit = (spec) => this.launchShell(spec);
        // The game's margins around the field (battledataproxy.lua).
        const { minX, maxX, minY, maxY } = this.gameCoords.totalArea;
        this.world.bounds = { l: minX - 10, r: maxX + 10, u: maxY + 3, uv: maxY + 30, d: minY - 10 };
        this._worldViews = new Map();   // BulletUnit -> { element, bulletInfo, baseWidth, baseHeight }
        // Weapon-driver (beam type 24 / space-laser type 28) DOM views:
        // unit -> { beamEls: Map<i, el>, columnEls: Map<i, el> }.
        this._worldWeaponViews = new Map();
        this._worldLoopId = null;       // rAF id of the shared loop, null when idle
        this._worldAccumulatorMs = 0;   // unspent real time carried between frames
        this._worldLastTime = 0;        // performance.now() of the previous loop frame

        this.perspective = {
            enabled: false,
            minScale: 0.8,
            maxScale: 1.1,
            depthBlur: false
        };

        this.updateScale();
        this._resizeHandler = () => this.updateScale();
        window.addEventListener('resize', this._resizeHandler);
    }

    // ===== Data =====

    setData(allBarrages, allBullets) {
        this.allBarrages = allBarrages;
        this.allBullets = allBullets;
    }

    // ===== Coordinate Transforms =====

    updateScale() {
        const gameWidth = this.gameCoords.totalArea.maxX - this.gameCoords.totalArea.minX;
        this.scale = this.container.offsetWidth / gameWidth;
    }

    gameToScreen(gameX, gameY) {
        const screenX = (gameX - this.gameCoords.totalArea.minX) * this.scale;
        const screenY = (this.gameCoords.totalArea.maxY - gameY) * this.scale;

        let depthScale = 1.0;
        let blur = 0;

        if (this.perspective.enabled) {
            const relativeY = gameY - this.gameCoords.totalArea.minY;
            const maxDepth = this.gameCoords.totalArea.maxY - this.gameCoords.totalArea.minY;
            const depthFactor = Math.max(0, Math.min(1, relativeY / maxDepth));

            depthScale = this.perspective.minScale +
                (this.perspective.maxScale - this.perspective.minScale) * depthFactor;

            if (this.perspective.depthBlur) {
                blur = (1 - depthFactor) * 1.5;
            }
        }

        return {
            x: screenX,
            y: screenY,
            scale: depthScale,
            depth: gameY,
            blur: blur
        };
    }

    screenToGame(screenX, screenY) {
        const gameX = (screenX / this.scale) + this.gameCoords.totalArea.minX;
        const gameY = this.gameCoords.totalArea.maxY - (screenY / this.scale);

        return { x: gameX, y: gameY };
    }

    // ===== Bullet Creation & Animation =====

    /** Run `fn` after `delay` game seconds (follows the speed buttons and the pause). */
    schedule(delay, fn) {
        this.world.schedule(delay, fn);
        this._ensureWorldLoop();
    }

    /**
     * Launch one shell of a barrage, from a ship, a plane or a splitting shell. Positions
     * are game coords.
     *
     * @param {object} s
     * @param {{x,y}} s.from  @param {number} s.altitude  where it leaves
     * @param {{x,y}} s.offset  @param {boolean} s.offsetPriority  @param {number} s.barrageAngle  the pattern's share
     * @param {{x,y}|null} s.target   aim here, or fire along s.baseAngle
     * @param {{x,y}|null} s.explodeAt  where a bomb or a lobbed shell comes down
     * @param {{x,y}|null} s.homing   what a tracking shell looks for
     * @param {{host: {x,y}, range: number}} s.source  the ship and its weapon range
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
     * A bomb's landing spot: the enemy, a fixed point, or the ship's weapon range straight
     * ahead, then its scatter (battlebombbulletunit.lua SetTemplateData / SetExplodePosition).
     * `accuracy` narrows the scatter with a buff the sim does not have.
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
     * Put one shell into the physics core and build its DOM element. startX / startY are
     * SCREEN coords, every other position game coords. Without an explodePos a bomb lands on
     * enemyTarget. Returns the element, or undefined when the input is not finite.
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
                // `acceleration` picks how it steers, `target` is what it homes on or circles.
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
        const spawnScreen = this.gameToScreen(unit.position.x, unit.position.y);
        Object.assign(element.style, {
            width: `${baseWidth}px`,
            height: `${baseHeight}px`,
            opacity: 0.85,
            zIndex: Math.floor(spawnScreen.depth * 0.1) + 5,
        });
        this.container.appendChild(element);

        this._worldViews.set(unit, { element, bulletInfo, baseWidth, baseHeight, shadowEl: null });
        this._renderWorldBullet(unit);
        this._ensureWorldLoop();
        return element;
    }

    // ===== Physics-Core Render Path =====

    /**
     * Build the DOM element for a physics-core bullet: the base `bullet`
     * class, the skin modle_ID class, and the bullet-type class so a bullet
     * keeps its type styling. Size and position are set by the caller.
     */
    _createBulletElement(bulletInfo) {
        const element = document.createElement('div');
        element.className = 'bullet';
        if (bulletInfo.modle_ID) element.classList.add(bulletInfo.modle_ID);
        const typeClass = BULLET_TYPE_CLASSES[bulletInfo.type];
        if (typeClass) element.classList.add(typeClass);
        return element;
    }

    /**
     * Spawn a weapon-driver (beam type 24 / space-laser type 28) into the physics
     * core and start the shared world loop so it ticks. Registers a view entry so
     * _renderWeaponDrivers draws the driver's geometry each frame (beam lines /
     * space-laser columns). Both types are 0-reached in current data, so this
     * renders nothing in normal use — it completes the deferred Phase 4b renderer.
     * Returns the unit, or null if the core rejected it (unresolved type /
     * non-finite host).
     */
    spawnWeaponDriver(opts) {
        const unit = this.world.spawnWeapon(opts);
        if (!unit) return null;
        this._worldWeaponViews.set(unit, { beamEls: new Map(), columnEls: new Map() });
        this._ensureWorldLoop();
        return unit;
    }

    /**
     * Render every live weapon-driver (beam type 24 / space-laser type 28) from
     * its geometry getters, and cull drivers that have left world.weapons (i.e.
     * finished). Beams: one rotated line per getBeams() entry. Space-laser:
     * one column per getColumns() entry, styled by stage (alert/attack).
     */
    _renderWeaponDrivers() {
        const world = this.world;
        if (!world) return;
        const live = new Set(world.weapons);

        // Cull drivers no longer live.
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

    /** Draw/refresh one line per live beam; remove stale ones. */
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

    /** Draw/refresh one column per live space-laser column; remove stale ones. */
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

    /**
     * Draw one physics unit to its DOM element. The transform faces the
     * velocity vector unless extra_param.dontRotate. A unit with altitude
     * (a bomb) is lifted up the screen and casts a ground shadow — both
     * inert for a straight bullet, whose altitude never leaves 0. zIndex is
     * fixed at spawn and only refreshed here when perspective is on.
     */
    _renderWorldBullet(unit) {
        const view = this._worldViews.get(unit);
        if (!view) return;

        const screenPos = this.gameToScreen(unit.position.x, unit.position.y);

        // An open vortex is drawn by the pulse helper, which sets size and position itself.
        if (view.bulletInfo.type === 11 && unit.openedAt !== null) {
            this._renderGravitationPulse(unit, view, screenPos);
            return;
        }

        const w = view.baseWidth * screenPos.scale;
        const h = view.baseHeight * screenPos.scale;
        const altitudeOffset = Math.max(0, unit.altitude - BULLET_HEIGHT) * this.scale;   // sea level draws flat

        view.element.style.left = `${screenPos.x - w / 2}px`;
        view.element.style.top = `${screenPos.y - h / 2 - altitudeOffset}px`;

        if (view.bulletInfo.extra_param?.dontRotate === true) {
            view.element.style.transform = `scale(${screenPos.scale})`;
        } else {
            // Game y points up, screen y points down (gameToScreen), so the angle flips too.
            // Rising and falling moves a shell on screen as well.
            const visualAngle = -Math.atan2(unit.speed.y + unit.verticalSpeed, unit.speed.x) * 180 / Math.PI;
            view.element.style.transform = `rotate(${visualAngle}deg) scale(${screenPos.scale})`;
        }

        if (this.perspective.enabled) {
            view.element.style.filter = screenPos.blur > 0 ? `blur(${screenPos.blur}px)` : 'none';
            view.element.style.zIndex = Math.floor(screenPos.depth * 0.1) + 5;
        }

        // Ground shadow while a bomb is airborne.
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

    /**
     * Draw an open vortex (type 11): a short alert ring drawing inward, then the whirlpool,
     * pulsing once per damage interval. hit_type.range is its full width in the game.
     */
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
        // The alert ring draws inward, as the whirlpool pulls things to its centre.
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

    /**
     * Render every live physics unit and reap finished ones. A unit the core
     * has culled (reachDestFlag) has its element removed.
     */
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

    /**
     * Start the shared world loop if it is not already running. One rAF loop
     * drives every live bullet: it converts elapsed real time (scaled by
     * gSpeed playback speed) into whole 1/30 s ticks, steps the core, renders,
     * and stops itself when no live bullets remain (no rAF runs while idle).
     */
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

            // Invariant: _renderWorld (just above) drains every culled unit
            // from _worldViews each frame, so when world.bullets is empty the
            // view map is empty too — the loop can safely stop.
            // A weapon-driver (no view) ticks via world.step() with no bullets
            // present, so keep the loop alive while either list is non-empty, or while
            // a shot is still waiting for its moment.
            if (this.world.bullets.length === 0 && this.world.weapons.length === 0 && this.world.pending.length === 0) {
                this._worldLoopId = null;   // idle — stop until the next spawn
                return;
            }
            this._worldLoopId = requestAnimationFrame(loop);
        };
        this._worldLoopId = requestAnimationFrame(loop);
    }

    // ===== Cleanup =====

    clearAllBullets() {
        // Drop every unit, remove its element + shadow, stop the loop.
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
