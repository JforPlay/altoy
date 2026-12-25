'use strict';

export const CONSTANTS = {
    MANUAL_TIME_MULTIPLIER: 0.7,
    MAX_TREE_DEPTH: 5,
    DECISECONDS_PER_HOUR: 36000,
    DECISECONDS_PER_MINUTE: 600,
    DEBOUNCE_DELAY: 300,
    GOLD_ITEM_ID: 1
};

let state;

export function setup(stateRef) {
    state = stateRef;
}

export function findRecipeById(id) {
    return state.recipeIndex[id] || null;
}

export function findRecipeCategoryById(id) {
    return state.recipeCategoryIndex[id] || null;
}

export function buildDownstreamTree(recipeId, options = {}) {
    const {
        maxDepth = CONSTANTS.MAX_TREE_DEPTH,
        visited = new Set()
    } = options;

    if (visited.has(recipeId) || maxDepth === 0) return null;
    visited.add(recipeId);

    const recipe = findRecipeById(recipeId);
    if (!recipe) return null;

    const outputs = (recipe.commission_product || []).map(([id]) => id);
    const usages = [];

    outputs.forEach(itemId => {
        const consumers = state.dependencyGraph.usedBy[itemId] || [];
        consumers.forEach(consumerId => {
            const childVisited = new Set(visited);
            const child = buildDownstreamTree(consumerId, {
                maxDepth: maxDepth - 1,
                visited: childVisited
            });
            if (child) {
                usages.push({
                    itemId,
                    itemInfo: window.IslandEngine.getItemInfo(itemId),
                    ...child
                });
            }
        });
    });

    return {
        recipe,
        recipeId: recipe.id,
        category: findRecipeCategoryById(recipe.id),
        usages
    };
}

export function calculateTreeStats(tree, direction = 'dependencies') {
    if (!tree) return { count: 0, depth: 0 };

    let count = 1;
    let maxDepth = 0;

    const children = tree[direction] || tree.usages || [];
    children.forEach(child => {
        const childStats = calculateTreeStats(child, direction);
        count += childStats.count;
        maxDepth = Math.max(maxDepth, childStats.depth + 1);
    });

    return { count, depth: maxDepth };
}

/** Manual mode uses recipe.cost as input. */
export function calculateManualGoldConsumption(recipe) {
    let gold = 0;
    const resources = {};

    (recipe.cost || []).forEach(([itemId, quantity]) => {
        const shopPurchase = state.shopPurchaseData[itemId];

        if (shopPurchase) {
            const [requiredItemId, unitCost, packSize = 1] = shopPurchase;
            const costPerItem = unitCost / packSize;
            const totalCost = costPerItem * quantity;

            if (requiredItemId === CONSTANTS.GOLD_ITEM_ID) {
                gold += totalCost;
            } else {
                const itemInfo = window.IslandEngine.getItemInfo(requiredItemId);
                if (!resources[requiredItemId]) {
                    resources[requiredItemId] = {
                        name: itemInfo.name,
                        icon: itemInfo.icon,
                        amount: 0
                    };
                }
                resources[requiredItemId].amount += totalCost;
            }
        }
    });

    return { gold, resources };
}

export function calculateCumulativeTime(recipeId) {
    const recipe = findRecipeById(recipeId);
    if (!recipe) return recipe?.workload || 0;

    const outputQuantity = (recipe.commission_product?.[0]?.[1]) || 1;
    let cumulativeTimePerUnit = recipe.workload / outputQuantity;

    (recipe.commission_cost || []).forEach(([itemId, inputQuantity]) => {
        const producers = state.dependencyGraph.producedBy[itemId] || [];

        if (producers.length > 0) {
            const producerRecipe = findRecipeById(producers[0]);
            if (producerRecipe) {
                const producerCumulativeTime = calculateCumulativeTimeRecursive(producers[0]);

                cumulativeTimePerUnit += inputQuantity * producerCumulativeTime;
            }
        }
    });

    return cumulativeTimePerUnit * outputQuantity;
}

function calculateCumulativeTimeRecursive(recipeId, visited = new Set()) {
    if (visited.has(recipeId)) return 0;
    visited.add(recipeId);

    const recipe = findRecipeById(recipeId);
    if (!recipe) return 0;

    const outputQuantity = (recipe.commission_product?.[0]?.[1]) || 1;
    let cumulativeTimePerUnit = recipe.workload / outputQuantity;

    (recipe.commission_cost || []).forEach(([itemId, inputQuantity]) => {
        const producers = state.dependencyGraph.producedBy[itemId] || [];

        if (producers.length > 0 && !visited.has(producers[0])) {
            const producerCumulativeTime = calculateCumulativeTimeRecursive(producers[0], new Set(visited));
            cumulativeTimePerUnit += inputQuantity * producerCumulativeTime;
        }
    });

    return cumulativeTimePerUnit;
}

/** Only the recipe itself gets manual mode's 30% time reduction: its input materials still use auto mode time. */
export function calculateCumulativeTimeManual(recipe) {
    // For manual mode in category 1, use drop_display quantity
    const outputQuantity = (recipe.drop_display?.[0]?.[1]) || (recipe.commission_product?.[0]?.[1]) || 1;

    let cumulativeTimePerUnit = (recipe.workload * CONSTANTS.MANUAL_TIME_MULTIPLIER) / outputQuantity;

    (recipe.cost || []).forEach(([itemId, inputQuantity]) => {
        const producers = state.dependencyGraph.producedBy[itemId] || [];

        if (producers.length > 0) {
            const producerCumulativeTime = calculateCumulativeTimeRecursive(producers[0]);
            cumulativeTimePerUnit += inputQuantity * producerCumulativeTime;
        }
    });

    return cumulativeTimePerUnit * outputQuantity;
}
