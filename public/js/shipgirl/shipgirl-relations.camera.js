export const MIN_ZOOM = 0.08;
export const MAX_ZOOM = 3.5;
export const CLASS_LABEL_ZOOM = 0.9;
const HIT_SLACK_PX = 3;
const TOUCH_SLACK_PX = 12;
const TOUCH_PICK_ZOOM = 0.4; // below this a fingertip covers many dots; every nation fits a phone above it
const LABEL_HEADROOM = 60; // world px above the top nations for their names

const clampZoom = (k) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, k));

export function toScreen(cam, x, y, W, H) {
    return [(x - cam.x) * cam.k + W / 2, (y - cam.y) * cam.k + H / 2];
}

export function toWorld(cam, sx, sy, W, H) {
    return [(sx - W / 2) / cam.k + cam.x, (sy - H / 2) / cam.k + cam.y];
}

export function fitCamera({ x0, y0, x1, y1 }, W, H) {
    const top = y0 - LABEL_HEADROOM;
    return {
        x: (x0 + x1) / 2,
        y: (top + y1) / 2,
        k: clampZoom(Math.min(W / (x1 - x0 + 120), (H - 60) / (y1 - top + 120))),
    };
}

export function zoomAt(cam, sx, sy, factor, W, H) {
    const [wx, wy] = toWorld(cam, sx, sy, W, H);
    const k = clampZoom(cam.k * factor);
    return { x: wx - (sx - W / 2) / k, y: wy - (sy - H / 2) / k, k };
}

export function hitNode(nodes, wx, wy, k, touch = false) {
    if (touch && k < TOUCH_PICK_ZOOM) return null;
    let best = null, reach = (touch ? TOUCH_SLACK_PX : HIT_SLACK_PX) / k;
    for (const n of nodes) {
        const d = Math.hypot(n.x - wx, n.y - wy) - n.r;
        if (d <= reach) { best = n; reach = d; }
    }
    return best;
}

export function rectsOverlap(a, b) {
    return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

export function rectHitsCircle(b, cx, cy, r) {
    const nx = Math.max(b.x0, Math.min(cx, b.x1)), ny = Math.max(b.y0, Math.min(cy, b.y1));
    return (nx - cx) ** 2 + (ny - cy) ** 2 < r * r;
}

export function pinLabel(x, y, w, size, box, W, H) {
    let px = x;
    const lo = Math.max(box.x0, 0) + w / 2 + 8, hi = Math.min(box.x1, W) - w / 2 - 8;
    if (lo <= hi) px = Math.max(lo, Math.min(x, hi));
    else px = Math.max(w / 2 + 8, Math.min(x, W - w / 2 - 8));
    const py = Math.max(size + 10, Math.min(y, Math.min(box.y1, H) - 6));
    return { x: px, y: py, pinned: px !== x || py !== y };
}

export function pointInHull(hull, x, y) {
    let inside = false;
    const n = hull.length / 2;
    for (let a = 0, b = n - 1; a < n; b = a++) {
        const xa = hull[a * 2], ya = hull[a * 2 + 1], xb = hull[b * 2], yb = hull[b * 2 + 1];
        if ((ya > y) !== (yb > y) && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
    }
    return inside;
}
