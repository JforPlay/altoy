// Also used by dev/barrage-audit (the full comparison with the game's Lua).

const el = new Proxy(function () {}, {
    get: (t, k) => k === Symbol.toPrimitive ? () => 0
        : /^(offset|client)Width$/.test(k) ? 1000 : /^(offset|client)Height$/.test(k) ? 275 : el,
    set: () => true, apply: () => el, construct: () => el,
});
const node = () => ({ style: {}, classList: { add() {}, toggle() {} }, remove() {}, appendChild() {} });

/** Ages (ticks) at which a shell's position is recorded. */
export const SAMPLE = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233];
const MAX_TICKS = 450;
export const ENEMY = { x: 15, y: 72 };

/**
 * @param {object} data  { weapons, barrages, bullets } keyed by id
 * @returns {(c: {w, aim, emitter?, plane?, mounted?, buffTime?, hx, hz}) => { shells, drawing, beams }}
 *   drawing = shells whose picture did not point where it moved on screen
 *   beams = every beam and space-laser column, once per tick, with the style it was drawn with
 */
export async function createHarness({ weapons, barrages, bullets, random, everyTick = false, edges = true }) {
    Math.random = () => random;
    Object.assign(globalThis, {
        document: { createElement: node, querySelectorAll: () => [], getElementById: () => el, addEventListener() {}, body: el },
        window: globalThis, addEventListener() {}, removeEventListener() {},
        requestAnimationFrame: () => 1, cancelAnimationFrame() {}, localStorage: { getItem: () => null, setItem() {} },
    });
    const { createWeaponSim } = await import('../../public/js/simulators/sim.weapon.controller.js');
    const { firePlaneWeapon } = await import('../../public/js/simulators/sim.weapon.fire.js');
    const sim = createWeaponSim({ container: el, entities: {}, visualLog: null });
    const { simEngine, data } = sim;
    const engine = simEngine.bulletEngine, world = engine.world;
    simEngine.setData(barrages, bullets);
    data.allWeaponData = weapons;
    data.ensureSkillWeaponsLoaded = async () => {};
    data.getSkillName = () => '';
    simEngine.logToScreen = () => {};
    engine.container = { ...node(), offsetWidth: 1000, offsetHeight: 275 };
    engine.scale = 5;
    if (!edges) world.bounds = null;
    engine._ensureWorldLoop = () => {};
    let c, shells, beams, bullet, tick;
    simEngine.getEntityGamePos = () => ({ x: c.hx, y: c.hz });
    simEngine.getEntityGameCoords = () => ({ ...ENEMY });
    data.getSkillById = () => ({ position: '후열' });
    data.getWeaponIdsFromSkill = () => [{ weaponId: String(c.w), delay: 0, targetChoise: c.aim ? 'TargetHarmNearest' : null, emitter: c.emitter ?? undefined, mounted: !!c.mounted, buffTime: c.buffTime }];
    const create = engine.createBullet.bind(engine);
    engine.createBullet = (o) => { bullet = String(o.bulletInfo.id); return create(o); };
    for (const name of ['spawnBullet', 'spawnBomb']) {
        const spawn = world[name].bind(world);
        world[name] = (o) => {
            const id = bullet;
            const u = spawn(o);
            if (!u) throw new Error(`shell ${id} rejected`);
            shells.push({ u, bullet: id, tick, x: u.position.x, z: u.position.y, y: u.altitude, angle: u.yAngle,
                vx: u.speed.x, vz: u.speed.y, vy: u.verticalSpeed, path: new Map(), stop: -1 });
            return u;
        };
    }

    return async (next) => {
        c = next; shells = []; beams = []; tick = 0;
        const drawing = new Set();
        engine.clearAllBullets();
        if (c.plane) firePlaneWeapon(simEngine, data.getWeaponById(String(c.w)), () => ({ x: c.hx, y: c.hz }));
        else await sim.fireSkill('x', '1');
        const at = (s) => { const v = engine._worldViews.get(s.u); return v && drawnAt(v.element.style); };
        for (; tick <= MAX_TICKS && (world.bullets.length || world.pending.length || world.weapons.length); ) {
            const before = new Map(world.bullets.map((u) => [u, at({ u })]));
            tick++;
            world.step();
            const alive = new Set(world.bullets);
            engine._renderWorld();
            for (const [unit, view] of engine._worldWeaponViews) {
                unit.getBeams?.().forEach((b, i) => beams.push({ tick, i, ...b, style: { ...view.beamEls.get(i).style } }));
                unit.getColumns?.().forEach((b, i) => beams.push({ tick, i, ...b, style: { ...view.columnEls.get(i).style } }));
            }
            for (const s of shells) {
                if (s.stop >= 0 || s.tick === tick) continue;
                if (!alive.has(s.u) || s.u.openedAt != null) {   // the game's shell ends where its vortex opens
                    s.stop = tick; continue; }
                if (everyTick || SAMPLE.includes(tick - s.tick)) s.path.set(tick - s.tick, [s.u.position.x, s.u.position.y, s.u.altitude]);
                const a = before.get(s.u), b = at(s);
                // Below sea level the picture stays on the water; an open vortex and a dontRotate shell do not turn.
                if (a && b && s.u.altitude >= 1 && b.rotate != null) {
                    const dx = b.x - a.x, dy = b.y - a.y;
                    const off = Math.abs(((Math.atan2(dy, dx) * 180 / Math.PI - b.rotate) % 360 + 540) % 360 - 180);
                    if (Math.hypot(dx, dy) > 0.05 && off > 1) drawing.add(s.bullet);
                }
            }
        }
        return { shells, drawing: [...drawing], beams };
    };

    function drawnAt(style) {
        const px = (v) => parseFloat(v);
        return {
            x: px(style.left) + px(style.width) / 2, y: px(style.top) + px(style.height) / 2,
            rotate: /rotate\((.*?)deg\)/.exec(style.transform)?.[1] ?? null,
        };
    }
}

/** One line of the game side's output, from the bullet id on. */
export function parseShell(line) {
    const [bullet, tick, x, z, y, angle, vx, vz, vy, stop, why, path] = line.split('|');
    return { bullet, tick: +tick, x: +x, z: +z, y: +y, angle: +angle, vx: +vx, vz: +vz, vy: +vy, stop: +stop, why,
        path: new Map((path || '').split(';').filter(Boolean).map((s) => { const [k, v] = s.split(':'); return [+k, v.split(',').map(Number)]; })) };
}

const near = (a, b, e) => Math.abs(a - b) <= e;

/**
 * Pairs by same bullet, closest launch. Shells the game resolves on the spot ('direct') have no flight to
 * compare.
 */
export function compareShells(game, ours) {
    const flying = game.filter((s) => s.why !== 'direct');
    const left = [...ours];
    const kinds = new Set(), pairs = [];
    if (flying.length !== ours.length) kinds.add('shell count');
    for (const s of flying) {
        const cost = (o) => Math.abs(o.x - s.x) + Math.abs(o.z - s.z) + Math.abs(o.vx - s.vx) * 20 + Math.abs(o.vz - s.vz) * 20 + Math.abs(o.tick - s.tick) * 0.05;
        let best = null;
        for (const o of left) if (o.bullet === s.bullet && (!best || cost(o) < cost(best))) best = o;
        if (!best) { kinds.add('missing shell'); continue; }
        left.splice(left.indexOf(best), 1);
        const diff = [];
        if (!near(best.tick, s.tick, 1)) diff.push('time');
        if (!near(best.x, s.x, 0.02) || !near(best.z, s.z, 0.02) || !near(best.y, s.y, 0.02)) diff.push('start');
        if (!near(best.vx, s.vx, 0.02) || !near(best.vz, s.vz, 0.02) || !near(best.vy, s.vy, 0.005)) diff.push('launch');
        if (!diff.length) for (const [age, p] of s.path) {
            const q = best.path.get(age);
            if (q && p.some((v, i) => !near(v, q[i], 0.1))) { diff.push('path'); break; }
        }
        if (s.stop >= 0 && !near(best.stop - best.tick, s.stop - s.tick, 1)) diff.push('lifetime');
        diff.forEach((d) => kinds.add(d));
        pairs.push([s, best, diff]);
    }
    return { kinds, pairs };
}
