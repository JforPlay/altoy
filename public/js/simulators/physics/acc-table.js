/**
 * The raw `acceleration` field is a serialised Lua mixed table, in two shapes:
 * [{flip,t,u,v}, ...] - acceleration records
 * {1:{t,u,v}, 2:{...}, tracker:{...}} or {circle:{...}} / {orbit:{...}} - a named kind, optionally with
 * numeric-keyed records
 * Return fresh {t,u,v} objects: reverseAcceleration flips their u in place.
 */

function shouldFlipV(barrageAngle) {
  if (barrageAngle == null) return false;
  const normalized = ((barrageAngle % 360) + 360) % 360;
  return normalized > 0 && normalized < 180;
}

export function parseAccTable(acceleration, barrageAngle = null) {
  const table = { accels: [], tracker: null, circle: null, orbit: null };
  if (!acceleration || typeof acceleration !== 'object') return table;

  const rawRecords = [];
  if (Array.isArray(acceleration)) {
    for (const entry of acceleration) {
      if (!entry) continue;
      if (entry.tracker != null) table.tracker = entry.tracker;
      else if (entry.circle != null) table.circle = entry.circle;
      else if (entry.orbit != null) table.orbit = entry.orbit;
      else rawRecords.push(entry);
    }
  } else {
    for (const key of Object.keys(acceleration)) {
      const value = acceleration[key];
      if (key === 'tracker') table.tracker = value;
      else if (key === 'circle') table.circle = value;
      else if (key === 'orbit') table.orbit = value;
      else if (value) rawRecords.push(value);
    }
  }

  const flipV = shouldFlipV(barrageAngle);
  for (const r of rawRecords) {
    const v = r.v ?? 0;
    table.accels.push({
      t: r.t ?? 0,
      u: r.u ?? 0,
      v: (r.flip && flipV) ? -v : v,
    });
  }
  table.accels.sort((a, b) => a.t - b.t);
  return table;
}
