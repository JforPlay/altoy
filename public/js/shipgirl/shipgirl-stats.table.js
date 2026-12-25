'use strict';

/**
 * shipgirl-stats.table.js
 * Sortable, paginated ranking tables for the ship info and skin info tabs.
 * Renders column headers (with click-to-sort), per-page rows with ship icons,
 * rarity chips, and stat/skin count cells, plus a page-number pagination strip.
 */

import { createImgElement, IMG_FALLBACKS, shipIconUrl } from '../utils.js';
import {
    getNationalityName,
    getShipTypeName,
} from './shipgirl-stats.data.js';

// ===== Constants =====

const ROWS_PER_PAGE = 50;

// Inverted (rarest=highest) for descending table sort; not utils.RARITY_ORDER.
const RARITY_ORDER = { UR: 5, SSR: 4, SR: 3, R: 2, N: 1 };

// ===== Column Definitions =====

/** @type {Array<{key: string, label: string, sortKey?: string, className?: string, sortable?: boolean, isStat?: boolean, hidden?: boolean}>} */
const SHIP_COLUMNS = [
    { key: 'compare', label: '', className: 'col-compare', sortable: false },
    { key: 'icon', label: '', sortable: false },
    { key: 'name', label: '이름', sortKey: 'name' },
    { key: 'rarity', label: '등급', sortKey: 'rarity' },
    { key: 'nationality', label: '진영', sortKey: 'nationality' },
    { key: 'type', label: '함종', sortKey: 'type' },
    { key: 'health', label: '내구', sortKey: 'health', isStat: true },
    { key: 'firepower', label: '포격', sortKey: 'firepower', isStat: true },
    { key: 'torpedo', label: '뇌장', sortKey: 'torpedo', isStat: true },
    { key: 'antiair', label: '대공', sortKey: 'antiair', isStat: true },
    { key: 'aviation', label: '항공', sortKey: 'aviation', isStat: true },
    { key: 'reload', label: '장전', sortKey: 'reload', isStat: true },
    { key: 'accuracy', label: '명중', sortKey: 'accuracy', isStat: true },
    { key: 'evasion', label: '기동', sortKey: 'evasion', isStat: true },
    { key: 'speed', label: '항속', sortKey: 'speed', isStat: true, hidden: true },
    { key: 'luck', label: '행운', sortKey: 'luck', isStat: true, hidden: true },
    { key: 'asw', label: '대잠', sortKey: 'asw', isStat: true, hidden: true },
];

/** @type {Array<{key: string, label: string, sortKey?: string, className?: string, sortable?: boolean}>} */
const SKIN_COLUMNS = [
    { key: 'compare', label: '', className: 'col-compare', sortable: false },
    { key: 'icon', label: '', sortable: false },
    { key: 'name', label: '이름', sortKey: 'name' },
    { key: 'rarity', label: '등급', sortKey: 'rarity' },
    { key: 'nationality', label: '진영', sortKey: 'nationality' },
    { key: 'total', label: '총 스킨', sortKey: 'skin.total' },
    { key: 'L2D', label: 'L2D', sortKey: 'skin.L2D' },
    { key: 'L2D+', label: 'L2D+', sortKey: 'skin.L2D+' },
    { key: '듀얼', label: '듀얼', sortKey: 'skin.듀얼' },
    { key: '쁘띠모션', label: '쁘띠모션', sortKey: 'skin.쁘띠모션' },
    { key: 'totalGems', label: '총 다이아', sortKey: 'skin.totalGems' },
    { key: 'latestDate', label: '최근 스킨', sortKey: 'skin.latestDate' },
    { key: 'daysSinceLast', label: '경과일', sortKey: 'skin.daysSinceLast' },
];

// ===== State =====

let state;

export function setup(stateRef) {
    state = stateRef;
    state.shipSort = { key: 'name', dir: 'asc' };
    state.skinSort = { key: 'skin.total', dir: 'desc' };
    state.shipPage = 1;
    state.skinPage = 1;
    state.shipExpanded = false;
}

// ===== Cell Builders =====

/**
 * Render the 등급 cell: the effective rarity (개조-bumped when the toggle is on)
 * plus a PR/DR marker for research ships. The two are separate badges because
 * PR/DR refines a rarity rather than replacing it — a PR ship is still SSR.
 *
 * @param {HTMLElement} td
 * @param {Object} entry - shipStats entry
 */
function appendRarityCell(td, entry) {
    const rarity = entry.rarity ?? '';
    const span = document.createElement('span');
    span.className = `table-rarity rarity-${rarity}`;
    span.textContent = rarity;
    td.appendChild(span);

    if (entry.research) {
        const badge = document.createElement('span');
        badge.className = 'table-research';
        badge.dataset.research = entry.research;
        badge.textContent = entry.research;
        td.appendChild(badge);
    }
}

function appendCompareCell(td, entry) {
    const shipId = String(entry.ship?.id ?? '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'compare-check';
    cb.dataset.ship = shipId;
    cb.checked = state.compareList.includes(shipId);
    cb.setAttribute('aria-label', `${entry.displayName} 비교 선택`);
    td.appendChild(cb);
}

function appendIconCell(td, entry) {
    td.appendChild(createImgElement(shipIconUrl(entry.ship?.shipyard), entry.ship?.name ?? '', {
        className: 'table-ship-icon',
        loading: 'lazy',
        fallback: IMG_FALLBACKS.CARD,
    }));
}

/** A number, greyed out at zero (`zero` is what the cell then shows). */
function fillNumberCell(td, value, zero = 0) {
    td.classList.add('stat-cell');
    td.classList.toggle('stat-zero', value === 0);
    td.textContent = value === 0 ? zero : value;
}

/** Column key → cell writer; a key without one is a plain stat (ship table) or skin count (skin table). */
const CELLS = {
    compare: appendCompareCell,
    icon: appendIconCell,
    name: (td, entry) => { td.textContent = entry.displayName; },
    rarity: appendRarityCell,
    nationality: (td, entry) => { td.textContent = getNationalityName(entry.ship?.nationality); },
    type: (td, entry) => { td.textContent = getShipTypeName(entry.shipType); },
    totalGems: (td, entry) => {
        const gems = entry.skin?.totalGems ?? 0;
        fillNumberCell(td, gems && gems.toLocaleString(), '-');
    },
    latestDate: (td, entry) => { td.textContent = entry.skin?.latestDate || '-'; },
    daysSinceLast: (td, entry) => {
        const days = entry.skin?.daysSinceLast;
        td.textContent = (days != null && days !== '' && days !== -1) ? `${days}일` : '-';
    },
};

// ===== Sort Helpers =====

function getSortValue(entry, sortKey) {
    if (sortKey === 'name') return entry.ship.name;
    if (sortKey === 'rarity') return RARITY_ORDER[entry.rarity] ?? 0;
    if (sortKey === 'nationality') return getNationalityName(entry.ship.nationality);
    if (sortKey === 'type') return getShipTypeName(entry.shipType);

    if (sortKey.startsWith('skin.')) {
        const field = sortKey.slice(5);
        const val = entry.skin ? entry.skin[field] : null;
        return val == null ? -Infinity : val;
    }

    const statVal = entry.combat ? entry.combat[sortKey] : null;
    return statVal == null ? -Infinity : statVal;
}

function sortData(data, sortConfig) {
    const { key, dir } = sortConfig;
    const multiplier = dir === 'asc' ? 1 : -1;

    return [...data].sort((a, b) => {
        const va = getSortValue(a, key);
        const vb = getSortValue(b, key);

        if (typeof va === 'string' && typeof vb === 'string') {
            return multiplier * va.localeCompare(vb, 'ko');
        }

        if (va === -Infinity && vb === -Infinity) return 0;
        if (va === -Infinity) return 1;
        if (vb === -Infinity) return -1;

        return multiplier * (va - vb);
    });
}

// ===== Table Head =====

function renderTableHead(kind, columns, sortConfig) {
    const thead = document.getElementById(`${kind}TableHead`);
    if (!thead) return;

    const tr = document.createElement('tr');

    columns.forEach(col => {
        const th = document.createElement('th');
        if (col.className) th.className = col.className;
        if (col.hidden) th.classList.add('col-hidden');

        th.textContent = col.label;

        const sortable = col.sortable !== false && col.sortKey;
        if (sortable) {
            th.classList.add('sortable');

            if (sortConfig.key === col.sortKey) {
                th.classList.add(sortConfig.dir === 'asc' ? 'sorted-asc' : 'sorted-desc');
            }

            th.addEventListener('click', () => {
                let newDir;
                if (sortConfig.key === col.sortKey) {
                    newDir = sortConfig.dir === 'asc' ? 'desc' : 'asc';
                } else {
                    newDir = col.isStat ? 'desc' : 'asc';
                }

                sortConfig.key = col.sortKey;
                sortConfig.dir = newDir;

                state[`${kind}Page`] = 1;
                renderTable(kind);
            });
        }

        tr.appendChild(th);
    });

    thead.innerHTML = '';
    thead.appendChild(tr);
}

// ===== Pagination =====

function renderPagination(kind, currentPage, totalPages) {
    const container = document.getElementById(`${kind}Pagination`);
    if (!container) return;

    if (totalPages <= 1) {
        container.innerHTML = '';
        return;
    }

    const fragment = document.createDocumentFragment();

    const goToPage = (page) => {
        state[`${kind}Page`] = page;
        renderTable(kind);
        document.getElementById(`${kind}Table`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    const prevBtn = document.createElement('button');
    prevBtn.className = 'btn btn-secondary btn-sm pagination-btn page-prev';
    prevBtn.textContent = '‹';
    prevBtn.disabled = currentPage === 1;
    prevBtn.addEventListener('click', () => { if (currentPage > 1) goToPage(currentPage - 1); });
    fragment.appendChild(prevBtn);

    const pageNumbers = getPageNumbers(currentPage, totalPages);
    pageNumbers.forEach(num => {
        if (num === null) {
            const ellipsis = document.createElement('span');
            ellipsis.className = 'pagination-ellipsis';
            ellipsis.textContent = '…';
            fragment.appendChild(ellipsis);
        } else {
            const btn = document.createElement('button');
            btn.className = 'btn btn-secondary btn-sm pagination-btn' + (num === currentPage ? ' is-active' : '');
            btn.textContent = String(num);
            btn.addEventListener('click', () => goToPage(num));
            fragment.appendChild(btn);
        }
    });

    const nextBtn = document.createElement('button');
    nextBtn.className = 'btn btn-secondary btn-sm pagination-btn page-next';
    nextBtn.textContent = '›';
    nextBtn.disabled = currentPage === totalPages;
    nextBtn.addEventListener('click', () => { if (currentPage < totalPages) goToPage(currentPage + 1); });
    fragment.appendChild(nextBtn);

    container.innerHTML = '';
    container.appendChild(fragment);
}

function getPageNumbers(current, total) {
    if (total <= 7) {
        return Array.from({ length: total }, (_, i) => i + 1);
    }

    const pages = new Set();
    pages.add(1);
    pages.add(total);
    for (let i = Math.max(2, current - 2); i <= Math.min(total - 1, current + 2); i++) {
        pages.add(i);
    }

    const sorted = [...pages].sort((a, b) => a - b);
    const result = [];
    for (let i = 0; i < sorted.length; i++) {
        if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
            result.push(null);
        }
        result.push(sorted[i]);
    }
    return result;
}

// ===== Tables =====

const COLUMNS = { ship: SHIP_COLUMNS, skin: SKIN_COLUMNS };

export const renderShipTable = () => renderTable('ship');
export const renderSkinTable = () => renderTable('skin');

/**
 * Render the ship-info ('ship') or skin-info ('skin') ranking table for its current page
 * and sort state: thead with sort indicators, one page of rows, pagination strip.
 */
function renderTable(kind) {
    const source = state.filteredShipStats || state.shipStats;
    if (!source) return;

    const columns = COLUMNS[kind];
    const sortConfig = state[`${kind}Sort`];
    const sorted = sortData(source, sortConfig);
    const totalPages = Math.max(1, Math.ceil(sorted.length / ROWS_PER_PAGE));
    const page = Math.min(state[`${kind}Page`], totalPages);
    state[`${kind}Page`] = page;

    const countEl = document.getElementById(`${kind}TableCount`);
    if (countEl) countEl.textContent = `${sorted.length}명`;

    if (kind === 'ship') {
        document.getElementById('shipTable')?.classList.toggle('show-expanded', !!state.shipExpanded);
    }

    renderTableHead(kind, columns, sortConfig);

    const tbody = document.getElementById(`${kind}TableBody`);
    if (!tbody) return;

    tbody.replaceChildren(...sorted.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE).map((entry) => {
        const tr = document.createElement('tr');
        tr.dataset.shipId = entry.ship?.id ?? '';
        tr.append(...columns.map((col) => {
            const td = document.createElement('td');
            if (col.className) td.className = col.className;
            if (col.hidden) td.classList.add('col-hidden');
            if (CELLS[col.key]) CELLS[col.key](td, entry);
            else fillNumberCell(td, (col.isStat ? entry.combat : entry.skin)?.[col.key] ?? 0);
            return td;
        }));
        return tr;
    }));

    renderPagination(kind, page, totalPages);
}
