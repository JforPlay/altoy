/** Must stay deterministic (seeded Park–Miller RNG), so identical builds give an identical map. */
import { CLASS_LABEL_ZOOM, rectHitsCircle, rectsOverlap } from '../public/js/shipgirl/shipgirl-relations.camera.js';

const NATION_PACK = 0.55;
const PROVINCE_PACK = 0.6;
const INNER_RING = 420;
const OUTER_RING = 900;
const NATION_ITER = 600;
const SHIP_ITER = 450;
const OUTLINE_ITER = 100; // last passes of SHIP_ITER, once the classes hold their shape
const SETTLE_ITER = 80;
const COLLAB_GAP = 160;
const COLLAB_PAD = 40;
const NATION_GAP = 70;

// World units: 11 px semibold text (+ halo) sitting 3 px above the province's top portrait, at the zoom where
// every class name shows.
const STRIP_H = 15 / CLASS_LABEL_ZOOM;
const STRIP_GAP = 3 / CLASS_LABEL_ZOOM;
const classNamePx = (s) => [...s].reduce((w, ch) => w + (/[가-힣]/.test(ch) ? 11 : ch === ' ' ? 3 : 6.5), 0) + 10;

export function classStrip(kr, cx, top) {
    const half = classNamePx(kr) / CLASS_LABEL_ZOOM / 2;
    return { x0: cx - half, x1: cx + half, y0: top - STRIP_GAP - STRIP_H, y1: top - STRIP_GAP };
}

function convexHull(pts) {
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [];
    const up = [];
    for (const p of pts) {
        while (lo.length >= 2 && cross(lo.at(-2), lo.at(-1), p) <= 0) lo.pop();
        lo.push(p);
    }
    for (const p of pts.slice().reverse()) {
        while (up.length >= 2 && cross(up.at(-2), up.at(-1), p) <= 0) up.pop();
        up.push(p);
    }
    return lo.slice(0, -1).concat(up.slice(0, -1));
}

const CLASS_PAD = 6;
const NATION_PAD = 16;

function outline(members, P, R, pad, steps) {
    const pts = [];
    for (const i of members) {
        for (let k = 0; k < steps; k++) {
            const a = (k / steps) * 6.283;
            pts.push([P[i].x + Math.cos(a) * (R[i] + pad), P[i].y + Math.sin(a) * (R[i] + pad)]);
        }
    }
    return convexHull(pts).flat().map((v) => Math.round(v));
}

export function layoutRelmap({ nodes, links, provinces, mainNations, collabNations = [], edgeNations = [], seed = 7 }) {
    let state = seed;
    const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647;
    const R = nodes.map((n) => n.r);
    const P = nodes.map(() => ({ x: 0, y: 0 }));
    const area = (members, pack) => Math.sqrt(members.reduce((s, i) => s + (R[i] + 4) ** 2, 0) / pack);

    const byNat = new Map();
    nodes.forEach((n, i) => {
        if (!byNat.has(n.nat)) byNat.set(n.nat, { nat: n.nat, members: [] });
        byNat.get(n.nat).members.push(i);
    });
    const C = [...byNat.values()];
    for (const c of C) c.R = area(c.members, NATION_PACK);
    const home = C.filter((c) => !collabNations.includes(c.nat));
    const away = C.filter((c) => collabNations.includes(c.nat));
    const outer = home.filter((c) => !mainNations.includes(c.nat));
    for (const c of home) {
        const m = mainNations.indexOf(c.nat);
        const a = m >= 0 ? (m / mainNations.length) * Math.PI * 2 : (outer.indexOf(c) / outer.length) * Math.PI * 2 + 0.2;
        const ring = m >= 0 ? INNER_RING : OUTER_RING;
        c.x = Math.cos(a) * ring;
        c.y = Math.sin(a) * ring;
    }
    away.forEach((c, k) => {
        const a = (k / away.length) * Math.PI * 2;
        c.x = Math.cos(a) * INNER_RING * 0.5;
        c.y = Math.sin(a) * INNER_RING * 0.5;
    });
    relaxNations(home.filter((c) => !edgeNations.includes(c.nat)));
    relaxNations(away);
    const settled = home.filter((c) => !edgeNations.includes(c.nat));
    for (const c of home.filter((e) => edgeNations.includes(e.nat))) {
        const mx = settled.reduce((s, q) => s + q.x, 0) / (settled.length || 1);
        const my = settled.reduce((s, q) => s + q.y, 0) / (settled.length || 1);
        const a = Math.atan2(c.y, c.x);
        for (let d = 0; ; d += 5) {
            c.x = mx + Math.cos(a) * d; c.y = my + Math.sin(a) * d;
            if (settled.every((q) => Math.hypot(q.x - c.x, q.y - c.y) >= q.R + c.R + NATION_GAP)) break;
        }
        settled.push(c);
    }
    if (away.length) {
        const box = (cs) => ({
            x0: Math.min(...cs.map((c) => c.x - c.R)), x1: Math.max(...cs.map((c) => c.x + c.R)),
            y: cs.reduce((s, c) => s + c.y, 0) / cs.length,
        });
        const h = box(home), w = box(away);
        const dx = h.x0 - COLLAB_GAP - w.x1, dy = h.y - w.y;
        for (const c of away) { c.x += dx; c.y += dy; }
    }

    function relaxNations(list) {
        const at = new Map(list.map((c, i) => [c.nat, i]));
        const cross = new Map();
        for (const l of links) {
            const A = at.get(nodes[l.a].nat), B = at.get(nodes[l.b].nat);
            if (A === undefined || B === undefined || A === B) continue;
            const k = `${Math.min(A, B)}-${Math.max(A, B)}`;
            cross.set(k, (cross.get(k) || 0) + l.score);
        }
        for (let it = 0; it < NATION_ITER; it++) {
            for (const [k, w] of cross) {
                const [A, B] = k.split('-').map(Number), p = list[A], q = list[B];
                const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1, L = p.R + q.R + NATION_GAP - 10;
                const f = (d - L) * Math.min(w / 400, 1) * 0.01;
                p.x += (dx / d) * f; p.y += (dy / d) * f; q.x -= (dx / d) * f; q.y -= (dy / d) * f;
            }
            for (const p of list) {
                for (const q of list) {
                    if (p === q) continue;
                    const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1, L = p.R + q.R + NATION_GAP;
                    if (d < L) { const f = (L - d) * 0.25; p.x -= (dx / d) * f; p.y -= (dy / d) * f; }
                }
            }
            for (const p of list) { p.x *= 0.995; p.y *= 0.995; }
        }
    }

    const provs = provinces.map((p) => ({ ...p, R: area(p.members, PROVINCE_PACK), x: 0, y: 0 }));
    const provOf = new Array(nodes.length).fill(null);
    for (const p of provs) for (const i of p.members) provOf[i] = p;
    for (const c of C) {
        const ps = provs.filter((p) => p.nat === c.nat).sort((a, b) => b.members.length - a.members.length);
        ps.forEach((p, k) => {
            const a = k * 2.39996, d = Math.sqrt((k + 0.5) / (ps.length + 2)) * c.R * 0.8;
            p.x = c.x + Math.cos(a) * d;
            p.y = c.y + Math.sin(a) * d;
        });
        for (const i of c.members) {
            const o = provOf[i] || c, a = rnd() * 6.283, d = Math.sqrt(rnd()) * o.R * 0.8;
            P[i].x = o.x + Math.cos(a) * d;
            P[i].y = o.y + Math.sin(a) * d;
        }
    }

    const shift = (members, dx, dy) => { for (const i of members) { P[i].x += dx; P[i].y += dy; } };
    function clearStrips() {
        const strips = provs.map((p) => {
            let top = Infinity, sx = 0;
            for (const i of p.members) { top = Math.min(top, P[i].y - R[i]); sx += P[i].x; }
            return { p, ...classStrip(p.kr ?? '', sx / p.members.length, top) };
        });
        for (const b of strips) {
            for (let i = 0; i < nodes.length; i++) {
                const r = R[i] + 2;
                if (provOf[i] === b.p || !rectHitsCircle(b, P[i].x, P[i].y, r)) continue;
                const up = P[i].y + r - b.y0, down = b.y1 - (P[i].y - r);
                const left = P[i].x + r - b.x0, right = b.x1 - (P[i].x - r);
                const m = Math.min(up, down, left, right);
                const [mx, my] = m === up ? [0, -up] : m === down ? [0, down] : m === left ? [-left, 0] : [right, 0];
                P[i].x += mx * 0.6; P[i].y += my * 0.6;
                shift(b.p.members, -mx * 0.25, -my * 0.25);
            }
        }
        for (let a = 0; a < strips.length; a++) {
            for (let b = a + 1; b < strips.length; b++) {
                const A = strips[a], B = strips[b];
                if (A.p.nat !== B.p.nat || !rectsOverlap(A, B)) continue;
                const ox = (Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0)) / 4;
                const s = A.x0 + A.x1 < B.x0 + B.x1 ? -1 : 1;
                shift(A.p.members, s * ox, 0); shift(B.p.members, -s * ox, 0);
            }
        }
    }
    const everyone = nodes.map((_, i) => i);
    const kept = [
        ...provs.map((p) => ({ members: p.members, pad: CLASS_PAD, gap: 2, others: byNat.get(p.nat).members.filter((i) => provOf[i] !== p) })),
        ...C.map((c) => ({ members: c.members, pad: NATION_PAD, gap: NATION_PAD + 25, others: everyone.filter((i) => nodes[i].nat !== c.nat) })),
    ];
    /** Moves each outsider over the nearest edge of the class or nation outline she reaches into. */
    function clearOutlines() {
        for (const { members, pad, gap, others } of kept) {
            const h = outline(members, P, R, pad, 8), n = h.length / 2;
            for (const i of others) {
                let out = -Infinity, nx = 0, ny = 0; // distance beyond the outline, and that edge's normal
                for (let a = 0; a < n && out < R[i] + gap; a++) {
                    const b = (a + 1) % n, ex = h[b * 2] - h[a * 2], ey = h[b * 2 + 1] - h[a * 2 + 1], len = Math.hypot(ex, ey) || 1;
                    const d = ((P[i].x - h[a * 2]) * ey - (P[i].y - h[a * 2 + 1]) * ex) / len;
                    if (d > out) { out = d; nx = ey / len; ny = -ex / len; }
                }
                const push = R[i] + gap - out;
                if (push <= 0) continue;
                P[i].x += nx * push * 0.5; P[i].y += ny * push * 0.5;
                shift(members, -nx * push * 0.1, -ny * push * 0.1);
            }
        }
    }
    // ponytail: O(n²) collision, fine at ~1k nodes; grid-bucket it if the roster triples
    function separate() {
        for (let i = 0; i < nodes.length; i++) {
            for (let j = i + 1; j < nodes.length; j++) {
                const p = P[i], q = P[j], dx = q.x - p.x, dy = q.y - p.y, L = R[i] + R[j] + 3;
                if (Math.abs(dx) > L || Math.abs(dy) > L) continue;
                const d = Math.hypot(dx, dy) || 0.01;
                if (d >= L) continue;
                const f = ((L - d) / 2) * (nodes[i].nat === nodes[j].nat ? 1 : 1.5);
                p.x -= (dx / d) * f; p.y -= (dy / d) * f; q.x += (dx / d) * f; q.y += (dy / d) * f;
            }
        }
    }
    for (let it = 0; it < SHIP_ITER; it++) {
        const alpha = 1 - it / SHIP_ITER;
        for (const l of links) {
            const p = P[l.a], q = P[l.b], same = nodes[l.a].nat === nodes[l.b].nat;
            const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1, L = R[l.a] + R[l.b] + 14;
            // a link across provinces may pull provinces closer, not drag a ship out of hers
            const w = !same ? 0.004 : provOf[l.a] && provOf[l.a] === provOf[l.b] ? 0.06 : 0.015;
            const f = (d - L) * (Math.min(l.score, 15) / 15) * w * alpha;
            p.x += (dx / d) * f; p.y += (dy / d) * f; q.x -= (dx / d) * f; q.y -= (dy / d) * f;
        }
        for (const p of provs) {
            p.x = p.members.reduce((s, i) => s + P[i].x, 0) / p.members.length;
            p.y = p.members.reduce((s, i) => s + P[i].y, 0) / p.members.length;
        }
        for (const p of provs) {
            for (const i of p.members) {
                const dx = p.x - P[i].x, dy = p.y - P[i].y, d = Math.hypot(dx, dy) || 1;
                const k = d > p.R * 0.7 ? 0.15 : 0.02;
                P[i].x += dx * k; P[i].y += dy * k;
            }
        }
        for (let a = 0; a < provs.length; a++) {
            for (let b = a + 1; b < provs.length; b++) {
                const p = provs[a], q = provs[b];
                if (p.nat !== q.nat) continue;
                const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 0.01, L = p.R + q.R + 10;
                if (d >= L) continue;
                const f = (L - d) * 0.1, ux = (dx / d) * f, uy = (dy / d) * f;
                const tot = p.members.length + q.members.length;
                for (const i of p.members) { P[i].x -= (ux * q.members.length) / tot; P[i].y -= (uy * q.members.length) / tot; }
                for (const i of q.members) { P[i].x += (ux * p.members.length) / tot; P[i].y += (uy * p.members.length) / tot; }
            }
        }
        if (it >= SHIP_ITER - OUTLINE_ITER) clearOutlines();
        clearStrips();
        for (const c of C) {
            for (const i of c.members) {
                const dx = c.x - P[i].x, dy = c.y - P[i].y, d = Math.hypot(dx, dy) || 1;
                const k = d > c.R * 0.85 ? 0.12 : 0.012;
                P[i].x += dx * k * alpha; P[i].y += dy * k * alpha;
            }
        }
        separate();
    }
    for (let it = 0; it < SETTLE_ITER; it++) { clearOutlines(); clearStrips(); separate(); }

    const top = (members) => Math.min(...members.map((i) => P[i].y - R[i]));
    const meanX = (members) => members.reduce((s, i) => s + P[i].x, 0) / members.length;
    const collab = away.flatMap((c) => c.members);
    return {
        collab: collab.length ? {
            labelX: meanX(collab), labelY: top(collab) - COLLAB_PAD - 8,
            hull: outline(collab, P, R, COLLAB_PAD, 12),
        } : null,
        xy: P.map((p) => [p.x, p.y]),
        nations: C.map((c) => ({
            nat: c.nat, members: c.members,
            labelX: meanX(c.members), labelY: top(c.members) - STRIP_GAP - STRIP_H - 12,
            hull: outline(c.members, P, R, NATION_PAD, 10),
        })),
        provinces: provs.map((p) => ({
            labelX: meanX(p.members), labelY: top(p.members) - STRIP_GAP - 3 / CLASS_LABEL_ZOOM,
            hull: outline(p.members, P, R, CLASS_PAD, 8),
        })),
    };
}
