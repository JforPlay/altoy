import { fetchJSON, resolveUrl, createSearchIndex, ensureFuse, DATA_FOR_TOY_BASE } from '../utils.js';

let state;

const ASSET_BASE = DATA_FOR_TOY_BASE;

export function setup(stateRef) {
    state = stateRef;
}

export async function loadData() {
    const data = await fetchJSON(resolveUrl('data/dorm/dorm_furniture_data.json'));
    if (!data || typeof data !== 'object') {
        throw new Error('Invalid dorm furniture data');
    }

    state.furniture = data.furniture && typeof data.furniture === 'object' ? data.furniture : {};
    state.themes = data.themes && typeof data.themes === 'object' ? data.themes : {};
    // Not awaited: a slow CDN must not hold back the page, and the search has a plain fallback.
    ensureFuse().then(() => {
        state.searchIndex = createSearchIndex(Object.values(state.furniture), {
            keys: ['name', 'desc'],
            threshold: 0.3
        });
    });
    return true;
}

export function getFurniture(id) {
    return state.furniture[id] || null;
}

export function getFurnitureIconUrl(iconName) {
    if (!iconName) return '';
    return `${ASSET_BASE}/furnitureicon/${encodeAssetPath(iconName)}.webp`;
}

export function getFurnitureSpriteUrl(picture) {
    if (!picture) return '';
    return `${ASSET_BASE}/furnitrues/${encodeAssetPath(picture)}.webp`;
}

export function getThemeIconUrl(iconName) {
    if (!iconName) return '';
    return `${ASSET_BASE}/furnitureicon/${encodeAssetPath(iconName)}.webp`;
}

// furnitureicon/ and furnitrues/ in data_for_toy are lowercase-only (the WSL
// pipeline lowercases them; raw URLs are case-sensitive), while the data spells
// folders and names in any case ("KizunaAI/banka", "Cicon").
function encodeAssetPath(path) {
    return String(path)
        .toLowerCase()
        .split('/')
        .map(segment => encodeURIComponent(segment))
        .join('/');
}

export function getThemesSorted() {
    const themed = Object.values(state.themes)
        .map(theme => ({
            ...theme,
            furnitureIds: Array.isArray(theme.furnitureIds) ? theme.furnitureIds : []
        }))
        .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999));

    const themedIds = new Set();
    for (const theme of themed) {
        for (const fid of theme.furnitureIds) {
            themedIds.add(Number(fid));
        }
    }

    const noThemeIds = Object.keys(state.furniture)
        .map(Number)
        .filter(id => !themedIds.has(id));

    if (noThemeIds.length > 0) {
        themed.push({
            id: 0,
            name: '테마 없음',
            desc: '',
            icon: '',
            comfortable: 0,
            order: 9999,
            furnitureIds: noThemeIds
        });
    }

    return themed;
}

export function searchFurniture(query) {
    const trimmed = query.trim();
    if (!trimmed) return null;

    if (state.searchIndex) {
        const results = state.searchIndex.search(trimmed);
        return new Set(results.map(r => r.item.id));
    }

    const normalizedQuery = normalizeSearchText(trimmed);
    const matches = Object.values(state.furniture)
        .filter(item => {
            const haystack = normalizeSearchText(`${item.name || ''} ${item.desc || ''} ${item.typeName || ''}`);
            return haystack.includes(normalizedQuery);
        })
        .map(item => item.id);
    return new Set(matches);
}

function normalizeSearchText(value) {
    return String(value).toLocaleLowerCase();
}
