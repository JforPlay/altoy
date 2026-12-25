export function clearLineEffects(ctx) {
    const container = ctx.elements.viewerContainer;
    if (container) {
        clearTimeout(ctx._shakeTimer);
        container.classList.remove('shake');
        container.style.removeProperty('--shake-x');
        container.style.removeProperty('--shake-y');
        container.style.removeProperty('--shake-duration');
        container.style.removeProperty('--shake-iterations');
    }
    const dbox = ctx.elements.dialogueBox;
    if (dbox) {
        clearTimeout(ctx._dialogShakeTimer);
        dbox.classList.remove('dialog-shake');
        dbox.style.removeProperty('--dialog-shake-x');
        dbox.style.removeProperty('--dialog-shake-duration');
        dbox.style.removeProperty('--dialog-shake-iterations');
    }
    _clearPaintingShake(ctx);
    if (ctx._flashNAnims) {
        ctx._flashNAnims.forEach(a => { try { a.cancel(); } catch (_) {} });
        ctx._flashNAnims = null;
    }
    if (ctx._flashNTimers) {
        ctx._flashNTimers.forEach(clearTimeout);
        ctx._flashNTimers = null;
    }
    if (ctx._flashNOverlay) ctx._flashNOverlay.style.opacity = '0';
    // Cancels a pending delayed SFX only; one already playing finishes on its own.
    if (ctx._sfxTimer) { clearTimeout(ctx._sfxTimer); ctx._sfxTimer = null; }
}

/**
 * line.shakeTime is in seconds (the game loops a Unity animation that long). `line.shake` is NOT a screen
 * shake but a painting shake: handleLinePaintingShake (storymgr.lua:991-994).
 */
export function handleLineShake(ctx, line) {
    const container = ctx.elements.viewerContainer;
    if (!container) return;

    clearTimeout(ctx._shakeTimer);
    container.classList.remove('shake');
    container.style.removeProperty('--shake-x');
    container.style.removeProperty('--shake-y');
    container.style.removeProperty('--shake-duration');
    container.style.removeProperty('--shake-iterations');

    if (!Number.isFinite(line.shakeTime) || line.shakeTime <= 0) return;

    const perCycleMs = 520;
    const number = Math.max(1, Math.round(line.shakeTime * 1000 / perCycleMs));
    const ampX = ctx.SHAKE_DEFAULT_X_PX;
    const totalMs = Math.min(ctx.SHAKE_MAX_TOTAL_MS, perCycleMs * number);

    container.style.setProperty('--shake-x', `${ampX}px`);
    container.style.setProperty('--shake-y', '0px');
    container.style.setProperty('--shake-duration', `${perCycleMs}ms`);
    container.style.setProperty('--shake-iterations', String(number));
    container.classList.add('shake');

    ctx._shakeTimer = setTimeout(() => {
        container.classList.remove('shake');
        container.style.removeProperty('--shake-x');
        container.style.removeProperty('--shake-y');
        container.style.removeProperty('--shake-duration');
        container.style.removeProperty('--shake-iterations');
    }, totalMs + 20);
}

/**
 * dialogShake { number, speed, x, delay? }: speed is SECONDS per cycle (unlike line.shake.speed), delay in
 * seconds, x in px.
 * Game: TweenMovex(dialogueWin, x, origX, speed, delay, number), dialoguestoryplayer.lua:303.
 */
export function handleLineDialogShake(ctx, line) {
    const dbox = ctx.elements.dialogueBox;
    if (!dbox) return;

    clearTimeout(ctx._dialogShakeTimer);
    dbox.classList.remove('dialog-shake');
    dbox.style.removeProperty('--dialog-shake-x');
    dbox.style.removeProperty('--dialog-shake-duration');
    dbox.style.removeProperty('--dialog-shake-iterations');

    const s = line.dialogShake;
    if (!s || typeof s !== 'object') return;

    const number = Math.max(1, parseInt(s.number, 10) || 1);
    const speedSec = Number.isFinite(s.speed) && s.speed > 0 ? s.speed : 0.1;
    const ampX = Number.isFinite(s.x) ? s.x : 10;
    const delayMs = Math.max(0, (s.delay || 0) * 1000);
    const perCycleMs = Math.max(40, speedSec * 1000);
    const totalMs = perCycleMs * number;

    const start = () => {
        dbox.style.setProperty('--dialog-shake-x', `${ampX}px`);
        dbox.style.setProperty('--dialog-shake-duration', `${perCycleMs}ms`);
        dbox.style.setProperty('--dialog-shake-iterations', String(number));
        // Force a reflow so re-adding the class restarts the animation
        // even if the previous run hadn't fully ended yet.
        void dbox.offsetHeight;
        dbox.classList.add('dialog-shake');
        ctx._dialogShakeTimer = setTimeout(() => {
            dbox.classList.remove('dialog-shake');
            dbox.style.removeProperty('--dialog-shake-x');
            dbox.style.removeProperty('--dialog-shake-duration');
            dbox.style.removeProperty('--dialog-shake-iterations');
        }, totalMs + 20);
    };

    if (delayMs > 0) {
        ctx._dialogShakeTimer = setTimeout(start, delayMs);
    } else {
        start();
    }
}

export function handleLinePaintingShake(ctx, line) {
    _clearPaintingShake(ctx);

    // line.shake { number, speed, x?, y? } (storymgr.lua:991-994): speed is a divisor, 1/speed seconds per
    // tween.
    // line.action[] type "shake" { x, y, dur, number, delay } (storymgr.lua:1002-1003): dur is seconds.
    // Both: x defaults to 0, y to 10 (game px).
    let ampX, ampY, perCycleMs, number, delayMs;

    const actionShake = Array.isArray(line.action)
        ? line.action.find(a => a && a.type === 'shake')
        : null;
    const lineShake = (line.shake && typeof line.shake === 'object') ? line.shake : null;

    if (!actionShake && !lineShake) return;

    // Game paintings are much larger than this layer; ~15% is noticeable without being jarring.
    const scale = 0.15;

    if (actionShake) {
        number = Math.max(1, parseInt(actionShake.number, 10) || 2);
        const dur = Number.isFinite(actionShake.dur) && actionShake.dur > 0 ? actionShake.dur : 0.15;
        delayMs = Math.max(0, (actionShake.delay || 0) * 1000);
        ampX = (Number.isFinite(actionShake.x) ? actionShake.x : 0) * scale;
        ampY = (Number.isFinite(actionShake.y) ? actionShake.y : 10) * scale;
        perCycleMs = Math.max(40, dur * 1000);
    } else {
        number = Math.max(1, parseInt(lineShake.number, 10) || 1);
        const speed = Number.isFinite(lineShake.speed) && lineShake.speed > 0 ? lineShake.speed : 1;
        delayMs = 0;
        ampX = (Number.isFinite(lineShake.x) ? lineShake.x : 0) * scale;
        ampY = (Number.isFinite(lineShake.y) ? lineShake.y : 10) * scale;
        perCycleMs = Math.max(40, (1 / speed) * 1000);
    }

    const side = line.side !== undefined ? line.side : 0;
    const paintingInfo = ctx.paintingsBySide.get(side);
    if (!paintingInfo?.element) return;

    const el = paintingInfo.element;
    const totalMs = perCycleMs * number;

    const start = () => {
        el.style.setProperty('--painting-shake-x', `${ampX}px`);
        el.style.setProperty('--painting-shake-y', `${ampY}px`);
        el.style.setProperty('--painting-shake-duration', `${perCycleMs}ms`);
        el.style.setProperty('--painting-shake-iterations', String(number));
        void el.offsetHeight;
        el.classList.add('painting-shake');
        ctx._paintingShakeTimer = setTimeout(() => {
            _clearPaintingShake(ctx);
        }, totalMs + 20);
    };

    ctx._paintingShakeEl = el;
    if (delayMs > 0) {
        ctx._paintingShakeTimer = setTimeout(start, delayMs);
    } else {
        start();
    }
}

function _clearPaintingShake(ctx) {
    clearTimeout(ctx._paintingShakeTimer);
    ctx._paintingShakeTimer = null;
    const el = ctx._paintingShakeEl;
    if (el) {
        el.classList.remove('painting-shake');
        el.style.removeProperty('--painting-shake-x');
        el.style.removeProperty('--painting-shake-y');
        el.style.removeProperty('--painting-shake-duration');
        el.style.removeProperty('--painting-shake-iterations');
        ctx._paintingShakeEl = null;
    }
}

/**
 * flashN { alpha: [[from, to, dur, delay?], ...], color: [r,g,b] or [r,g,b,a] in 0..1 }. Times in seconds; a
 * phase's delay counts from t=0, not from the previous phase.
 */
export function handleLineFlashN(ctx, line) {
    if (ctx._flashNAnims) {
        ctx._flashNAnims.forEach(a => { try { a.cancel(); } catch (_) {} });
        ctx._flashNAnims = null;
    }
    if (ctx._flashNTimers) {
        ctx._flashNTimers.forEach(clearTimeout);
        ctx._flashNTimers = null;
    }

    const fn = line.flashN;
    if (!fn || !Array.isArray(fn.alpha) || fn.alpha.length === 0) {
        if (ctx._flashNOverlay) ctx._flashNOverlay.style.opacity = '0';
        return;
    }

    const overlay = _ensureFlashNOverlay(ctx);
    const c = Array.isArray(fn.color) ? fn.color : [1, 1, 1];
    const r = Math.round((c[0] ?? 1) * 255);
    const g = Math.round((c[1] ?? 1) * 255);
    const b = Math.round((c[2] ?? 1) * 255);
    const a = c[3] != null ? c[3] : 1;
    overlay.style.backgroundColor = `rgba(${r}, ${g}, ${b}, ${a})`;

    ctx._flashNAnims = [];
    ctx._flashNTimers = [];
    const lineDelay = Math.max(0, (fn.delay || 0) * 1000);

    let maxEndMs = 0;
    fn.alpha.forEach((phase) => {
        if (!Array.isArray(phase) || phase.length < 3) return;
        const [from, to, durSec, delaySec] = phase;
        const durMs = Math.max(0, (durSec || 0) * 1000);
        const startMs = lineDelay + Math.max(0, (delaySec || 0) * 1000);
        if (durMs === 0) return;
        if (startMs + durMs > maxEndMs) maxEndMs = startMs + durMs;

        const startTimer = setTimeout(() => {
            overlay.style.opacity = String(from);
            const anim = overlay.animate(
                [{ opacity: from }, { opacity: to }],
                { duration: durMs, easing: 'ease-in-out', fill: 'forwards' }
            );
            ctx._flashNAnims?.push(anim);
            anim.onfinish = () => { overlay.style.opacity = String(to); };
        }, startMs);
        ctx._flashNTimers.push(startTimer);
    });

    if (maxEndMs > ctx.FLASH_MAX_TOTAL_MS) maxEndMs = ctx.FLASH_MAX_TOTAL_MS;
    const cleanupTimer = setTimeout(() => {
        overlay.style.opacity = '0';
    }, maxEndMs + 50);
    ctx._flashNTimers.push(cleanupTimer);
}

function _ensureFlashNOverlay(ctx) {
    if (ctx._flashNOverlay) return ctx._flashNOverlay;
    const el = document.createElement('div');
    el.className = 'story-flashn-overlay';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    ctx._flashNOverlay = el;
    return el;
}

/**
 * FMOD `event:/...` paths are event IDs compiled into the game's audio bank; they cannot be loaded as web
 * audio.
 */
export function handleLineSoundEffect(ctx, line) {
    if (ctx._sfxTimer) { clearTimeout(ctx._sfxTimer); ctx._sfxTimer = null; }
    const sfxId = line.soundeffect;
    if (!sfxId || typeof sfxId !== 'string') return;
    if (sfxId.startsWith('event:/')) return;
    const delayMs = Math.max(0, (line.seDelay || 0) * 1000);
    if (delayMs === 0) {
        ctx.playSfx(sfxId);
    } else {
        ctx._sfxTimer = setTimeout(() => {
            ctx._sfxTimer = null;
            ctx.playSfx(sfxId);
        }, delayMs);
    }
}

export function clearFlashOverlay(ctx) {
    if (ctx._flashAnims) {
        ctx._flashAnims.forEach(a => { try { a.cancel(); } catch (_) {} });
        ctx._flashAnims = null;
    }
    if (ctx._flashTimers) {
        ctx._flashTimers.forEach(clearTimeout);
        ctx._flashTimers = null;
    }
    if (ctx._flashOverlay) ctx._flashOverlay.style.opacity = '0';
}

/**
 * The game reads the NEXT step's flashout and covers the OLD scene with it, swaps the content behind, then
 * the step's flashin reveals (storyplayer.lua Play :323-360). Played after the render it reads as a spurious
 * extra blackout.
 * Returns the cover's ms; the CALLER owns the timer so back-nav and jumps can cancel it.
 */
export function playFlashoutCover(ctx, line) {
    const spec = line && line.flashout;
    if (!spec) return 0;

    clearFlashOverlay(ctx);
    const overlay = _ensureFlashOverlay(ctx);
    ctx._flashAnims = [];
    ctx._flashTimers = [];

    const a = Array.isArray(spec.alpha) ? spec.alpha : [0, 1];
    const durMs = Math.max(0, (spec.dur || 0.5) * 1000);
    overlay.style.backgroundColor = spec.black ? 'rgb(0,0,0)' : 'rgb(255,255,255)';
    overlay.style.opacity = String(a[0]);
    if (durMs === 0) {
        overlay.style.opacity = String(a[1]);
        return 0;
    }
    const anim = overlay.animate(
        [{ opacity: a[0] }, { opacity: a[1] }],
        { duration: durMs, easing: 'linear', fill: 'forwards' }
    );
    ctx._flashAnims.push(anim);
    anim.onfinish = () => { overlay.style.opacity = String(a[1]); };
    return durMs;
}

/**
 * Lua StartBlinkAnimation (storyplayer.lua:1484-1515): `number` cycles, each alpha[0]→alpha[1] over dur/2,
 * hold `wait` seconds, back to alpha[0] over dur/2; `delay` offsets the whole sequence. Returned times are in
 * ms.
 */
export function buildBlinkPlan(spec) {
    if (!spec || typeof spec !== 'object') return [];
    const a = Array.isArray(spec.alpha) ? spec.alpha : [0, 1];
    const number = Math.max(1, parseInt(spec.number, 10) || 1);
    const halfMs = Math.max(0, ((spec.dur || 0.5) * 1000) / 2);
    const waitMs = Math.max(0, (spec.wait || 0) * 1000);
    const phases = [];
    let at = Math.max(0, (spec.delay || 0) * 1000);
    for (let i = 0; i < number; i++) {
        phases.push({ at, from: a[0], to: a[1], dur: halfMs });
        at += halfMs + waitMs;
        phases.push({ at, from: a[1], to: a[0], dur: halfMs });
        at += halfMs;
    }
    return phases;
}

/**
 * `flashin` pins the curtain at alpha[0] at once, even during its `delay` (storyplayer.lua:1085-1091): that
 * holds a flashout cover up while the scene settles. `flash` is the Lua blink (storystep.lua:17), white
 * unless `black`.
 * With neither, the overlay hard-cuts to transparent (the game's per-step Reset, :1373).
 */
export function handleLineFlash(ctx, line) {
    if (ctx._flashAnims) {
        ctx._flashAnims.forEach(a => { try { a.cancel(); } catch (_) {} });
        ctx._flashAnims = null;
    }
    if (ctx._flashTimers) {
        ctx._flashTimers.forEach(clearTimeout);
        ctx._flashTimers = null;
    }

    const flashin = line.flashin;
    const blink = line.flash;

    if (!flashin && !blink) {
        if (ctx._flashOverlay) ctx._flashOverlay.style.opacity = '0';
        return;
    }

    const overlay = _ensureFlashOverlay(ctx);
    ctx._flashAnims = [];
    ctx._flashTimers = [];

    if (flashin) {
        const a = Array.isArray(flashin.alpha) ? flashin.alpha : [1, 0];
        const durMs = Math.max(0, (flashin.dur || 0.5) * 1000);
        const delayMs = Math.max(0, (flashin.delay || 0) * 1000);
        overlay.style.backgroundColor = flashin.black ? 'rgb(0,0,0)' : 'rgb(255,255,255)';
        overlay.style.opacity = String(a[0]);
        const startTimer = setTimeout(() => {
            if (durMs === 0) {
                overlay.style.opacity = String(a[1]);
                return;
            }
            const anim = overlay.animate(
                [{ opacity: a[0] }, { opacity: a[1] }],
                { duration: durMs, easing: 'linear', fill: 'forwards' }
            );
            ctx._flashAnims?.push(anim);
            anim.onfinish = () => { overlay.style.opacity = String(a[1]); };
        }, delayMs);
        ctx._flashTimers.push(startTimer);
    } else {
        overlay.style.opacity = '0';
    }

    if (blink) {
        const color = blink.black ? 'rgb(0,0,0)' : 'rgb(255,255,255)';
        for (const phase of buildBlinkPlan(blink)) {
            const startTimer = setTimeout(() => {
                overlay.style.backgroundColor = color;
                overlay.style.opacity = String(phase.from);
                const anim = overlay.animate(
                    [{ opacity: phase.from }, { opacity: phase.to }],
                    { duration: phase.dur, easing: 'linear', fill: 'forwards' }
                );
                ctx._flashAnims?.push(anim);
                anim.onfinish = () => { overlay.style.opacity = String(phase.to); };
            }, phase.at);
            ctx._flashTimers.push(startTimer);
        }
    }
}

function _ensureFlashOverlay(ctx) {
    if (ctx._flashOverlay) return ctx._flashOverlay;
    const el = document.createElement('div');
    el.className = 'story-flash-overlay';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    ctx._flashOverlay = el;
    return el;
}
