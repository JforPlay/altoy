import { fetchJSON, showToast, setStorageItem, createSearchIndex, ensureFuse } from '../utils.js';
import { initSeasonMap } from './island.season-map.js';

'use strict';

const state = {
    activeTab: 'characters',
    modules: {},
    sharedData: {
        items: null,
        seasons: null,
        loaded: false
    }
};

const moduleLoadPromises = {};
let sharedDataPromise = null;

const TAB_MODULE_MAP = {
    'characters': {
        key: 'character',
        load: () => import('./island.character.engine.js'),
        module: () => window.CharacterModule
    },
    'technology': {
        key: 'technology',
        load: () => import('./island.technology.engine.js'),
        module: () => window.TechnologyModule
    },
    'quests': {
        key: 'quest',
        load: () => import('./island.quest.engine.js'),
        module: () => window.QuestModule
    },
    'resources': {
        key: 'resource',
        load: () => import('./island.resource.engine.js'),
        module: () => window.ResourceModule
    },
    'restaurant': {
        key: 'restaurant',
        load: () => import('./island.restaurant.engine.js'),
        module: () => window.RestaurantModule
    },
    'season-calc': {
        key: 'seasonCalc',
        load: () => import('./island.season-calc.engine.js'),
        module: () => window.SeasonCalcModule
    },
    'achievements': {
        key: 'achievement',
        load: () => import('./island.achievement.engine.js')
    }
};
const DEFAULT_TAB = 'characters';
const VALID_TAB_NAMES = Object.freeze(Object.keys(TAB_MODULE_MAP));

async function init() {
    try {
        await loadSharedData();
        ensureFuse();
    } catch (error) {
        console.error('[Island] Critical initialization failure:', error);
        showToast('페이지를 불러오는데 실패했습니다. 페이지를 새로고침해주세요.', 'error');
    }
}

function loadSharedData() {
    if (sharedDataPromise) return sharedDataPromise;

    sharedDataPromise = (async () => {
        try {
            const [items, seasons] = await Promise.all([
                fetchJSON('data/island/island_item_data_template.json'),
                fetchJSON('data/island/island_season.json'),
            ]);
            state.sharedData.items = items;
            state.sharedData.seasons = seasons;
            initSeasonMap(seasons, { items });
            state.sharedData.loaded = true;
        } catch (error) {
            console.error('[Island] Failed to load shared data:', error);
            sharedDataPromise = null;
            throw error;
        }
    })();

    return sharedDataPromise;
}

function loadModule(tabName) {
    const safeTabName = normalizeTabName(tabName);
    const config = TAB_MODULE_MAP[safeTabName];
    if (!config) return Promise.resolve();

    const { key, module: getModule } = config;

    if (moduleLoadPromises[key]) return moduleLoadPromises[key];

    moduleLoadPromises[key] = (async () => {
        let module = getModule?.();
        if (!module) {
            const namespace = await config.load();
            module = getModule?.() || namespace;
        }
        if (!module?.init) {
            console.warn(`[Island] Module for ${safeTabName} not found`);
            return;
        }
        await loadSharedData();
        await module.init(state.sharedData);
        state.modules[key] = module;
    })().catch(error => {
        console.error(`[Island] Failed to lazy load ${safeTabName}:`, error);
        showError(`${safeTabName} 모듈을 불러오는데 실패했습니다.`);
        delete moduleLoadPromises[key];
    });

    return moduleLoadPromises[key];
}

function switchTab(tabName) {
    const safeTabName = normalizeTabName(tabName);

    state.activeTab = safeTabName;
    setStorageItem('island-active-tab', safeTabName);
    return loadModule(safeTabName);
}

function activateTab(tabName) {
    const safeTabName = normalizeTabName(tabName);

    syncTabUi(safeTabName);
    return switchTab(safeTabName);
}

function getActiveTab() {
    return state.activeTab;
}

function getSharedData() {
    return state.sharedData;
}

function normalizeTabName(tabName) {
    const value = String(tabName || '');
    return VALID_TAB_NAMES.includes(value) ? value : DEFAULT_TAB;
}

function syncTabUi(tabName) {
    document.querySelectorAll('.tab-content').forEach(content => {
        const contentId = content.id.replace('tab-', '');
        const isActive = contentId === tabName;
        content.classList.toggle('active', isActive);
        content.setAttribute('aria-hidden', String(!isActive));
        content.hidden = !isActive;
    });

    document.querySelectorAll('.tab-button').forEach(btn => {
        const isActive = btn.dataset.tab === tabName;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', String(isActive));
        btn.tabIndex = isActive ? 0 : -1;
    });
}

function showError(message) {
    showToast(message, 'error');
}

function searchCharacters(query) {
    const characterModule = window.CharacterModule;
    if (!state.modules.character || !characterModule?.searchCharacters) {
        return [];
    }
    return characterModule.searchCharacters(query);
}

function renderCharacterList(characters = null) {
    const characterModule = window.CharacterModule;
    if (!state.modules.character || !characterModule?.renderCharacterList) return;
    characterModule.renderCharacterList(characters);
}

function getItemInfo(itemId) {
    if (!state.sharedData.items) {
        console.warn('[Island] Shared item data not loaded yet');
        return {
            name: `Item ${itemId}`,
            icon: null,
            rarity: 1
        };
    }

    return state.sharedData.items[itemId] || {
        name: `Item ${itemId}`,
        icon: null,
        rarity: 1
    };
}

function createIslandSearchIndex(data, config) {
    return createSearchIndex(data, {
        keys: config.keys || ['searchText'],
        threshold: config.threshold || 0.3,
        ...config
    });
}

const GOLD_ITEM_ID = 1;
const MAX_TREE_DEPTH = 5;

function buildRecipeDependencyTree(recipeId, recipeIndex, recipeCategoryIndex, dependencyGraph, shopPurchaseData, options = {}) {
    const {
        useManualMode = false,
        quantityMultiplier = 1,
        maxDepth = MAX_TREE_DEPTH,
        visited = new Set(),
        shouldStopRecursion = null
    } = options;

    if (visited.has(recipeId) || maxDepth === 0) return null;
    visited.add(recipeId);

    const recipe = recipeIndex[recipeId];
    if (!recipe) return null;

    const recipeCategory = recipeCategoryIndex[recipeId];

    if (shouldStopRecursion && shouldStopRecursion(recipeId, recipeCategory)) {
        return {
            recipe,
            recipeId: recipe.id,
            category: recipeCategory,
            quantityMultiplier: quantityMultiplier,
            dependencies: [],
            isStopNode: true
        };
    }

    const isCategory1 = recipeCategory === '1';

    const inputField = (useManualMode && isCategory1 && recipe.cost)
        ? 'cost'
        : 'commission_cost';
    const inputs = (recipe[inputField] || []).map(([id, quantity]) => ({ id, quantity }));
    const dependencies = [];

    inputs.forEach(({ id: itemId, quantity }) => {
        const scaledQuantity = quantity * quantityMultiplier;
        const producers = dependencyGraph.producedBy[itemId] || [];
        const shopPurchase = shopPurchaseData[itemId];

        if (producers.length > 0) {
            producers.forEach(producerId => {
                const childRecipe = recipeIndex[producerId];
                if (!childRecipe) return;

                const childOutput = (childRecipe.commission_product || []).find(([id]) => id === itemId);
                const childOutputQuantity = childOutput ? childOutput[1] : 1;
                const childMultiplier = scaledQuantity / childOutputQuantity;

                const childVisited = new Set(visited);
                const child = buildRecipeDependencyTree(producerId, recipeIndex, recipeCategoryIndex, dependencyGraph, shopPurchaseData, {
                    useManualMode,
                    quantityMultiplier: childMultiplier,
                    maxDepth: maxDepth - 1,
                    visited: childVisited,
                    shouldStopRecursion
                });
                if (child) {
                    dependencies.push({
                        itemId,
                        itemInfo: getItemInfo(itemId),
                        quantityNeeded: scaledQuantity,
                        ...child
                    });
                }
            });
        } else if (shopPurchase) {
            const [requiredItemId, unitCost, packSize = 1] = shopPurchase;
            const costPerItem = unitCost / packSize;
            const totalCost = costPerItem * scaledQuantity;
            const packsNeeded = Math.ceil(scaledQuantity / packSize);

            if (requiredItemId !== GOLD_ITEM_ID && dependencyGraph.producedBy[requiredItemId]) {
                const childProducers = dependencyGraph.producedBy[requiredItemId];
                childProducers.forEach(producerId => {
                    const childRecipe = recipeIndex[producerId];
                    if (!childRecipe) return;

                    const childOutput = (childRecipe.commission_product || []).find(([id]) => id === requiredItemId);
                    const childOutputQuantity = childOutput ? childOutput[1] : 1;
                    const childMultiplier = totalCost / childOutputQuantity;

                    const childVisited = new Set(visited);
                    const child = buildRecipeDependencyTree(producerId, recipeIndex, recipeCategoryIndex, dependencyGraph, shopPurchaseData, {
                        useManualMode,
                        quantityMultiplier: childMultiplier,
                        maxDepth: maxDepth - 1,
                        visited: childVisited,
                        shouldStopRecursion
                    });
                    if (child) {
                        dependencies.push({
                            itemId: requiredItemId,
                            itemInfo: getItemInfo(requiredItemId),
                            quantityNeeded: totalCost,
                            shopPurchaseContext: {
                                purchasedItemId: itemId,
                                purchasedItemInfo: getItemInfo(itemId),
                                purchasedQuantity: scaledQuantity,
                                packSize: packSize,
                                packsNeeded: packsNeeded
                            },
                            ...child
                        });
                    }
                });
            } else {
                dependencies.push({
                    itemId,
                    itemInfo: getItemInfo(itemId),
                    quantity: scaledQuantity,
                    isShopPurchase: true,
                    shopCost: {
                        itemId: requiredItemId,
                        itemInfo: getItemInfo(requiredItemId),
                        unitCost: unitCost,
                        packSize: packSize,
                        costPerItem: costPerItem,
                        packsNeeded: packsNeeded,
                        totalCost: totalCost,
                        quantity: scaledQuantity
                    }
                });
            }
        } else {
            dependencies.push({
                itemId,
                itemInfo: getItemInfo(itemId),
                quantityNeeded: scaledQuantity,
                isStopNode: true,
                dependencies: []
            });
        }
    });

    return {
        recipe,
        recipeId: recipe.id,
        category: recipeCategory,
        quantityMultiplier: quantityMultiplier,
        dependencies,
        isManualMode: useManualMode && isCategory1 && recipe.cost?.length > 0
    };
}

function calculateTreeCost(tree, direction = 'dependencies') {
    if (!tree) return { gold: 0, resources: {} };

    let gold = 0;
    const resources = {};

    const children = tree[direction] || tree.usages || [];
    children.forEach(child => {
        if (child.isShopPurchase && child.shopCost) {
            const { itemId, totalCost, itemInfo } = child.shopCost;

            if (itemId === GOLD_ITEM_ID) {
                gold += totalCost;
            } else {
                if (!resources[itemId]) {
                    resources[itemId] = {
                        name: itemInfo.name,
                        icon: itemInfo.icon,
                        amount: 0
                    };
                }
                resources[itemId].amount += totalCost;
            }
        }

        const childCosts = calculateTreeCost(child, direction);
        gold += childCosts.gold;

        Object.entries(childCosts.resources).forEach(([itemId, data]) => {
            if (!resources[itemId]) {
                resources[itemId] = { ...data };
            } else {
                resources[itemId].amount += data.amount;
            }
        });
    });

    return { gold, resources };
}

/** Direct ingredients only (pt_num × quantity); the recipe output's own pt_num is not included. */
function calculateTreePoints(tree, direction = 'dependencies') {
    if (!tree) return 0;

    let totalPoints = 0;

    const children = tree[direction] || tree.usages || [];
    children.forEach(child => {
        if (child.itemId) {
            const itemInfo = getItemInfo(child.itemId);
            const quantity = child.quantityNeeded || child.quantity || 0;

            if (child.shopPurchaseContext) {
                const shopItem = child.shopPurchaseContext.purchasedItemInfo;
                const shopItemPtNum = shopItem.pt_num || 0;
                const shopItemQuantity = child.shopPurchaseContext.purchasedQuantity;
                totalPoints += shopItemPtNum * shopItemQuantity;
            } else if (itemInfo && itemInfo.pt_num > 0) {
                totalPoints += itemInfo.pt_num * quantity;
            }
        }
    });

    return totalPoints;
}

function calculateTreeNetGain(tree, direction = 'dependencies') {
    if (!tree) return 0;

    let totalAccumulatedGain = 0;

    const children = tree[direction] || tree.usages || [];
    children.forEach(child => {
        if (child.itemId) {
            const itemInfo = getItemInfo(child.itemId);
            const quantity = child.quantityNeeded || child.quantity || 0;

            if (itemInfo && child.recipe) {
                const childRecipe = child.recipe;
                const childRecipeCategory = child.category;
                const childOutput = (childRecipe.commission_product || []).find(([id]) => id === child.itemId);
                const childOutputQuantity = childOutput ? childOutput[1] : 1;
                const childMultiplier = child.quantityMultiplier || 1;

                const originalIngredients = childRecipe.commission_cost || [];
                let originalIngredientPtCost = 0;
                originalIngredients.forEach(([ingredientId, ingredientQuantity]) => {
                    const ingredientInfo = getItemInfo(ingredientId);
                    if (ingredientInfo && ingredientInfo.pt_num) {
                        originalIngredientPtCost += ingredientInfo.pt_num * ingredientQuantity;
                    }
                });

                const childCostPerUnit = originalIngredientPtCost / childOutputQuantity;
                const childCurrentGain = itemInfo.pt_num - childCostPerUnit;

                const childAccumulatedGain = calculateTreeNetGain(child, direction);

                // Category 2 recipes with no ingredients are pickups: calculateTreePoints already counts
                // their pt_num as ingredient cost, so a net gain here would double-count it.
                const isCat2Pickup = childRecipeCategory === '2' && originalIngredientPtCost === 0;

                let contribution = 0;

                if (!isCat2Pickup) {
                    // childAccumulatedGain is already scaled by quantityMultiplier, so divide by the scaled
                    // output.
                    const totalChildOutput = childOutputQuantity * childMultiplier;
                    const accumulatedGainPerUnit = childAccumulatedGain / totalChildOutput;
                    const childTotalNetGainPerUnit = childCurrentGain + accumulatedGainPerUnit;

                    contribution = childTotalNetGainPerUnit * quantity;
                }

                if (child.shopPurchaseContext) {
                    const shopItem = child.shopPurchaseContext.purchasedItemInfo;
                    const shopItemPtNum = shopItem.pt_num || 0;
                    const craftedItemPtNumCost = itemInfo.pt_num * quantity;
                    const shopItemQuantity = child.shopPurchaseContext.purchasedQuantity;
                    const shopItemTotalPtNum = shopItemPtNum * shopItemQuantity;

                    const exchangeGain = shopItemTotalPtNum - craftedItemPtNumCost;
                    contribution += exchangeGain;
                }

                totalAccumulatedGain += contribution;
            }
        }
    });

    return totalAccumulatedGain;
}

/**
 * Array fields the Lua→JSON pipeline can emit as `{}` instead of `[]` (Lua has no distinct empty array).
 * `(field || []).forEach` and `for...of` both fail on `{}`.
 */
const LUA_ARRAY_FIELDS = new Set([
    'sys_unlock', 'cost', 'commission_cost', 'commission_product',
    'second_product', 'second_product_display', 'drop_display'
]);

function normalizeArrayFields(node) {
    if (Array.isArray(node)) {
        for (const item of node) normalizeArrayFields(item);
    } else if (node && typeof node === 'object') {
        for (const key of Object.keys(node)) {
            const value = node[key];
            if (LUA_ARRAY_FIELDS.has(key) && value && typeof value === 'object' && !Array.isArray(value)) {
                node[key] = [];
            } else {
                normalizeArrayFields(value);
            }
        }
    }
    return node;
}

function buildDependencyGraph(recipes) {
    const graph = {
        producedBy: {},
        usedBy: {}
    };

    Object.entries(recipes).forEach(([category, recipeList]) => {
        recipeList.forEach(recipe => {
            (recipe.commission_product || []).forEach(([itemId]) => {
                if (!graph.producedBy[itemId]) {
                    graph.producedBy[itemId] = [];
                }
                graph.producedBy[itemId].push(recipe.id);
            });

            (recipe.commission_cost || []).forEach(([itemId]) => {
                if (!graph.usedBy[itemId]) {
                    graph.usedBy[itemId] = [];
                }
                graph.usedBy[itemId].push(recipe.id);
            });
        });
    });

    return graph;
}

function buildShopDataIndex(shopData) {
    const ISLAND_ITEM_TYPE = 41;
    const shopIndex = {};

    Object.entries(shopData).forEach(([shopEntryId, shopItem]) => {
        if (shopItem.items && shopItem.resource_consume) {
            const items = shopItem.items;
            if (items.length > 0 && items[0][0] === ISLAND_ITEM_TYPE) { // other types reuse the same ids
                const actualItemId = items[0][1];
                const packSize = items[0][2];
                const requiredItemId = shopItem.resource_consume[1];
                const cost = shopItem.resource_consume[2];

                // Index by ACTUAL ITEM ID (what recipes use), not shop entry ID
                shopIndex[actualItemId] = [requiredItemId, cost, packSize];
            }
        }
    });

    return shopIndex;
}

function buildRecipeIndices(recipes) {
    const recipeIndex = {};
    const recipeCategoryIndex = {};

    Object.entries(recipes).forEach(([categoryId, recipeList]) => {
        recipeList.forEach(recipe => {
            recipeIndex[recipe.id] = recipe;
            recipeCategoryIndex[recipe.id] = categoryId;
        });
    });

    return { recipeIndex, recipeCategoryIndex };
}

window.IslandEngine = {
    init,
    switchTab,
    activateTab,
    getActiveTab,
    loadModule,
    getSharedData,
    showError,
    showToast,
    getItemInfo,
    createSearchIndex: createIslandSearchIndex,
    searchCharacters,
    renderCharacterList,
    buildRecipeDependencyTree,
    calculateTreeCost,
    calculateTreePoints,
    calculateTreeNetGain,
    buildDependencyGraph,
    buildShopDataIndex,
    buildRecipeIndices,
    normalizeArrayFields,
    GOLD_ITEM_ID,
    state: () => state
};

export {
    init,
    switchTab,
    activateTab,
    getActiveTab,
    loadModule,
    getSharedData,
    showError,
    getItemInfo,
    createIslandSearchIndex as createSearchIndex,
    searchCharacters,
    renderCharacterList,
    buildRecipeDependencyTree,
    calculateTreeCost,
    calculateTreePoints,
    calculateTreeNetGain,
    buildDependencyGraph,
    buildShopDataIndex,
    buildRecipeIndices,
    normalizeArrayFields,
    GOLD_ITEM_ID
};
