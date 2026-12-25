import { fetchJSONWithCache } from '../utils.js';

let state;

export function setup(stateRef) {
    state = stateRef;
}

export async function loadBossData() {
    const data = await fetchJSONWithCache('data/boss/boss_data.json', { maxAge: 86400000 });
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('boss_data.json is empty or malformed');
    }
    state.data = data;
    state.list = Object.entries(data).map(([icon, rec]) => ({ icon, ...rec }));
    return data;
}

export function getIdentity(icon) {
    if (!state.data || !icon) return null;
    const rec = state.data[icon];
    return rec ? { icon, ...rec } : null;
}

export function getAllIdentities() {
    return state.list || [];
}

export function getPresentSources() {
    const seen = new Set();
    for (const b of getAllIdentities()) {
        for (const a of b.app) seen.add(a.src);
    }
    return seen;
}
