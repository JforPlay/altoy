/**
 * The pool is built on the first open, never at page boot. Results render PAGE_SIZE cards at a time:
 * raw.githubusercontent.com throttles image bursts (429) and then serves permanent placeholders, so never
 * draw all ~2,400 portraits at once.
 */

import {
    DATA_FOR_TOY_BASE, IMG_FALLBACKS, createImgElement, fetchJSONWithCache,
    setupModal, openModal, closeModal, renderStatus, loadPageData,
    requireElements, toggleElement, hideElement, debounce, normalizeRomanNumerals
} from '../utils.js';
import { getSkinFilterData } from './skin.data.js';

const MODAL_ID = 'skin-search-modal';

/** Cards rendered per page. See the file header: this bounds the image burst. */
const PAGE_SIZE = 120;

const SKIN_ICON_BASE = `${DATA_FOR_TOY_BASE}/skin_icon`;

const SHIP_LITE_URL = 'data/ship_info_lite.json';
const SHIP_TYPE_MAP_URL = 'data/mapping/ship_type_mapping.json';

const byKo = (a, b) => a.localeCompare(b, 'ko');

const els = {};

const state = {
    onPick: null,
    ready: false,
    dataPromise: null,
    pool: [],
    filtered: [],
    shown: 0
};

async function loadShipTypes() {
    const [ships, typeMap] = await Promise.all([
        fetchJSONWithCache(SHIP_LITE_URL),
        fetchJSONWithCache(SHIP_TYPE_MAP_URL)
    ]);

    const byGid = new Map();
    for (const ship of ships || []) {
        // Upstream type_name carries a stray trailing space on at least one type
        // ('잠모 '), which would otherwise split the <option> list and the match.
        const name = String(typeMap?.[String(ship.type)]?.type_name || '').trim();
        if (name) byGid.set(Number(ship.gid), name);
    }
    return byGid;
}

async function buildPool() {
    const { pool, filters } = getSkinFilterData();
    if (pool.length === 0) throw new Error('skin index not loaded yet');

    const shipTypes = await loadShipTypes().catch((e) => {
        console.warn('[skin search] 함종 data unavailable, hiding that filter', e);
        return null;
    });

    const typeNames = new Set();
    for (const row of pool) {
        row.search = normalizeRomanNumerals(`${row.charName} ${row.skinName}`).toLowerCase();
        row.shipType = shipTypes?.get(row.gid) || '';
        if (row.shipType) typeNames.add(row.shipType);
    }

    return { pool, filters, shipTypes: shipTypes ? [...typeNames].sort(byKo) : null };
}

function ensureData() {
    if (state.dataPromise) return state.dataPromise;

    els.results.setAttribute('aria-busy', 'true');
    state.dataPromise = loadPageData(buildPool, els.results, {
        loadingMessage: '스킨 목록을 불러오는 중...',
        errorMessage: '스킨 목록을 불러오지 못했습니다.',
        contextLabel: 'Skin search'
    }).then((data) => {
        els.results.setAttribute('aria-busy', 'false');
        if (data) applyData(data);
        return data;
    });

    return state.dataPromise;
}

function applyData({ pool, filters, shipTypes }) {
    state.pool = pool;

    if (shipTypes) {
        fillSelect(els.shipType, shipTypes);
    } else {
        hideElement(els.shipType.closest('.sdv-search-field') || els.shipType);
    }
    fillSelect(els.rarity, filters.rarities);          // already N → UR, not alphabetical
    fillSelect(els.nation, [...filters.nations].sort(byKo));
    fillSelect(els.gimmick, filters.tags);
    fillSelect(els.type, filters.types);

    state.ready = true;
    render();
}

function fillSelect(select, values) {
    for (const value of values) select.add(new Option(value, value));
}

/**
 * The name box is a plain substring match, NOT the combobox's Fuse index: a fuzzy hit that leaves an
 * unrelated 함순이 in the grid reads as a bug.
 */
function getFiltered() {
    const name = normalizeRomanNumerals(els.name.value.trim()).toLowerCase();
    const shipType = els.shipType.value;
    const rarity = els.rarity.value;
    const nation = els.nation.value;
    const gimmick = els.gimmick.value;
    const type = els.type.value;

    return state.pool.filter((row) => {
        if (name && !row.search.includes(name)) return false;
        if (shipType && row.shipType !== shipType) return false;
        if (rarity && row.rarity !== rarity) return false;
        if (nation && row.nation !== nation) return false;
        if (gimmick && !row.tagList.includes(gimmick)) return false;
        if (type && row.type !== type) return false;
        return true;
    });
}

function render() {
    if (!state.ready) return;

    state.filtered = getFiltered();
    state.shown = 0;
    els.results.replaceChildren();

    if (state.filtered.length === 0) {
        renderStatus(els.results, '조건에 맞는 스킨이 없습니다.', 'empty');
        updateFoot();
        return;
    }
    appendPage();
}

function appendPage() {
    const next = state.filtered.slice(state.shown, state.shown + PAGE_SIZE);
    const frag = document.createDocumentFragment();
    next.forEach((row, i) => frag.appendChild(makeCard(row, state.shown + i)));
    els.results.appendChild(frag);
    state.shown += next.length;
    updateFoot();
}

function makeCard(row, idx) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'sdv-card card-hover';
    if (row.rarity) card.classList.add(`rarity-${row.rarity}`);
    card.dataset.idx = String(idx);
    card.title = `${row.charName} · ${row.skinName}`;

    const thumb = document.createElement('span');
    thumb.className = 'sdv-card-thumb';
    thumb.appendChild(createImgElement(
        `${SKIN_ICON_BASE}/${row.clientId}.webp`,
        row.skinName,
        { className: 'sdv-card-img', fallback: IMG_FALLBACKS.DEFAULT }
    ));
    if (row.rarity) {
        const tier = document.createElement('span');
        // `.rarity-badge`, not `.rarity-tint`: the tint is a 20% wash of --r, invisible over bright skin
        // portraits.
        tier.className = 'sdv-card-rarity rarity-badge';
        tier.textContent = row.rarity;
        thumb.appendChild(tier);
    }
    card.appendChild(thumb);

    const name = document.createElement('span');
    name.className = 'sdv-card-name';
    name.textContent = row.charName;
    card.appendChild(name);

    const skin = document.createElement('span');
    skin.className = 'sdv-card-skin';
    // A base skin's name IS the character name; printing it twice reads as a bug.
    // The element still renders so every card keeps the same height.
    skin.textContent = row.skinName === row.charName ? '' : row.skinName;
    card.appendChild(skin);

    return card;
}

function updateFoot() {
    const chars = new Set(state.filtered.map((row) => row.charName));
    els.count.textContent = `함순이 ${chars.size}명 · 스킨 ${state.filtered.length}개`;
    els.random.disabled = state.filtered.length === 0;
    toggleElement(els.more, state.shown < state.filtered.length);
}

export function initSearchModal({ onPick } = {}) {
    Object.assign(els, {
        browseBtn: document.getElementById('skin-browse-btn'),
        name: document.getElementById('sf-name'),
        shipType: document.getElementById('sf-shiptype'),
        rarity: document.getElementById('sf-rarity'),
        nation: document.getElementById('sf-nation'),
        gimmick: document.getElementById('sf-gimmick'),
        type: document.getElementById('sf-type'),
        results: document.getElementById('sf-results'),
        more: document.getElementById('sf-more'),
        count: document.getElementById('sf-count'),
        random: document.getElementById('sf-random')
    });
    if (!requireElements(els, 'Skin search modal')) return;

    state.onPick = typeof onPick === 'function' ? onPick : null;
    els.random.disabled = true;

    const collapse = () => els.browseBtn.setAttribute('aria-expanded', 'false');
    setupModal(MODAL_ID, { restoreFocus: true, onClose: collapse });

    els.browseBtn.addEventListener('click', () => {
        els.browseBtn.setAttribute('aria-expanded', 'true');
        openModal(MODAL_ID, { focusFirst: false });
        els.name.focus();
        ensureData();
    });

    [els.shipType, els.rarity, els.nation, els.gimmick, els.type]
        .forEach((select) => select.addEventListener('change', render));

    // Debounced because Korean IME composition fires `input` per jamo.
    els.name.addEventListener('input', debounce(render, 160));

    els.more.addEventListener('click', appendPage);

    els.results.addEventListener('click', (e) => {
        const card = e.target.closest('.sdv-card');
        if (!card) return;
        const row = state.filtered[Number(card.dataset.idx)];
        if (row) pick(row);
    });

    els.random.addEventListener('click', () => {
        if (state.filtered.length === 0) return;
        pick(state.filtered[Math.floor(Math.random() * state.filtered.length)]);
    });
}

function pick(row) {
    collapseAndClose();
    if (state.onPick) state.onPick(row.charName, row.skinName);
}

function collapseAndClose() {
    els.browseBtn.setAttribute('aria-expanded', 'false');
    closeModal(MODAL_ID, { restoreFocus: true });
}
