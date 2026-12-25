import { normalizeRomanNumerals } from '../utils.js';

export function resolveShip(ships, { gid, name } = {}) {
    if (!Array.isArray(ships)) return null;

    if (gid !== undefined && gid !== null && gid !== '') {
        const g = String(gid);
        const byGid = ships.find(s => s && s.gid !== undefined && s.gid !== null && String(s.gid) === g);
        if (byGid) return byGid;
    }

    if (name) {
        const exact = ships.find(s => s && s.name === name);
        if (exact) return exact;

        const norm = normalizeRomanNumerals(String(name).trim());
        if (norm) {
            const byNorm = ships.find(
                s => s && s.name && normalizeRomanNumerals(String(s.name).trim()) === norm
            );
            if (byNorm) return byNorm;
        }
    }

    return null;
}
