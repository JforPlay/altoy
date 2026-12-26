import { nationColor, SOURCE_COLOR, visibleLinks } from './shipgirl-relations.model.js';
import {
    fitCamera, zoomAt, toScreen, toWorld, hitNode, pointInHull, rectsOverlap, rectHitsCircle, pinLabel,
    CLASS_LABEL_ZOOM,
} from './shipgirl-relations.camera.js';
import { dataForToyUrl, hideElement, onThemeChange, showElement } from '../utils.js';

const ICON_MIN_PX = 7;     // node radius on screen before its icon loads
const LABEL_MIN_PX = 13;   // …before its name shows
const SIDE_PANEL_MIN_W = 700; // narrower viewports use a bottom sheet
const TAU = Math.PI * 2;

function traceHull(ctx, h) {
    const n = h.length / 2;
    const pt = (i) => [h[(i % n) * 2], h[(i % n) * 2 + 1]];
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const s = mid(pt(0), pt(1));
    ctx.moveTo(s[0], s[1]);
    for (let i = 1; i <= n; i++) {
        const q = pt(i), m = mid(q, pt(i + 1));
        ctx.quadraticCurveTo(q[0], q[1], m[0], m[1]);
    }
    ctx.closePath();
}

function hullBounds(h) {
    const xs = h.filter((_, i) => i % 2 === 0), ys = h.filter((_, i) => i % 2 === 1);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function createRelmapView({ wrap, canvas, tip, model, onSelect, onNation }) {
    const ctx = canvas.getContext('2d');
    const { nodes, nations, provinces, classes, groups } = model;
    const nationOf = new Map(nations.map((n) => [n.nat, n]));
    for (const c of nations) c.bounds = hullBounds(c.hull);
    const nationsBySize = [...nations].sort((a, b) => b.count - a.count);

    let W = 0, H = 0, dpr = 1;
    let cam = { x: 0, y: 0, k: 0.3 };
    let order = [];
    let showClasses = true;
    let focus = null, hover = null;
    let labelBoxes = [];
    let theme = readTheme();
    const icons = new Map(); // gid → {state: 1 loading | 2 ready | 3 failed, img}

    function readTheme() {
        const css = getComputedStyle(document.body);
        const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
        return {
            dark: document.body.classList.contains('dark-mode'),
            text: v('--text-primary', '#222'),
            halo: v('--bg-secondary', '#fff'),
            focus: v('--accent-blue', '#0a84ff'),
            font: css.fontFamily || 'system-ui, sans-serif',
        };
    }
    const hsl = (nat, light, darkLight, a = 1) => {
        const { hue, sat } = nationColor(nat);
        return `hsl(${hue} ${sat}% ${theme.dark ? darkLight : light}% / ${a})`;
    };

    let anim = 0;
    function flyTo(target) {
        const from = { ...cam }, t0 = performance.now(), dur = 500;
        cancelAnimationFrame(anim);
        const step = (now) => {
            const u = Math.min(1, (now - t0) / dur);
            const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
            cam = {
                x: from.x + (target.x - from.x) * e,
                y: from.y + (target.y - from.y) * e,
                k: Math.exp(Math.log(from.k) + (Math.log(target.k) - Math.log(from.k)) * e),
            };
            draw();
            if (u < 1) anim = requestAnimationFrame(step);
        };
        anim = requestAnimationFrame(step);
    }
    function allBounds() {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const n of nodes) {
            x0 = Math.min(x0, n.x - n.r); y0 = Math.min(y0, n.y - n.r);
            x1 = Math.max(x1, n.x + n.r); y1 = Math.max(y1, n.y + n.r);
        }
        return { x0, y0, x1, y1 };
    }
    const fitAll = () => flyTo(fitCamera(allBounds(), W, H));
    /** `covered`: px of the map's lower edge under the phone sheet. */
    function flyToNode(n, covered = 0) {
        const k = Math.max(cam.k, 1.4);
        const side = W >= SIDE_PANEL_MIN_W; // the panel lies over the right edge
        flyTo({ x: n.x + (side ? 170 / k : 0), y: n.y + covered / 2 / k, k });
    }
    /** Pans, without zooming, only when the sheet would hide her. */
    function reveal(n, covered) {
        const bottom = toScreen(cam, n.x, n.y, W, H)[1] + n.r * cam.k + 24; // 24: her name
        if (covered && bottom > H - covered) flyTo({ ...cam, y: n.y + covered / 2 / cam.k });
    }
    function flyToNation(nat) {
        const n = nationOf.get(nat);
        if (n) flyTo(fitCamera(hullBounds(n.hull), W, H));
    }

    let pending = false;
    function requestDraw() {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; draw(); });
    }
    function icon(n) {
        let s = icons.get(n.gid);
        if (!s) {
            s = { state: 1, img: new Image() };
            icons.set(n.gid, s);
            s.img.onload = () => { s.state = 2; requestDraw(); };
            s.img.onerror = () => { s.state = 3; };
            s.img.src = dataForToyUrl(`skin_icon/${n.gid * 10}.webp`);
        }
        return s.state === 2 ? s.img : null;
    }

    function draw() {
        const k = cam.k;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.scale(k, k);
        ctx.translate(-cam.x, -cam.y);
        const [vx0, vy0] = toWorld(cam, -50, -50, W, H);
        const [vx1, vy1] = toWorld(cam, W + 50, H + 50, W, H);
        const f = focus || hover;
        const linked = new Set();
        if (f) {
            linked.add(f.i);
            for (const l of f.adj) if (l.vis) linked.add(l.a === f.i ? l.b : l.a);
        }
        // sisters stay lit, but only relationship-linked ships force a label
        const lit = new Set(linked);
        if (f && showClasses) for (const m of f.mates) lit.add(m);

        ctx.setLineDash([10 / k, 6 / k]);
        ctx.fillStyle = ctx.strokeStyle = theme.text;
        ctx.lineWidth = 1.5 / k;
        for (const g of groups) {
            ctx.beginPath(); traceHull(ctx, g.hull);
            ctx.globalAlpha = f ? 0.02 : 0.04; ctx.fill();
            ctx.globalAlpha = f ? 0.2 : 0.45; ctx.stroke();
        }
        ctx.setLineDash([]); ctx.globalAlpha = 1;
        for (const c of nations) {
            ctx.beginPath(); traceHull(ctx, c.hull);
            ctx.fillStyle = hsl(c.nat, 55, 45, f ? 0.05 : 0.1); ctx.fill();
            ctx.strokeStyle = hsl(c.nat, 50, 60, 0.45); ctx.lineWidth = 1.5 / k; ctx.stroke();
        }
        ctx.lineCap = 'round';
        if (showClasses) {
            ctx.setLineDash([4 / k, 3 / k]);
            provinces.forEach((p, pi) => {
                const mine = f && f.province === pi;
                ctx.beginPath(); traceHull(ctx, p.hull);
                ctx.fillStyle = hsl(p.nat, 50, 50, mine ? 0.14 : f ? 0.03 : 0.08); ctx.fill();
                ctx.strokeStyle = hsl(p.nat, 40, 65, mine ? 0.9 : f ? 0.15 : 0.45);
                ctx.lineWidth = (mine ? 1.6 : 1) / k; ctx.stroke();
            });
            if (f) {
                ctx.strokeStyle = SOURCE_COLOR.class; ctx.lineWidth = 1.3 / k; ctx.globalAlpha = 0.85;
                for (const m of f.mates) {
                    ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(nodes[m].x, nodes[m].y); ctx.stroke();
                }
            }
            ctx.setLineDash([]); ctx.globalAlpha = 1;
        }
        const widthScale = Math.min(1.6, Math.max(0.55, Math.sqrt(k))) / k;
        for (const l of order) {
            const p = nodes[l.a], q = nodes[l.b];
            if ((p.x < vx0 && q.x < vx0) || (p.x > vx1 && q.x > vx1) || (p.y < vy0 && q.y < vy0) || (p.y > vy1 && q.y > vy1)) continue;
            const touch = f && (l.a === f.i || l.b === f.i);
            ctx.globalAlpha = f ? (touch ? 0.9 : 0.035) : 0.14 + (Math.min(l.s, 20) / 20) * 0.4;
            const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, dx = q.x - p.x, dy = q.y - p.y;
            ctx.beginPath(); ctx.moveTo(p.x, p.y);
            ctx.quadraticCurveTo(mx - dy * 0.12, my + dx * 0.12, q.x, q.y);
            ctx.strokeStyle = SOURCE_COLOR[l.d];
            ctx.lineWidth = (0.6 + Math.min(l.s, 30) * 0.15) * widthScale;
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
        for (const n of nodes) {
            if (n.x + n.r < vx0 || n.x - n.r > vx1 || n.y + n.r < vy0 || n.y - n.r > vy1) continue;
            const sr = n.r * k;
            ctx.globalAlpha = f && !lit.has(n.i) ? 0.18 : 1;
            const im = sr >= ICON_MIN_PX ? icon(n) : null;
            ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU);
            if (im) {
                ctx.save(); ctx.clip();
                ctx.fillStyle = theme.halo; ctx.fill();
                ctx.drawImage(im, n.x - n.r, n.y - n.r, n.r * 2, n.r * 2);
                ctx.restore();
                ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU);
                ctx.strokeStyle = n === f ? theme.focus : hsl(n.nat, 50, 60);
                ctx.lineWidth = (n === f ? 3.5 : 2) / k; ctx.stroke();
            } else {
                ctx.fillStyle = hsl(n.nat, 55, 60, 0.9); ctx.fill();
                if (n === f) { ctx.strokeStyle = theme.focus; ctx.lineWidth = 3 / k; ctx.stroke(); }
            }
        }
        ctx.globalAlpha = 1;
        ctx.restore();
        drawLabels(k, f, linked, lit);
    }

    function drawLabels(k, f, linked, lit) {
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        const placed = [];
        const free = (b) => !placed.some((p) => rectsOverlap(b, p));
        const halo = (text, x, y, width) => {
            ctx.lineWidth = width; ctx.strokeStyle = theme.halo; ctx.strokeText(text, x, y);
            ctx.fillText(text, x, y);
        };
        labelBoxes = [];
        const tags = [];

        ctx.font = `700 16px ${theme.font}`;
        for (const g of groups) {
            const [x, y] = toScreen(cam, g.labelX, g.labelY, W, H);
            if (x < -100 || x > W + 100 || y < -30 || y > H + 30) continue;
            const w = ctx.measureText(g.name).width;
            placed.push({ x0: x - w / 2 - 6, x1: x + w / 2 + 6, y0: y - 18, y1: y + 6 });
            ctx.globalAlpha = f ? 0.3 : 0.75;
            ctx.fillStyle = theme.text;
            halo(g.name, x, y, 4);
        }

        for (const c of nationsBySize) {
            const [bx0, by0] = toScreen(cam, c.bounds.x0, c.bounds.y0, W, H);
            const [bx1, by1] = toScreen(cam, c.bounds.x1, c.bounds.y1, W, H);
            if (bx1 < 0 || bx0 > W || by1 < 0 || by0 > H) continue;
            const size = c.count >= 20 ? 13 + Math.sqrt(c.count) * 0.8 : 12;
            ctx.font = `700 ${size}px ${theme.font}`;
            const w = ctx.measureText(c.name).width;
            const [nx, ny] = toScreen(cam, c.labelX, c.labelY, W, H);
            const { x, y, pinned } = pinLabel(nx, ny, w, size, { x0: bx0, y0: by0, x1: bx1, y1: by1 }, W, H);
            const at = (dx, dy) => ({ x0: x + dx - w / 2 - 6, x1: x + dx + w / 2 + 6, y0: y + dy - size - 2, y1: y + dy + 6, x: x + dx, y: y + dy });
            const step = size + 8;
            let box = [[0, 0], [0, step], [0, -step], [w * 0.6, 0], [-w * 0.6, 0], [0, 2 * step]]
                .map(([dx, dy]) => at(dx, dy)).find((b) => free(b) && b.x0 >= 0 && b.x1 <= W);
            if (!box) {
                if (c.count < 20 && k < 0.55) continue;
                box = at(0, 0);
            }
            placed.push(box);
            labelBoxes.push({ nat: c.nat, x0: box.x0, x1: box.x1, y0: box.y0, y1: box.y1 });
            if (pinned) { tags.push({ c, box, w, size }); continue; }
            ctx.globalAlpha = f ? 0.35 : 1;
            ctx.fillStyle = hsl(c.nat, 42, 72);
            halo(c.name, box.x, box.y, 4);
        }

        const pf = Math.max(0, Math.min(1, (k - CLASS_LABEL_ZOOM + 0.15) / 0.15));
        if (showClasses && pf > 0) {
            ctx.font = `600 11px ${theme.font}`;
            provinces.forEach((p, pi) => {
                const [sx, sy] = toScreen(cam, p.labelX, p.labelY, W, H);
                if (sx < -80 || sx > W + 80 || sy < -20 || sy > H + 20) return;
                const name = classes[p.cls].kr;
                const w = ctx.measureText(name).width;
                placed.push({ x0: sx - w / 2 - 3, x1: sx + w / 2 + 3, y0: sy - 11, y1: sy + 3 });
                ctx.globalAlpha = pf * (f && f.province !== pi ? 0.3 : 1);
                ctx.fillStyle = hsl(p.nat, 36, 75);
                halo(name, sx, sy, 3);
            });
        }

        const discs = [];
        for (const n of nodes) {
            const sr = n.r * k;
            if (sr < ICON_MIN_PX || (f && !lit.has(n.i))) continue;
            const [sx, sy] = toScreen(cam, n.x, n.y, W, H);
            if (sx + sr < -80 || sx - sr > W + 80 || sy + sr < -40 || sy - sr > H + 40) continue;
            discs.push({ n, sx, sy, sr });
        }
        const cands = [];
        for (const n of nodes) {
            const sr = n.r * k;
            const show = n === f || (f ? linked.has(n.i) || (lit.has(n.i) && sr >= LABEL_MIN_PX) : sr >= LABEL_MIN_PX);
            if (!show) continue;
            const [sx, sy] = toScreen(cam, n.x, n.y, W, H);
            if (sx < -60 || sx > W + 60 || sy < -40 || sy > H + 40) continue;
            cands.push({ n, sx, sy, sr, pri: n === f ? 0 : linked.has(n.i) ? 1 : 2 });
        }
        cands.sort((a, b) => a.pri - b.pri || b.sr - a.sr);
        ctx.textBaseline = 'middle';
        // ponytail: linear scans over placed labels and portraits (~300 each at mid zoom);
        // bucket them in a screen grid if this ever costs frames
        for (const c of cands) {
            const big = c.n === f;
            ctx.font = big ? `700 14px ${theme.font}` : `12px ${theme.font}`;
            const w = ctx.measureText(c.n.name).width + 8, h = big ? 19 : 16;
            const y0 = c.sy + Math.max(c.sr, 3) + 2;
            const b = { x0: c.sx - w / 2, x1: c.sx + w / 2, y0, y1: y0 + h };
            if (!big && (!free(b) || discs.some((d) => d.n !== c.n && rectHitsCircle(b, d.sx, d.sy, d.sr * 0.94)))) continue;
            placed.push(b);
            ctx.globalAlpha = 0.82; ctx.fillStyle = theme.halo;
            ctx.beginPath(); ctx.roundRect(b.x0, b.y0, w, h, 6); ctx.fill();
            ctx.globalAlpha = 1; ctx.fillStyle = big ? theme.focus : theme.text;
            ctx.fillText(c.n.name, c.sx, y0 + h / 2 + 0.5);
        }
        ctx.textBaseline = 'alphabetic';

        for (const { c, box, w, size } of tags) {
            const alpha = f ? 0.35 : 1, th = size + 10;
            ctx.font = `700 ${size}px ${theme.font}`;
            ctx.beginPath(); ctx.roundRect(box.x - (w + 20) / 2, box.y - size - 3, w + 20, th, th / 2);
            ctx.globalAlpha = alpha * 0.92; ctx.fillStyle = theme.halo; ctx.fill();
            ctx.globalAlpha = alpha; ctx.strokeStyle = hsl(c.nat, 42, 60); ctx.lineWidth = 1.5; ctx.stroke();
            ctx.fillStyle = hsl(c.nat, 42, 72); ctx.fillText(c.name, box.x, box.y);
        }
        ctx.globalAlpha = 1;
    }

    const pts = new Map();
    let moved = 0, pinch = null, tap = null;
    const local = (e) => {
        const r = canvas.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top];
    };
    const nodeAt = (sx, sy, touch) => {
        const [x, y] = toWorld(cam, sx, sy, W, H);
        return hitNode(nodes, x, y, cam.k, touch);
    };
    function nationAt(sx, sy) {
        const box = labelBoxes.find((b) => sx >= b.x0 && sx <= b.x1 && sy >= b.y0 && sy <= b.y1);
        if (box) return box.nat;
        const [x, y] = toWorld(cam, sx, sy, W, H);
        return nations.find((c) => pointInHull(c.hull, x, y))?.nat ?? null;
    }
    function showTip(n, p) {
        if (!n) { hideElement(tip); return; }
        const count = n.adj.filter((l) => l.vis).length;
        tip.textContent = `${n.name} · ${nationOf.get(n.nat)?.name ?? ''} · 연결 ${count}명`;
        tip.style.left = `${p[0] + 14}px`;
        tip.style.top = `${p[1] + 10}px`;
        showElement(tip);
    }

    canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, local(e));
        moved = 0;
        cancelAnimationFrame(anim);
        if (pts.size === 2) pinch = null;
    });
    canvas.addEventListener('pointermove', (e) => {
        const p = local(e);
        if (!pts.has(e.pointerId)) {
            const n = e.pointerType === 'mouse' ? nodeAt(...p) : null;
            if (n !== hover) { hover = n; requestDraw(); }
            showTip(n, p);
            return;
        }
        const prev = pts.get(e.pointerId);
        pts.set(e.pointerId, p);
        if (pts.size === 1) {
            moved += Math.abs(p[0] - prev[0]) + Math.abs(p[1] - prev[1]);
            if (moved > 4) {
                canvas.classList.add('is-dragging');
                cam = { ...cam, x: cam.x - (p[0] - prev[0]) / cam.k, y: cam.y - (p[1] - prev[1]) / cam.k };
                requestDraw();
            }
        } else if (pts.size === 2) {
            const [a, b] = [...pts.values()];
            const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
            const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            if (pinch) {
                cam = zoomAt(cam, m[0], m[1], d / pinch.d, W, H);
                cam = { ...cam, x: cam.x - (m[0] - pinch.m[0]) / cam.k, y: cam.y - (m[1] - pinch.m[1]) / cam.k };
                requestDraw();
            }
            pinch = { d, m };
            moved = 99;
        }
    });
    const up = (e) => {
        if (!pts.has(e.pointerId)) return;
        const p = pts.get(e.pointerId);
        pts.delete(e.pointerId);
        canvas.classList.remove('is-dragging');
        if (pts.size < 2) pinch = null;
        tap = moved > 4 || e.type !== 'pointerup' ? null : { p, touch: e.pointerType === 'touch' };
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    // Not on pointerup: the phone sheet would open under the finger and take the click that follows.
    canvas.addEventListener('click', () => {
        if (!tap) return;
        const { p, touch } = tap;
        tap = null;
        const n = nodeAt(...p, touch);
        if (n) { onSelect(n); return; }
        if (focus) { onSelect(null); return; }
        const nat = nationAt(...p);
        if (nat !== null) onNation(nat);
    });
    canvas.addEventListener('pointerleave', () => {
        if (hover) { hover = null; requestDraw(); }
        showTip(null);
    });
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const [sx, sy] = local(e);
        cancelAnimationFrame(anim); // or a running flyTo overwrites the zoom
        cam = zoomAt(cam, sx, sy, Math.exp(-e.deltaY * 0.0015), W, H);
        requestDraw();
    }, { passive: false });

    function resize() {
        dpr = window.devicePixelRatio || 1;
        W = wrap.clientWidth;
        H = wrap.clientHeight;
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        requestDraw();
    }
    new ResizeObserver(resize).observe(wrap);
    resize();
    cam = fitCamera(allBounds(), W, H);
    onThemeChange(() => { theme = readTheme(); requestDraw(); });

    return {
        setFocus(n) { focus = n; hover = null; requestDraw(); },
        setFilter(on, minScore, classesOn) {
            order = visibleLinks(model, on, minScore);
            showClasses = classesOn;
            requestDraw();
            return order.length;
        },
        flyTo, fitAll, flyToNode, reveal, flyToNation, draw,
    };
}
