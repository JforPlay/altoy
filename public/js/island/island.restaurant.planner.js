import { getStorageItem, setStorageItem, showToast, escapeHtml, setupModal, openModal, closeModal } from '../utils.js';
import { itemImg } from './island.ui.js';
import { renderSeasonBadge } from './island.season-map.js';
import { RESTAURANT_ICONS, aggregateIngredients, groupIngredientsByLocation } from './island.restaurant.calc.js';

'use strict';

const PLAN_KEY = 'island-restaurant-planner-plan-v2';
const PRESETS_KEY = 'island-restaurant-planner-presets-v2';
const MENU_MODAL = 'planner-menu-modal';
const PRESET_MODAL = 'planner-preset-modal';

const SLOT_COUNT = 4;
const PRESET_NUMBERS = [1, 2, 3, 4, 5];
const MAX_COUNT = 999;
const LOCATION_ORDER = ['비옥한 농지', '향기로운 과수원', '초록색 모밭', '한가로운 목장', '지도에서 채집'];

/** The restaurant tab's state: the game data. */
let data;

const state = {
    plan: {},                // { [restaurantId]: { globalCount, slots: [{ formulaId }] } }
    presets: {},             // { [restaurantId]: { [1..5]: the same } }
    shop: null,              // the restaurant an open dialog belongs to
    slot: 0
};

const byId = (id) => document.getElementById(id);

export function setup(stateRef) {
    data = stateRef;
    loadSaved();

    const view = byId('restaurant-planner-view');
    view.addEventListener('click', onViewClick);
    view.addEventListener('input', (e) => {
        if (!e.target.matches('.planner-count')) return;
        const count = Math.min(MAX_COUNT, parseInt(e.target.value.replace(/\D/g, ''), 10) || 0);
        if (e.target.value && e.target.value !== String(count)) e.target.value = count;
        planOf(e.target).globalCount = count;
        commitPlan();
    });

    setupModal(MENU_MODAL, { onClose: () => focusInShop(`[data-slot="${state.slot}"]`) });
    setupModal(PRESET_MODAL, { onClose: focusPresetButton });
    byId('planner-menu-body').addEventListener('click', onMenuModalClick);
    byId('planner-preset-body').addEventListener('click', onPresetModalClick);

    // Another tab, or a Drive download in this one: the next change would write the old plan over it.
    window.addEventListener('storage', (e) => {
        if (e.key !== PLAN_KEY && e.key !== PRESETS_KEY) return;
        loadSaved();
        renderPlanner();
    });
}

function readSaved(key) {
    try {
        return JSON.parse(getStorageItem(key, '{}')) || {};
    } catch (error) {
        console.warn(`[Restaurant] Could not read ${key}:`, error);
        return {};
    }
}

/** A clean copy of a saved plan or preset; without one, an empty plan. */
function toEntry(saved) {
    return {
        globalCount: Number.isFinite(saved?.globalCount) ? saved.globalCount : 1,
        slots: Array.from({ length: SLOT_COUNT }, (_, i) => ({ formulaId: saved?.slots?.[i]?.formulaId || '' }))
    };
}

function loadSaved() {
    const plan = readSaved(PLAN_KEY);
    const presets = readSaved(PRESETS_KEY);
    data.shops.forEach(({ id }) => {
        state.plan[id] = toEntry(plan[id]);
        state.presets[id] = Object.fromEntries(PRESET_NUMBERS
            .filter(number => presets[id]?.[number])
            .map(number => [number, toEntry(presets[id][number])]));
    });
}

const shopOf = (element) => {
    const { restaurantId } = element.closest('.planner-shop').dataset;
    return data.shops.find(shop => String(shop.id) === restaurantId);
};
const planOf = (element) => state.plan[shopOf(element).id];
const menuOf = (formulaId) => data.menus.find(menu => String(menu.formulaId) === String(formulaId));

// A dialog redraws the view under it, and with it the button that opened the dialog: `restoreFocus` finds nothing.
const focusInShop = (selector) => byId('planner-shops')
    .querySelector(`[data-restaurant-id="${state.shop.id}"] ${selector}`).focus();
const focusPresetButton = () => focusInShop('[data-action="presets"]');

function commitPlan() {
    setStorageItem(PLAN_KEY, JSON.stringify(state.plan));
    renderNeeds();
}

function onViewClick(e) {
    const button = e.target.closest('button');
    if (!button) return;
    const { slot, step, action } = button.dataset;

    if (action === 'reset') {
        if (!confirm('모든 레스토랑의 메뉴와 수량을 초기화하시겠습니까?')) return;
        data.shops.forEach(({ id }) => { state.plan[id] = toEntry(); });
        commitPlan();
        renderPlanner();
    } else if (action === 'presets') {
        state.shop = shopOf(button);
        renderPresets();
        openModal(PRESET_MODAL, { focusFirst: true });
    } else if (step) {
        const plan = planOf(button);
        plan.globalCount = Math.max(0, Math.min(MAX_COUNT, plan.globalCount + Number(step)));
        button.parentElement.querySelector('.planner-count').value = plan.globalCount;
        commitPlan();
    } else if (slot) {
        state.shop = shopOf(button);
        state.slot = Number(slot);
        renderMenuModal();
        openModal(MENU_MODAL, { focusFirst: true });
    }
}

function onMenuModalClick(e) {
    const button = e.target.closest('button');
    if (!button) return;
    const { slot, pick } = button.dataset;
    const { slots } = state.plan[state.shop.id];

    if (slot) {
        state.slot = Number(slot);
    } else {
        const wasEmpty = !slots[state.slot].formulaId;
        slots[state.slot].formulaId = pick;
        // Filling a restaurant goes slot by slot; a menu that was replaced stays open.
        const next = slots.findIndex(({ formulaId }) => !formulaId);
        if (pick && wasEmpty && next >= 0) state.slot = next;
        commitPlan();
        renderShops();
    }
    renderMenuModal();
    byId('planner-menu-body').querySelector(pick ? `[data-pick="${pick}"]` : `[data-slot="${state.slot}"]`).focus({ preventScroll: true });
}

function onPresetModalClick(e) {
    const button = e.target.closest('button');
    if (!button) return;
    const { preset, action } = button.dataset;
    const { id, name } = state.shop;
    const presets = state.presets[id];

    if (action === 'load') {
        state.plan[id] = toEntry(presets[preset]);
        commitPlan();
        renderShops();
        closeModal(PRESET_MODAL, { onClose: focusPresetButton });
        showToast(`${name} 프리셋 ${preset}을(를) 불러왔습니다.`, 'success');
        return;
    }
    if (action === 'save') {
        if (presets[preset] && !confirm(`프리셋 ${preset}에 저장된 내용을 현재 구성으로 바꾸시겠습니까?`)) return;
        presets[preset] = toEntry(state.plan[id]);
    } else {
        if (!confirm(`프리셋 ${preset}을(를) 비우시겠습니까?`)) return;
        delete presets[preset];
    }
    setStorageItem(PRESETS_KEY, JSON.stringify(state.presets));
    renderShops();
    renderPresets();
    byId('planner-preset-body').querySelector(`[data-preset="${preset}"][data-action="save"]`).focus();
}

export function renderPlanner() {
    byId('restaurant-planner-view').innerHTML = `
        <div class="planner-layout-grid">
            <div class="planner-bar">
                <p>레스토랑마다 메뉴와 생산 수량을 정하면 필요한 원자재를 모두 더해 보여줍니다.</p>
                <button type="button" class="btn btn-outline btn-sm" data-action="reset">
                    <span class="material-symbols-outlined" aria-hidden="true">restart_alt</span>
                    초기화
                </button>
            </div>
            <div class="planner-shops" id="planner-shops"></div>
            <aside class="isl-detail planner-needs scroll-styled" id="planner-needs"></aside>
        </div>
    `;
    renderShops();
    renderNeeds();
}

function renderShops() {
    byId('planner-shops').innerHTML = data.shops.map(shop => {
        const { globalCount, slots } = state.plan[shop.id];
        const name = escapeHtml(shop.name);
        const savedCount = Object.keys(state.presets[shop.id]).length;
        return `
            <section class="isl-group planner-shop" data-restaurant-id="${shop.id}">
                <header class="isl-group-head planner-shop-head">
                    <span class="material-symbols-outlined" aria-hidden="true">${RESTAURANT_ICONS[shop.id] || 'restaurant'}</span>
                    <h3 class="isl-title">${name}</h3>
                    <button type="button" class="btn btn-outline btn-sm" data-action="presets" aria-label="${name} 프리셋">
                        <span class="material-symbols-outlined" aria-hidden="true">bookmarks</span>
                        프리셋${savedCount ? ` ${savedCount}` : ''}
                    </button>
                </header>
                <div class="planner-slots">${slots.map(slotButton).join('')}</div>
                <div class="planner-quantity" role="group" aria-label="${name} 생산 수량">
                    <span>메뉴당 생산 수량</span>
                    <button type="button" class="btn btn-outline btn-sm" data-step="-1" aria-label="줄이기"><span class="material-symbols-outlined" aria-hidden="true">remove</span></button>
                    <input type="text" inputmode="numeric" maxlength="3" class="search-input planner-count" value="${globalCount}" aria-label="${name} 메뉴당 생산 수량" autocomplete="off">
                    <button type="button" class="btn btn-outline btn-sm" data-step="1" aria-label="늘리기"><span class="material-symbols-outlined" aria-hidden="true">add</span></button>
                </div>
            </section>
        `;
    }).join('');
}

function slotButton({ formulaId }, index) {
    const menu = menuOf(formulaId);
    if (!menu) {
        return `
            <button type="button" class="planner-slot is-empty" data-slot="${index}">
                <span class="material-symbols-outlined" aria-hidden="true">add</span>
                <span>메뉴 선택</span>
            </button>
        `;
    }
    const item = data.items[menu.itemId];
    return `
        <button type="button" class="planner-slot" data-slot="${index}">
            ${itemImg(item)}
            <span>${escapeHtml(item.name)}</span>
            ${renderSeasonBadge(menu.itemId)}
        </button>
    `;
}

function renderMenuModal() {
    const { slots } = state.plan[state.shop.id];
    const body = byId('planner-menu-body');
    body.innerHTML = `
        <div class="planner-slots">${slots.map(slotButton).join('')}</div>
        <p class="picker-target">
            <span>${escapeHtml(state.shop.name)} <b>${state.slot + 1}번째 메뉴</b></span>
            <button type="button" class="btn btn-outline btn-sm" data-pick="" ${slots[state.slot].formulaId ? '' : 'disabled'}>비우기</button>
        </p>
        <div class="picker-options">
            ${data.menus.filter(menu => menu.shop === state.shop).map(menu => {
        const item = data.items[menu.itemId];
        const needs = {};
        addIngredients(needs, menu.formulaId, 1);
        return `
                <button type="button" class="picker-option" data-pick="${menu.formulaId}">
                    ${itemImg(item)}
                    <span class="picker-name">${escapeHtml(item.name)} ${renderSeasonBadge(menu.itemId)}</span>
                    <span class="picker-needs">${Object.values(needs).map(need => itemImg(need)).join('')}</span>
                </button>
            `;
    }).join('')}
        </div>
    `;
    body.querySelectorAll('[data-slot]').forEach((button, i) => button.setAttribute('aria-pressed', String(i === state.slot)));
    body.querySelectorAll('.picker-option').forEach(option => {
        option.setAttribute('aria-pressed', String(option.dataset.pick === String(slots[state.slot].formulaId)));
    });
}

function renderPresets() {
    const presets = state.presets[state.shop.id];
    byId('planner-preset-body').innerHTML = `
        <p class="picker-target"><b>${escapeHtml(state.shop.name)}</b></p>
        ${PRESET_NUMBERS.map(number => {
        const saved = presets[number];
        const menus = saved ? saved.slots.map(({ formulaId }) => menuOf(formulaId)).filter(Boolean) : [];
        const button = (action, label, isPrimary = false) => `<button type="button" class="btn ${isPrimary ? 'btn-primary' : 'btn-outline'} btn-sm" data-preset="${number}" data-action="${action}" aria-label="프리셋 ${number} ${label}">${label}</button>`;
        return `
            <div class="preset-row">
                <b>${number}</b>
                <span class="preset-menus">
                    ${saved ? `${menus.map(menu => itemImg(data.items[menu.itemId])).join('')}<span>× ${saved.globalCount}</span>` : '비어 있음'}
                </span>
                <span class="preset-actions">${saved ? button('load', '불러오기', true) : ''}${button('save', '저장')}${saved ? button('clear', '비우기') : ''}</span>
            </div>
        `;
    }).join('')}
    `;
}

/** Down to what is grown or gathered: categories 1 and 2 are not taken apart any further. */
function addIngredients(needs, formulaId, count) {
    const tree = window.IslandEngine.buildRecipeDependencyTree(
        formulaId, data.recipeIndex, data.recipeCategoryIndex, data.dependencyGraph, data.shopPurchaseData,
        { quantityMultiplier: count, shouldStopRecursion: (id, category) => category === '1' || category === '2' }
    );
    if (tree) aggregateIngredients(tree, needs);
}

function renderNeeds() {
    const needs = {};
    Object.values(state.plan).forEach(({ globalCount, slots }) => slots.forEach(({ formulaId }) => {
        if (formulaId && globalCount > 0) addIngredients(needs, formulaId, globalCount);
    }));
    const order = (location) => (LOCATION_ORDER.indexOf(location) + 1) || LOCATION_ORDER.length + 1;
    const groups = Object.entries(groupIngredientsByLocation(needs)).sort(([a], [b]) => order(a) - order(b));

    byId('planner-needs').innerHTML = `
        <h3 class="isl-title">필요 원자재</h3>
        ${groups.length ? groups.map(([location, items]) => `
            <section class="isl-section">
                <div class="isl-section-head"><h4>${escapeHtml(location)}</h4><span class="rule"></span></div>
                <div class="planner-needs-grid">
                    ${items.map(item => `
                        <div>
                            ${itemImg(item)}
                            <b>${Math.ceil(item.quantity).toLocaleString()}</b>
                            <span>${escapeHtml(item.name)}</span>
                        </div>
                    `).join('')}
                </div>
            </section>
        `).join('') : '<p class="isl-desc">메뉴를 고르면 필요한 원자재가 여기에 모입니다.</p>'}
    `;
}
