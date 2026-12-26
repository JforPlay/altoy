import {
    fetchJSON, formatTime, openModal, closeModal, setupModal, renderStatus,
    getStorageItem, setStorageItem
} from '../utils.js';
import {
    CONSTANTS,
    setup as setupTree,
    findRecipeById, findRecipeCategoryById
} from './island.resource.tree.js';
import {
    categoryNames,
    setup as setupRender,
    autoFigures, renderCategoryFilter, renderRecipeList, renderRecipeDetail,
    renderEmptyDetail, renderEmptyChain,
    renderForestTree
} from './island.resource.render.js';
import { itemImg } from './island.ui.js';

'use strict';

const STORAGE_KEY_LINKS_POSITION = 'island-links-position';
const LINKS_POSITIONS = ['inline', 'pinned'];

const state = {
    recipes: {},
    items: {},
    shopPurchaseData: {},  // { item_id: [required_item_id, cost, pack_size] }
    recipeIndex: {},
    recipeCategoryIndex: {},
    dependencyGraph: {
        producedBy: {},
        usedBy: {}
    },
    selectedRecipe: null,
    selectedCategory: '1',
    searchQuery: '',
    linksPosition: 'inline',
    menuRecipeIds: new Set()
};

setupTree(state);
setupRender(state);

async function init(sharedData) {
    if (sharedData && sharedData.items) {
        state.items = sharedData.items;
    }

    const [recipesData, shopData, restaurantData] = await Promise.all([
        fetchJSON('data/island/recipes.json'),
        fetchJSON('data/island/island_shop_goods.json'),
        fetchJSON('data/island/island_manage_restaurant.json')
    ]);
    state.menuRecipeIds = new Set(Object.values(restaurantData)
        .flatMap(r => (r.item_id || []).map(([, formulaId]) => String(formulaId))));

    state.recipes = window.IslandEngine.normalizeArrayFields(recipesData);

    state.shopPurchaseData = window.IslandEngine.buildShopDataIndex(shopData);

    const { recipeIndex, recipeCategoryIndex } = window.IslandEngine.buildRecipeIndices(state.recipes);
    state.recipeIndex = recipeIndex;
    state.recipeCategoryIndex = recipeCategoryIndex;

    state.dependencyGraph = window.IslandEngine.buildDependencyGraph(state.recipes);

    state.linksPosition = loadLinksPosition();
    applyLinksPosition();

    // Must run after the dependency graph is built.
    buildSeasonalItemsCategory();

    const seasonal = window.IslandEngine.buildRecipeIndices({ '시즌템': state.recipes['시즌템'] });
    state.recipeIndex = { ...seasonal.recipeIndex, ...recipeIndex };
    state.recipeCategoryIndex = { ...seasonal.recipeCategoryIndex, ...recipeCategoryIndex };

    renderCategoryFilter();
    renderRecipeList();
    renderEmptyDetail();
    renderEmptyChain();

    setupEventListeners();
}

function loadLinksPosition() {
    const stored = getStorageItem(STORAGE_KEY_LINKS_POSITION, 'inline');
    return LINKS_POSITIONS.includes(stored) ? stored : 'inline';
}

function applyLinksPosition() {
    document.querySelector('.resource-layout')?.setAttribute('data-links', state.linksPosition);
}

function setLinksPosition(next) {
    if (!LINKS_POSITIONS.includes(next) || next === state.linksPosition) return;

    state.linksPosition = next;
    setStorageItem(STORAGE_KEY_LINKS_POSITION, next);
    applyLinksPosition();

    document.querySelectorAll('#links-position-toggle [data-links-position]').forEach(btn => {
        const isOn = btn.dataset.linksPosition === next;
        btn.classList.toggle('is-active', isOn);
        btn.setAttribute('aria-pressed', String(isOn));
    });
}

function buildSeasonalItemsCategory() {
    const seasonalItems = Object.entries(state.items)
        .filter(([id]) => {
            const itemId = parseInt(id);
            return itemId >= 4000 && itemId <= 4999;
        })
        .map(([id, itemData]) => parseInt(id));

    const seasonalRecipes = [];

    seasonalItems.forEach(itemId => {
        const itemInfo = window.IslandEngine.getItemInfo(itemId);

        const producingRecipes = state.dependencyGraph.producedBy[itemId] || [];

        const isInShop = state.shopPurchaseData[itemId] !== undefined;

        const isPickup = !isInShop && producingRecipes.length === 0;

        if (producingRecipes.length > 0) {
            const mainRecipe = state.recipeIndex[producingRecipes[0]];
            if (mainRecipe) {
                const seasonalRecipe = {
                    ...mainRecipe,
                    _isSeasonalView: true,
                    _seasonalItemId: itemId,
                    _allRecipes: producingRecipes,
                    _isPickup: false,
                    _isShop: isInShop
                };
                seasonalRecipes.push(seasonalRecipe);
                return;
            }
        }

        const syntheticRecipe = {
            id: `seasonal_${itemId}`,
            name: itemInfo.name,
            item_id: itemId,
            workload: 0,
            ship_exp: 0,
            stamina_cost: 0,
            commission_cost: [],
            commission_product: [[itemId, 1]],
            production_limit: 0,
            _isSeasonalView: true,
            _seasonalItemId: itemId,
            _isPickup: isPickup,
            _isShop: isInShop,
            _allRecipes: []
        };

        seasonalRecipes.push(syntheticRecipe);
    });

    state.recipes['시즌템'] = seasonalRecipes;
}

function setupEventListeners() {
    setupModal('dependency-modal', { closeButtonSelector: '.btn-close', restoreFocus: true });

    const categorySelect = document.getElementById('recipe-category-select');
    categorySelect?.addEventListener('change', (e) => {
        state.selectedCategory = e.target.value;
        state.selectedRecipe = null;
        renderRecipeList();
        renderEmptyDetail();
    });

    const forestButton = document.getElementById('recipe-forest-btn');
    forestButton?.addEventListener('click', showRecipeForest);

    const linksToggle = document.getElementById('links-position-toggle');
    linksToggle?.addEventListener('click', (e) => {
        const button = e.target.closest('[data-links-position]');
        if (button) setLinksPosition(button.dataset.linksPosition);
    });

    const searchInput = document.getElementById('recipe-search');
    let searchTimeout;
    searchInput?.addEventListener('input', (e) => {
        const query = e.target.value;

        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
            state.searchQuery = query;
            renderRecipeList();
        }, CONSTANTS.DEBOUNCE_DELAY);
    });

    const recipeList = document.getElementById('recipe-list');
    recipeList?.addEventListener('click', (e) => {
        const card = e.target.closest('.recipe-card');
        if (!card) return;

        const recipeId = card.dataset.recipeId;
        let recipe = state.recipeIndex[recipeId];
        if (!recipe) {
            recipe = findRecipeById(parseInt(recipeId));
        }
        if (!recipe && state.selectedCategory === '시즌템') {
            recipe = state.recipes['시즌템']?.find(r => r.id === recipeId);
        }
        if (recipe) {
            state.selectedRecipe = recipe;
            renderRecipeList();
            renderRecipeDetail(recipe);
        }
    });

    document.addEventListener('click', (e) => {
        const actionEl = e.target.closest('[data-action]');
        if (actionEl) {
            const action = actionEl.dataset.action;
            const recipeId = parseInt(actionEl.dataset.recipeId, 10);
            // The forest-root chip lives inside `<summary>`, whose default click toggles the parent
            // `<details>`.
            if (actionEl.classList.contains('forest-root-chip')) e.preventDefault();

            if (Number.isFinite(recipeId)) {
                switch (action) {
                    case 'view-in-restaurant':   viewInRestaurant(recipeId);   return;
                    case 'show-upstream':        showUpstream(recipeId);       return;
                    case 'show-downstream':      showDownstream(recipeId);     return;
                    case 'select-tree-recipe':   selectRecipeFromTree(recipeId); return;
                    case 'select-modal-recipe':  selectRecipeFromModal(recipeId); return;
                }
            }
        }
    });
}

function selectRecipe(recipeId) {
    let recipe = state.recipeIndex[recipeId];
    if (!recipe && typeof recipeId === 'number') {
        recipe = findRecipeById(recipeId);
    }
    if (!recipe) {
        recipe = state.recipes['시즌템']?.find(r => r.id === recipeId);
    }
    if (!recipe) return;

    const category = findRecipeCategoryById(recipeId) || (recipe._isSeasonalView ? '시즌템' : null);

    if (category && category !== state.selectedCategory) {
        state.selectedCategory = category;
        const categorySelect = document.getElementById('recipe-category-select');
        if (categorySelect) {
            categorySelect.value = category;
        }
        renderRecipeList();
    }

    state.selectedRecipe = recipe;
    renderRecipeList();
    renderRecipeDetail(recipe);

    setTimeout(() => {
        const recipeCard = document.querySelector(`.recipe-card[data-recipe-id="${recipeId}"]`);
        if (recipeCard) {
            recipeCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, 100);
}

function selectRecipeFromTree(recipeId) {
    selectRecipe(recipeId);
}

async function viewInRestaurant(recipeId) {
    if (!window.IslandEngine?.loadModule) return;

    await window.IslandEngine.loadModule('restaurant');

    const restaurants = window.RestaurantModule?.getRestaurantsForRecipe?.(recipeId) || [];
    if (restaurants.length > 0) {
        window.RestaurantModule.navigateToMenu(recipeId);
    }
}

function showRelatedRecipes(recipeId, direction) {
    const recipe = findRecipeById(recipeId);
    if (!recipe) return;

    const isUpstream = direction === 'upstream';
    const items = isUpstream
        ? (recipe.commission_cost || []).map(([id]) => id)
        : (recipe.commission_product || []).map(([id]) => id);

    const relatedRecipes = [];

    items.forEach(itemId => {
        const relatedIds = isUpstream
            ? state.dependencyGraph.producedBy[itemId] || []
            : state.dependencyGraph.usedBy[itemId] || [];

        relatedIds.forEach(relatedId => {
            const relatedRecipe = findRecipeById(relatedId);
            if (relatedRecipe && !relatedRecipes.find(r => r.id === relatedId)) {
                relatedRecipes.push({
                    recipe: relatedRecipe,
                    itemId: itemId,
                    itemInfo: window.IslandEngine.getItemInfo(itemId)
                });
            }
        });
    });

    const title = isUpstream
        ? `필요한 재료를 생산하는 레시피 (${relatedRecipes.length})`
        : `이 레시피의 생산물을 사용하는 레시피 (${relatedRecipes.length})`;

    showDependencyModal(title, relatedRecipes, direction, recipe);
}

function showUpstream(recipeId) {
    showRelatedRecipes(recipeId, 'upstream');
}

function showDownstream(recipeId) {
    showRelatedRecipes(recipeId, 'downstream');
}

function showDependencyModal(title, recipes, direction, sourceRecipe) {
    const modal = document.getElementById('dependency-modal');
    const modalTitle = document.getElementById('modal-title');
    const modalContent = document.getElementById('modal-content');

    if (!modal || !modalTitle || !modalContent) return;

    modalTitle.textContent = title;

    if (recipes.length === 0) {
        renderStatus(
            modalContent,
            direction === 'upstream'
                ? '이 레시피는 재료가 필요 없거나, 재료를 생산하는 레시피가 없습니다.'
                : '이 레시피의 생산물을 사용하는 레시피가 없습니다.',
            'empty',
            { icon: 'search_off' }
        );
    } else {
        const groupedByItem = {};
        recipes.forEach(({ recipe, itemId, itemInfo }) => {
            if (!groupedByItem[itemId]) {
                groupedByItem[itemId] = {
                    itemInfo,
                    recipes: []
                };
            }
            groupedByItem[itemId].recipes.push(recipe);
        });

        modalContent.innerHTML = `
            <div class="modal-recipe-groups">
                ${Object.entries(groupedByItem).map(([itemId, { itemInfo, recipes: groupRecipes }]) => `
                    <div class="modal-recipe-group">
                        <div class="modal-item-header">
                            <div class="modal-item-icon">
                                ${itemImg(itemInfo)}
                            </div>
                            <div class="modal-item-info">
                                <h4>${itemInfo.name}</h4>
                                <p>${direction === 'upstream' ? '이 아이템을 생산하는 레시피' : '이 아이템을 사용하는 레시피'} (${groupRecipes.length})</p>
                            </div>
                        </div>
                        <div class="modal-recipe-list">
                            ${groupRecipes.map(recipe => {
            const recipeItem = window.IslandEngine.getItemInfo(recipe.item_id);
            return `
                                    <div class="modal-recipe-card" data-recipe-id="${recipe.id}">
                                        <div class="modal-recipe-icon">
                                            ${itemImg(recipeItem)}
                                        </div>
                                        <div class="modal-recipe-info">
                                            <div class="modal-recipe-name">${recipe.name || recipeItem.name}</div>
                                            <div class="modal-recipe-meta">
                                                <span>${formatTime(recipe.workload)}</span>
                                                <span>${recipe.ship_exp} EXP</span>
                                                <span class="modal-recipe-category">${categoryNames[findRecipeCategoryById(recipe.id)] || '알 수 없음'}</span>
                                            </div>
                                        </div>
                                        <button class="btn btn-primary modal-select-btn" data-action="select-modal-recipe" data-recipe-id="${recipe.id}">
                                            <span class="material-symbols-outlined">arrow_forward</span>
                                        </button>
                                    </div>
                                `;
        }).join('')}
                        </div>
                    </div>
                `).join('')}
            </div>

            <div class="modal-source-info">
                <span class="material-symbols-outlined">info</span>
                <span>현재 선택된 레시피: <strong>${sourceRecipe.name || window.IslandEngine.getItemInfo(sourceRecipe.item_id).name}</strong></span>
            </div>
        `;
    }

    openModal('dependency-modal');
}

function showRecipeForest() {
    const modal = document.getElementById('dependency-modal');
    const modalTitle = document.getElementById('modal-title');
    const modalContent = document.getElementById('modal-content');
    if (!modal || !modalTitle || !modalContent) return;

    modalTitle.textContent = '전체 레시피 트리';

    const categorySections = Object.entries(state.recipes).map(([categoryId, recipes]) => `
        <details class="forest-category" data-category="${categoryId}" open>
            <summary class="forest-category-header">
                <span class="material-symbols-outlined">chevron_right</span>
                ${categoryNames[categoryId] || '카테고리'}
                <span class="forest-category-count">${recipes.length}개</span>
            </summary>
            <div class="forest-category-body">
                ${recipes.map(recipe => renderForestTree(recipe)).join('')}
            </div>
        </details>
    `).join('');

    modalContent.innerHTML = `
        <div class="forest-container">
            ${categorySections}
        </div>
    `;

    openModal('dependency-modal');
}

function closeDependencyModal() {
    closeModal('dependency-modal');
}

function selectRecipeFromModal(recipeId) {
    closeDependencyModal();
    selectRecipe(recipeId);
}

window.ResourceModule = {
    init,
    selectRecipe,
    selectRecipeFromTree,
    viewInRestaurant,
    showUpstream,
    showDownstream,
    closeModal: closeDependencyModal,
    selectRecipeFromModal,
    autoFigures,
    getDependencyGraph: () => state.dependencyGraph,
    getRecipes: () => state.recipes,
    getRecipeIndex: () => state.recipeIndex
};

export {
    init,
    selectRecipe,
    selectRecipeFromTree,
    viewInRestaurant,
    showUpstream,
    showDownstream,
    closeDependencyModal as closeModal,
    selectRecipeFromModal,
    autoFigures
};
