/**
 * Bar colors are the CSS custom properties --viz-start / --viz-end, read on start() and when the theme
 * changes, never per frame.
 */

import { onThemeChange } from '../utils.js';

export function createVisualizer(canvas, { barCount = 32, gap = 1.5, glow = false } = {}) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return { start() {}, stop() {}, resize() {} };

    let rafId = null;
    let running = false;
    let colors = null;
    let themeSubscribed = false;

    function readColors() {
        const style = getComputedStyle(canvas);
        const read = (...names) => names.map((name) => style.getPropertyValue(name).trim()).find(Boolean);
        colors = {
            start: read('--viz-start', '--primary-color') || '#5e72e4',
            end: read('--viz-end', '--accent-blue') || '#825ee4',
        };
    }

    function resize() {
        const rect = canvas.getBoundingClientRect();
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.round(rect.width * ratio));
        canvas.height = Math.max(1, Math.round(rect.height * ratio));
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        if (colors && !running) frame(0.4); // sizing a canvas clears it
    }

    function frame(opacity = 1) {
        const ratio = window.devicePixelRatio || 1;
        const w = canvas.width / ratio;
        const h = canvas.height / ratio;
        ctx.clearRect(0, 0, w, h);
        ctx.globalAlpha = opacity;

        const barW = w / barCount;
        const t = Date.now() / 1000;
        for (let i = 0; i < barCount; i++) {
            const w1 = Math.sin(t * 2 + i * 0.15) * 0.3;
            const w2 = Math.sin(t * 3 - i * 0.1) * 0.2;
            const w3 = Math.sin(t * 1.5 + i * 0.2) * 0.25;
            const amp = (w1 + w2 + w3 + 1) / 2;
            const bh = Math.max(2, amp * h * 0.8);
            const x = i * barW;
            const y = h - bh;
            const grad = ctx.createLinearGradient(x, y, x, h);
            grad.addColorStop(0, colors.start);
            grad.addColorStop(1, colors.end);
            ctx.fillStyle = grad;
            if (glow && bh > h * 0.5) {
                ctx.shadowBlur = 10;
                ctx.shadowColor = colors.start;
            }
            ctx.fillRect(x, y, barW - gap, bh);
            ctx.shadowBlur = 0;
        }
        ctx.globalAlpha = 1;
    }

    function loop() {
        rafId = requestAnimationFrame(loop);
        frame(1);
    }

    function start() {
        running = true;
        if (rafId != null) return;
        if (!colors) readColors();
        if (!themeSubscribed) {
            themeSubscribed = true;
            onThemeChange(() => readColors());
        }
        resize();
        loop();
    }

    function stop() {
        running = false;
        if (rafId != null) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
        if (colors) frame(0.4);
    }

    // Resume when the tab comes back if stop() was never called: audio keeps playing in a hidden tab, so the
    // bar would otherwise stay frozen.
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            if (rafId != null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
        } else if (running && rafId == null) {
            loop();
        }
    });

    return { start, stop, resize };
}
