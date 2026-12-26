import {
    loadPageData, renderStatus, getStorageItem, setStorageItem, debounce, escapeHtml, dataForToyUrl
} from '../utils.js';
import { itemFrame, itemImg, renderFacts, statusBadge } from './island.ui.js';
import { getItemSeason, getSeasonThematicName, renderSeasonBadge, windowStatus } from './island.season-map.js';
import { autoFigures, categoryNames } from './island.resource.render.js';
import { findRecipeCategoryById } from './island.resource.tree.js';
import { toCount, openSeason, seasonRewards, materialPoints, listItems } from './island.season-calc.model.js';

'use strict';

const QUANTITIES_KEY = 'island-season-quantities';
const OWNED_POINTS_KEY = 'island-season-owned-points';
const SORT_COLUMNS = { name: '이름', pt_num: 'Pt', gain: '순수익', perMinute: '분당' };

const state = {
    items: {},
    ptItems: [],
    recipeIds: {},
    season: null,
    rewards: [],
    quantities: {},
    ownedPoints: 0,
    category: 'all',
    sort: 'pt_num',
    isDescending: true,
    query: ''
};

const byId = (id) => document.getElementById(id);

async function init(sharedData) {
    // 순수익 is the 자원 tab's own figure, so its recipes have to be there first.
    const producedBy = await loadPageData(
        async () => {
            await window.IslandEngine.loadModule('resources');
            // `loadModule` reports a failure but does not throw.
            const { producedBy } = window.ResourceModule.getDependencyGraph();
            if (!Object.keys(producedBy).length) throw new Error('No recipes loaded');
            return producedBy;
        },
        byId('season-calc-list'),
        {
            loadingMessage: '아이템을 불러오는 중...',
            errorMessage: '시즌 계산기 데이터를 불러오지 못했습니다.',
            contextLabel: '[SeasonCalc]'
        }
    );
    if (!producedBy) return;

    state.items = sharedData.items;
    state.season = openSeason(sharedData.seasons, Date.now());
    state.rewards = seasonRewards(state.season, state.items);
    state.ownedPoints = toCount(getStorageItem(OWNED_POINTS_KEY, '0'));
    state.quantities = loadQuantities();

    const recipes = window.ResourceModule.getRecipeIndex();
    state.ptItems = Object.values(state.items).filter(item => item.pt_num > 0).map(item => {
        const recipe = recipes[producedBy[item.id]?.[0]];
        const figures = recipe && autoFigures(recipe).auto;
        if (recipe) state.recipeIds[item.id] = recipe.id;
        return {
            ...item,
            category: recipe ? findRecipeCategoryById(recipe.id) : 'none',
            isCurrentSeason: Boolean(getItemSeason(item.id)?.isCurrent),
            gain: figures?.netGain ?? null,
            perMinute: figures?.netGainPerMin ?? null
        };
    });

    renderSeason();
    renderOptions();
    renderRewards();
    renderList();
    renderProgress();
    setupEventListeners();
}

function loadQuantities() {
    try {
        return JSON.parse(getStorageItem(QUANTITIES_KEY, '{}')) || {};
    } catch (e) {
        console.warn('[SeasonCalc] Could not read the saved quantities:', e);
        return {};
    }
}

function setupEventListeners() {
    const list = byId('season-calc-list');
    list.addEventListener('input', (e) => {
        if (!e.target.matches('.calc-quantity')) return;
        const row = e.target.closest('.calc-item');
        const id = row.dataset.itemId;
        const count = readCount(e.target);
        if (count > 0) state.quantities[id] = count;
        else delete state.quantities[id];
        setStorageItem(QUANTITIES_KEY, JSON.stringify(state.quantities));
        // Only this row changes: a new list would drop the focused input mid-number.
        row.classList.toggle('active', count > 0);
        row.querySelector('.calc-subtotal').textContent = subtotal(id);
        renderProgress();
    });
    list.addEventListener('click', (e) => {
        const link = e.target.closest('[data-recipe-id]');
        if (link) openRecipe(link.dataset.recipeId);
        const column = e.target.closest('[data-sort]');
        if (column) sortBy(column.dataset.sort);
    });

    byId('calc-owned-points').addEventListener('input', (e) => {
        state.ownedPoints = readCount(e.target);
        setStorageItem(OWNED_POINTS_KEY, String(state.ownedPoints));
        renderProgress();
    });

    byId('calc-category').addEventListener('change', (e) => {
        state.category = e.target.value;
        renderList();
    });

    const search = byId('calc-search');
    const applySearch = () => {
        state.query = search.value;
        renderList();
    };
    search.addEventListener('input', debounce(applySearch, 300));
    search.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        search.value = '';
        applySearch();
    });

    byId('calc-clear').addEventListener('click', () => {
        if (!confirm('모든 수량을 초기화하시겠습니까?')) return;
        state.quantities = {};
        setStorageItem(QUANTITIES_KEY, '{}');
        renderList();
        renderProgress();
    });
}

function readCount(input) {
    const count = toCount(input.value);
    if (/\D/.test(input.value)) input.value = count || '';
    return count;
}

/** The open column turns around; another one starts at its useful end: the highest figure, or ㄱ. */
function sortBy(key) {
    state.isDescending = key === state.sort ? !state.isDescending : key !== 'name';
    state.sort = key;
    renderList();
    // The list was rebuilt, and the pressed button with it.
    byId('season-calc-list').querySelector(`[data-sort="${key}"]`).focus({ preventScroll: true });
}

async function openRecipe(recipeId) {
    await window.IslandEngine.activateTab('resources');
    window.ResourceModule.selectRecipe(Number(recipeId));
}

function subtotal(itemId) {
    const count = state.quantities[itemId];
    return count > 0 ? `${(state.items[itemId].pt_num * count).toLocaleString()} Pt` : '';
}

/** The season data puts both ends in the maintenance: before noon is its end, noon its start. */
function seasonPeriod([start, end]) {
    const text = ([[year, month, day], [hour]]) =>
        `${year}.${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')} 점검 ${hour < 12 ? '후' : '전'}`;
    return `${text(start)} ~ ${text(end)}`;
}

function renderSeason() {
    const { id, name, time } = state.season;
    byId('calc-season-name').innerHTML =
        `${escapeHtml(name.replace(/^아일랜드 /, ''))} ${statusBadge(windowStatus(time, Date.now()))}`;
    byId('calc-season-facts').innerHTML = renderFacts([getSeasonThematicName(id), seasonPeriod(time)].filter(Boolean));
    byId('calc-owned-points').value = state.ownedPoints || '';
}

function renderOptions() {
    const options = (entries) => entries
        .map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`).join('');
    byId('calc-category').innerHTML = options([
        ['all', '전체 아이템'],
        ['entered', '수량을 입력한 아이템'],
        ...(state.ptItems.some(item => item.isCurrentSeason) ? [['season', `${state.season.name_short} 특산품`]] : []),
        ...Object.entries(categoryNames).filter(([id]) => /^\d/.test(id)).map(([id, name]) => [id, name.split(' (')[0]]),
        ['none', '레시피 없는 재료']
    ]);
}

function renderRewards() {
    byId('season-calc-rewards').innerHTML = state.rewards.map(reward => `
        <div class="isl-row calc-reward">
            ${itemFrame(dataForToyUrl(`${reward.icon}.webp`), reward.name, reward.rarity, 'isl-row-icon')}
            <span class="isl-row-name">${escapeHtml(reward.name)} <b>×${reward.count}</b></span>
            <span class="isl-row-meta">
                ${reward.isFeatured ? '<span class="material-symbols-outlined calc-featured" title="주요 보상">stars</span>' : ''}
                <span>${reward.target.toLocaleString()} Pt</span>
            </span>
            <span class="material-symbols-outlined calc-reached" aria-label="달성">check_circle</span>
        </div>
    `).join('');
}

function figure(label, value, minimumFractionDigits = 0) {
    if (value === null) return '<span class="calc-figure is-empty"></span>';
    const text = `${value > 0 ? '+' : ''}${value.toLocaleString(undefined, { minimumFractionDigits, maximumFractionDigits: 2 })}`;
    return `<span class="calc-figure ${value < 0 ? 'is-loss' : ''}"><span class="calc-label">${label}</span> <b>${text}</b></span>`;
}

function sortButton([key, label]) {
    const isOn = key === state.sort;
    const order = key === 'name' ? ['ㄱ-ㅎ', 'ㅎ-ㄱ'] : ['낮은순', '높은순'];
    return `
        <button type="button" class="calc-sort ${isOn ? 'is-on' : ''}" data-sort="${key}" aria-pressed="${isOn}"
                title="${label} 정렬${isOn ? ` (${order[Number(state.isDescending)]})` : ''}">
            ${label}${isOn ? `<span class="material-symbols-outlined" aria-hidden="true">${state.isDescending ? 'arrow_downward' : 'arrow_upward'}</span>` : ''}
        </button>
    `;
}

function renderList() {
    const container = byId('season-calc-list');
    const items = listItems(state.ptItems, state);
    byId('calc-count').textContent = `아이템 ${items.length}개`;
    container.scrollTop = 0;

    if (!items.length) {
        const isBlank = state.category === 'entered' && !state.query.trim();
        renderStatus(container, isBlank ? '수량을 입력한 아이템이 없습니다' : '검색 결과가 없습니다', 'empty',
            { icon: isBlank ? 'inventory_2' : 'search_off' });
        return;
    }

    container.innerHTML = `
        <div class="calc-columns" role="group" aria-label="정렬">
            ${Object.entries(SORT_COLUMNS).map(sortButton).join('')}
            <span aria-hidden="true">수량</span><span aria-hidden="true">합계</span>
        </div>
        ${items.map(item => {
        const name = escapeHtml(item.name);
        const recipeId = state.recipeIds[item.id];
        const count = state.quantities[item.id];
        return `
            <div class="isl-row calc-item ${count > 0 ? 'active' : ''}" data-item-id="${item.id}">
                ${itemImg(item, 'isl-row-icon')}
                <span class="isl-row-name">
                    ${recipeId
        ? `<button type="button" class="calc-link" data-recipe-id="${recipeId}" title="자원 탭에서 레시피 보기">${name}<span class="material-symbols-outlined" aria-hidden="true">open_in_new</span></button>`
        : name}
                    ${renderSeasonBadge(item.id)}
                </span>
                <span class="isl-row-meta">
                    <span class="calc-figure"><b>${item.pt_num.toLocaleString()}</b><span class="calc-label"> Pt</span></span>
                    ${figure('순수익', item.gain)}
                    ${figure('분당', item.perMinute, 2)}
                </span>
                <input type="text" inputmode="numeric" maxlength="7" class="search-input calc-quantity" value="${count || ''}"
                       placeholder="0" aria-label="${name} 수량" autocomplete="off">
                <span class="calc-subtotal">${subtotal(item.id)}</span>
            </div>
        `;
    }).join('')}
    `;
}

function renderProgress() {
    const materials = materialPoints(state.quantities, state.items);
    const total = state.ownedPoints + materials;
    const goal = state.rewards.at(-1).target;
    const reached = state.rewards.filter(reward => total >= reward.target).length;
    const next = state.rewards[reached];

    byId('calc-total').textContent = total.toLocaleString();
    byId('calc-goal').textContent = `/ ${goal.toLocaleString()} Pt`;
    byId('calc-breakdown').innerHTML = renderFacts([
        `보유 <b>${state.ownedPoints.toLocaleString()}</b>`,
        `아이템 ${Object.keys(state.quantities).length}종 <b>${materials.toLocaleString()}</b>`
    ]);
    byId('calc-next').innerHTML = next
        ? `다음 보상 <b>${escapeHtml(next.name)} ×${next.count}</b> · <b>${(next.target - total).toLocaleString()} Pt</b> 남음`
        : '모든 보상을 달성했습니다';
    byId('calc-bar').style.setProperty('--progress', Math.min(total / goal, 1));
    byId('calc-reached-count').innerHTML = `<b>${reached}</b> / ${state.rewards.length} 달성`;
    byId('calc-clear').disabled = !Object.keys(state.quantities).length;

    const list = byId('season-calc-rewards');
    const rows = [...list.children];
    rows.forEach((row, i) => {
        row.classList.toggle('is-reached', i < reached);
        row.classList.toggle('active', i === reached);
    });
    // Not `scrollIntoView`: it would move the page as well.
    const shown = rows[Math.min(reached, rows.length - 1)];
    list.scrollTop = shown.offsetTop - rows[0].offsetTop - shown.offsetHeight;
}

export { init };
