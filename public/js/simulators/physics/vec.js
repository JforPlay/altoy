export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function magnitude(v) {
  return Math.sqrt(v.x * v.x + v.y * v.y);
}

export function sqrDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function normalize(v) {
  const len = Math.sqrt(v.x * v.x + v.y * v.y);
  return len === 0 ? { x: 0, y: 0 } : { x: v.x / len, y: v.y / len };
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y;
}

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function scale(v, k) {
  return { x: v.x * k, y: v.y * k };
}

/**
 * The game's RotateY (battlebulletunit.lua:93-98) on the core's {x, y} plane, where y is the game's z:
 * RotateY(v, a) = (v.x*cos + v.z*sin, v.y, v.z*cos - v.x*sin)
 */
export function rotate(v, cos, sin) {
  return {
    x: v.x * cos + v.y * sin,
    y: v.y * cos - v.x * sin,
  };
}
