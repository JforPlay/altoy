import {
    fetchJSON, loadPageData, renderStatus, getStorageItem, setStorageItem, showElement, hideElement, formatTime,
    escapeHtml, dataForToyUrl
} from '../utils.js';
import { itemImg, renderFacts, section, sortHeads } from './island.ui.js';
import { renderSeasonBadge } from './island.season-map.js';
import {
    RANK_COEFFICIENTS, RANK_NAMES, ATTRIBUTE_NAMES, ATTRIBUTE_RANK_VALUES, EVENT_BONUSES, RESTAURANT_ICONS,
    setup as setupCalc, calculateProfit, hasSecondShipgirl, listMenus
} from './island.restaurant.calc.js';

'use strict';

const RANK_KEY = 'island-restaurant-rank';
const EVENTS_KEY = 'island-restaurant-events';
const SHIPGIRL_KEYS = { 1: 'island-restaurant-shipgirl1', 2: 'island-restaurant-shipgirl2' };

const RANK_ICONS = { bronze: 'rank_tong', silver: 'rank_yin', gold: 'rank_jin', diamond: 'rank_zuanshi' };
const SORT_COLUMNS = { name: '메뉴', price: '판매가', cost: '비용', profit: '순이익', sales: '판매 수', total: '총수익' };
/** 경영 counts for every menu and is saved as `main`; the others by their id, for the menus that name them. */
const STATS = [
    ['main', '경영'],
    ...ATTRIBUTE_NAMES.map((name, i) => [i + 1, name]).filter(([, name]) => name !== '경영')
];

/** The calculation and the planner read the game data from here. */
const state = {
    items: {},
    shops: [],
    menus: [],               // [{ shop, itemId, formulaId }]
    recipeIndex: {},
    recipeCategoryIndex: {},
    dependencyGraph: {},
    shopPurchaseData: {},
    rank: 'silver',
    events: [],
    shipgirl1Attr: {},
    shipgirl2Attr: {},
    costCache: {},
    salesCache: {},
    view: '',                // a restaurant id, 'all' or 'planner'
    formulaId: null,
    sort: 'total',
    isDescending: true
};

setupCalc(state);

const byId = (id) => document.getElementById(id);

let plannerModule = null;
let plannerModulePromise = null;
let plannerViewPromise = null;
let plannerImportFailures = 0;

async function init(sharedData) {
    const data = await loadPageData(
        () => Promise.all([
            fetchJSON('data/island/island_manage_restaurant.json'),
            fetchJSON('data/island/recipes.json'),
            fetchJSON('data/island/island_shop_goods.json')
        ]),
        byId('restaurant-menu-list'),
        {
            loadingMessage: '메뉴를 불러오는 중...',
            errorMessage: '레스토랑 데이터를 불러오지 못했습니다.',
            contextLabel: '[Restaurant]'
        }
    );
    if (!data) return;

    const [restaurants, recipesData, shopGoods] = data;
    const recipes = window.IslandEngine.normalizeArrayFields(recipesData);
    state.items = sharedData.items;
    state.shops = Object.values(restaurants).filter(shop => shop.item_id);
    state.menus = state.shops.flatMap(shop => shop.item_id.map(([itemId, formulaId]) => ({ shop, itemId, formulaId })));
    Object.assign(state, window.IslandEngine.buildRecipeIndices(recipes));
    state.dependencyGraph = window.IslandEngine.buildDependencyGraph(recipes);
    state.shopPurchaseData = window.IslandEngine.buildShopDataIndex(shopGoods);
    state.view = String(state.shops[0].id);

    loadPreferences();
    renderTabs();
    renderSettings();
    renderMenus();
    setupEventListeners();
}

function readJSON(key, fallback) {
    try {
        return JSON.parse(getStorageItem(key, 'null')) ?? fallback;
    } catch (error) {
        console.warn(`[Restaurant] Could not read ${key}:`, error);
        return fallback;
    }
}

function loadPreferences() {
    const rank = getStorageItem(RANK_KEY, '');
    if (RANK_COEFFICIENTS[rank]) state.rank = rank;
    // Old saves may list several events; the last ticked one counted.
    state.events = readJSON(EVENTS_KEY, []).filter(key => EVENT_BONUSES[key]).slice(-1);
    const lowest = Object.fromEntries(STATS.map(([key]) => [key, 'E']));
    state.shipgirl1Attr = { ...lowest, ...readJSON(SHIPGIRL_KEYS[1], {}) };
    state.shipgirl2Attr = { ...lowest, ...readJSON(SHIPGIRL_KEYS[2], {}) };
}

function setupEventListeners() {
    byId('restaurant-tabs').addEventListener('click', (e) => {
        const tab = e.target.closest('.restaurant-tab');
        if (tab) selectView(tab.dataset.restaurantId);
    });

    const settings = byId('restaurant-settings');
    settings.addEventListener('click', (e) => {
        const button = e.target.closest('.rank-btn');
        if (!button) return;
        state.rank = button.dataset.rank;
        setStorageItem(RANK_KEY, state.rank);
        applySettings();
    });
    settings.addEventListener('change', ({ target }) => {
        if (target.id === 'restaurant-event') {
            state.events = target.value ? [target.value] : [];
            setStorageItem(EVENTS_KEY, JSON.stringify(state.events));
        } else {
            const { shipgirl, stat } = target.dataset;
            const stats = state[`shipgirl${shipgirl}Attr`];
            stats[stat] = target.value;
            setStorageItem(SHIPGIRL_KEYS[shipgirl], JSON.stringify(stats));
        }
        applySettings();
    });

    byId('restaurant-menu-list').addEventListener('click', (e) => {
        const column = e.target.closest('[data-sort]');
        if (column) return sortBy(column.dataset.sort);
        const row = e.target.closest('.menu-row');
        if (row) selectMenu(Number(row.dataset.formulaId));
    });

    byId('restaurant-detail').addEventListener('click', (e) => {
        if (e.target.closest('[data-action="recipe"]')) openRecipe(state.formulaId);
    });

    // Another tab, or a Drive download in this one: the next change would write the old state over it.
    window.addEventListener('storage', (e) => {
        if (![RANK_KEY, EVENTS_KEY, ...Object.values(SHIPGIRL_KEYS)].includes(e.key)) return;
        loadPreferences();
        applySettings();
    });
}

function applySettings() {
    state.salesCache = {};
    paintSettings();
    renderMenus();
}

function selectView(view) {
    state.view = view;
    byId('restaurant-tabs').querySelectorAll('.restaurant-tab').forEach(tab => {
        tab.setAttribute('aria-pressed', String(tab.dataset.restaurantId === view));
    });

    if (view === 'planner') {
        hideElement(byId('restaurant-sales'));
        showElement(byId('restaurant-planner-view'));
        return ensurePlannerView();
    }
    hideElement(byId('restaurant-planner-view'));
    showElement(byId('restaurant-sales'));
    renderMenus();
}

function selectMenu(formulaId) {
    state.formulaId = formulaId;
    byId('restaurant-menu-list').querySelectorAll('.menu-row').forEach(row => {
        const isOpen = Number(row.dataset.formulaId) === formulaId;
        row.classList.toggle('active', isOpen);
        row.setAttribute('aria-pressed', String(isOpen));
    });
    renderDetail();
}

/** The open column turns around; another one starts at its useful end: the highest figure, or ㄱ. */
function sortBy(key) {
    state.isDescending = key === state.sort ? !state.isDescending : key !== 'name';
    state.sort = key;
    renderMenus();
    // The list was rebuilt, and the pressed button with it.
    byId('restaurant-menu-list').querySelector(`[data-sort="${key}"]`).focus({ preventScroll: true });
}

async function openRecipe(formulaId) {
    await window.IslandEngine.activateTab('resources');
    window.ResourceModule.selectRecipe(formulaId);
}

/** From the 자원 tab. */
async function navigateToMenu(formulaId) {
    const menu = state.menus.find(entry => entry.formulaId === Number(formulaId));
    if (!menu) return;
    state.formulaId = menu.formulaId;
    selectView(String(menu.shop.id));
    await window.IslandEngine.activateTab('restaurant');
    byId('restaurant-menu-list').querySelector('.menu-row.active').scrollIntoView({ block: 'center' });
}

function renderTabs() {
    const tabs = [
        ...state.shops.map(shop => [String(shop.id), shop.name, RESTAURANT_ICONS[shop.id] || 'restaurant']),
        ['all', '전체 메뉴', 'restaurant_menu'],
        ['planner', '메뉴 계산기', 'event_note']
    ];
    byId('restaurant-tabs').innerHTML = tabs.map(([id, name, icon]) => `
        <button type="button" class="isl-tab restaurant-tab ${id === 'planner' ? 'planner-tab' : ''}" data-restaurant-id="${id}"
                aria-pressed="${id === state.view}">
            <span class="material-symbols-outlined" aria-hidden="true">${icon}</span>
            ${escapeHtml(name)}
        </button>
    `).join('');
}

function renderSettings() {
    const grades = Object.keys(ATTRIBUTE_RANK_VALUES).map(grade => `<option>${grade}</option>`).join('');
    byId('restaurant-settings').innerHTML = `
        <div>
            <h4 class="sales-label">가게 등급</h4>
            <div class="rank-buttons" role="group" aria-label="가게 등급">
                ${Object.entries(RANK_NAMES).map(([rank, name]) => `
                    <button type="button" class="rank-btn" data-rank="${rank}">
                        ${rankIcon(rank)}
                        ${name}
                    </button>
                `).join('')}
            </div>
        </div>
        <div>
            <h4 class="sales-label">이벤트</h4>
            <div class="filter-field">
                <select id="restaurant-event" class="category-select" aria-label="이벤트">
                    <option value="">없음</option>
                    ${Object.entries(EVENT_BONUSES).map(([key, { name, bonus }]) => `<option value="${key}">${name} +${Math.round(bonus * 100)}%</option>`).join('')}
                </select>
                <span class="material-symbols-outlined filter-field-icon">expand_more</span>
            </div>
        </div>
        <div>
            <h4 class="sales-label">판매 함순이 능력치</h4>
            <table class="sales-stats">
                <thead><tr><td></td>${STATS.map(([, name]) => `<th scope="col">${name}</th>`).join('')}</tr></thead>
                <tbody>
                    ${[1, 2].map(number => `
                        <tr>
                            <th scope="row">함순이 ${number}${number === 2 ? '<small>골드부터</small>' : ''}</th>
                            ${STATS.map(([stat, name]) => `<td><select class="character-rank" data-shipgirl="${number}" data-stat="${stat}" aria-label="함순이 ${number} ${name}">${grades}</select></td>`).join('')}
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;
    paintSettings();
}

function rankIcon(rank) {
    return `<img src="${dataForToyUrl(`island/islandrestaurant/${RANK_ICONS[rank]}.webp`)}" alt="" width="36" height="40">`;
}

function paintSettings() {
    const settings = byId('restaurant-settings');
    settings.querySelectorAll('.rank-btn').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.rank === state.rank));
    });
    byId('restaurant-event').value = state.events[0] || '';
    settings.querySelectorAll('select[data-shipgirl]').forEach(select => {
        const { shipgirl, stat } = select.dataset;
        select.value = state[`shipgirl${shipgirl}Attr`][stat];
        select.dataset.rank = select.value;
        select.disabled = shipgirl === '2' && !hasSecondShipgirl(state.rank);
    });
}

const range = (min, max) => (min === max ? min.toLocaleString() : `${min.toLocaleString()}~${max.toLocaleString()}`);
const salesText = ({ salesCount }) => `${range(salesCount.min, salesCount.max)}개`;
const totalText = ({ profit, salesCount }) => range(profit * salesCount.min, profit * salesCount.max);
const signed = (value) => `${value > 0 ? '+' : ''}${value.toLocaleString()}`;
const gold = (value) => Math.round(value).toLocaleString();

function figure(label, text, className = '') {
    return `<span class="isl-figure ${className}"><span class="isl-label">${label}</span> <b>${text}</b></span>`;
}

function renderMenus() {
    const container = byId('restaurant-menu-list');
    const isAll = state.view === 'all';
    const rows = listMenus(state.menus.filter(menu => isAll || String(menu.shop.id) === state.view), state);
    if (!rows.length) {
        renderStatus(container, '메뉴가 없습니다', 'empty', { icon: 'restaurant_menu' });
        byId('restaurant-detail').hidden = true;
        return;
    }
    if (!rows.some(row => row.formulaId === state.formulaId)) state.formulaId = rows[0].formulaId;

    container.innerHTML = `
        <div class="isl-columns" role="group" aria-label="정렬">${sortHeads(SORT_COLUMNS, state)}</div>
        ${rows.map(row => {
        const isOpen = row.formulaId === state.formulaId;
        return `
            <button type="button" class="isl-row menu-row ${isOpen ? 'active' : ''}" data-formula-id="${row.formulaId}" aria-pressed="${isOpen}">
                ${itemImg(state.items[row.itemId], 'isl-row-icon')}
                <span class="isl-row-name">
                    ${escapeHtml(row.itemName)}
                    ${renderSeasonBadge(row.itemId)}
                    ${isAll ? `<small data-restaurant-id="${row.shop.id}">${escapeHtml(row.shop.name)}</small>` : ''}
                </span>
                <span class="isl-row-meta">
                    ${figure('판매가', gold(row.finalSellPrice), 'is-minor')}
                    ${figure('비용', gold(row.cost), 'is-minor')}
                    ${figure('순이익', signed(row.profit), row.profit < 0 ? 'is-loss' : '')}
                    ${figure('판매', salesText(row))}
                </span>
                <span class="menu-total">${totalText(row)}</span>
            </button>
        `;
    }).join('')}
    `;
    renderDetail();
}

function renderDetail() {
    const menu = state.menus.find(entry => entry.formulaId === state.formulaId);
    const item = state.items[menu.itemId];
    const recipe = state.recipeIndex[menu.formulaId];
    const figures = calculateProfit(menu.itemId, menu.formulaId, state.rank, state.events);
    const stats = [...new Set(['경영', ATTRIBUTE_NAMES[item.sub_attribute?.[0] - 1]])].filter(Boolean);
    const line = (label, value, note = '') => `<div class="menu-line"><span>${label}</span>${note ? `<small>${note}</small>` : ''}<b>${value}</b></div>`;

    const detail = byId('restaurant-detail');
    detail.hidden = false;
    detail.innerHTML = `
        <header class="isl-head">
            ${itemImg(item, 'isl-head-art')}
            <div class="isl-headline">
                <h3 class="isl-title">${escapeHtml(item.name)}</h3>
                <p class="isl-facts">${renderFacts([escapeHtml(menu.shop.name), recipe?.workload ? formatTime(recipe.workload) : ''].filter(Boolean), renderSeasonBadge(menu.itemId))}</p>
            </div>
        </header>
        ${section('1개당', `
            ${line('판매가', gold(figures.finalSellPrice), figures.eventBonus ? `기본 ${gold(figures.baseSellPrice)} +${Math.round(figures.eventBonus * 100)}%` : '')}
            ${line('제작 비용', gold(figures.cost), '자동 생산')}
            ${line('순이익', signed(figures.profit), `이익률 ${figures.profitMargin}%`)}
        `)}
        ${section('등급별 총수익', Object.entries(RANK_NAMES).map(([rank, name]) => {
        const row = calculateProfit(menu.itemId, menu.formulaId, rank, state.events);
        return `
            <div class="menu-line menu-rank ${rank === state.rank ? 'is-current' : ''}">
                ${rankIcon(rank)}<span>${name}</span><small>${salesText(row)}</small><b>${totalText(row)}</b>
            </div>
        `;
    }).join('') + `<p class="menu-note">판매 수에 영향을 주는 능력치: <b>${stats.join(', ')}</b></p>`)}
        ${recipe ? section('재료', `
            <div class="isl-node">
                ${recipe.commission_cost.map(([id, count]) => `
                    <div class="isl-node-item">
                        ${itemImg(state.items[id])}
                        <div class="isl-node-stack">
                            <div class="isl-node-qty">${count}</div>
                            <div class="isl-node-name">${escapeHtml(state.items[id]?.name || `Item ${id}`)}</div>
                        </div>
                    </div>
                `).join('')}
            </div>
            <button type="button" class="btn btn-outline btn-sm" data-action="recipe">
                <span class="material-symbols-outlined" aria-hidden="true">menu_book</span>
                자원 탭에서 레시피 보기
            </button>
        `) : ''}
    `;
}

function loadPlannerModule() {
    if (plannerModule) return Promise.resolve(plannerModule);
    if (plannerModulePromise) return plannerModulePromise;

    // Browsers retain failed module-map entries by URL. Keep the normal first
    // request canonical, then use a distinct URL only when a retry is needed.
    const importPromise = plannerImportFailures === 0
        ? import('./island.restaurant.planner.js')
        : import(`./island.restaurant.planner.js?retry=${plannerImportFailures}`);

    plannerModulePromise = importPromise
        .then(module => {
            module.setup(state);
            plannerModule = module;
            return module;
        })
        .catch(error => {
            plannerImportFailures += 1;
            plannerModulePromise = null;
            throw error;
        });

    return plannerModulePromise;
}

/**
 * A failed attempt keeps this promise pending until the user retries, so re-selecting the sub-tab does not
 * start a second loader.
 */
function ensurePlannerView() {
    if (plannerModule) {
        plannerModule.renderPlanner();
        return Promise.resolve();
    }

    plannerViewPromise ??= loadPageData(loadPlannerModule, byId('restaurant-planner-view'), {
        loadingMessage: '메뉴 계산기를 불러오는 중...',
        errorMessage: '메뉴 계산기를 불러오지 못했습니다.',
        retryLabel: '다시 시도',
        contextLabel: 'Island restaurant planner'
    }).then(module => module?.renderPlanner()).finally(() => {
        plannerViewPromise = null;
    });
    return plannerViewPromise;
}

export { init, navigateToMenu };
