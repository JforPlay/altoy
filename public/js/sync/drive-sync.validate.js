/**
 * Checks only root type and size, on purpose: a consumer's schema change (such as the {v, d} envelope) must
 * not invalidate older exports. A key with no entry is accepted, so an out-of-date validator never drops user
 * data.
 */

// localStorage holds ~5 MB in total; the largest legitimate value (fleetSimSaves) is tens of KB.
export const MAX_VALUE_BYTES = 1024 * 1024;

function tryParse(raw) {
    try { return JSON.parse(raw); }
    catch { return undefined; }
}

/**
 * 'json' = any valid JSON (consumer-owned shape); 'string' = stored raw, size cap only; 'object-or-array' =
 * the consumer accepts both forms.
 */
export const VALUE_KINDS = {
    shipgirlTrackerProgress: 'object',
    shipgirlTrackerSelectedGoal: 'string',
    researchTrackerPinned: 'array',
    shipgirlInvestment: 'object',
    shipgirlTrackerLists: 'object',
    secretaryStoryCompletion: 'object',
    storyReadLog: 'object',
    skinCollection: 'object-or-array',
    'island-restaurant-rank': 'string',
    'island-restaurant-events': 'array',
    'island-restaurant-shipgirl1': 'json',
    'island-restaurant-shipgirl2': 'json',
    'island-restaurant-planner-plan-v2': 'object',
    'island-restaurant-planner-presets-v2': 'object',
    'island-season-quantities': 'object',
    'island-season-owned-points': 'number-string',
    'island-tech-completion': 'object',
    fleetSimSaves: 'object-or-array',
    'bgm-misc-player': 'object',
    recapPicks: 'object',
};

export function validateSyncedValue(key, value) {
    if (typeof value !== 'string') return false;
    if (value.length > MAX_VALUE_BYTES) return false;

    const kind = VALUE_KINDS[key];
    if (!kind) return true;

    switch (kind) {
        case 'string':
            return true;
        case 'number-string':
            return value.trim() !== '' && Number.isFinite(Number(value));
        case 'json':
            return tryParse(value) !== undefined;
        case 'array':
            return Array.isArray(tryParse(value));
        case 'object': {
            const parsed = tryParse(value);
            return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
        }
        case 'object-or-array': {
            const parsed = tryParse(value);
            return typeof parsed === 'object' && parsed !== null;
        }
        default:
            return false;
    }
}
