/**
 * island.resource.tree.js
 * Calculation sub-module for the island resource system: the downstream usage tree, manual-mode
 * gold cost, and cumulative time (including manual-mode propagation for category 1).
 * The upstream tree is IslandEngine.buildRecipeDependencyTree.
 * State is shared via setup() called from island.resource.engine.js.
 */

'use strict';

// ===== Constants =====
export const CONSTANTS = {
    MANUAL_TIME_MULTIPLIER: 0.7,      // 30% time reduction for manual mode
    MAX_TREE_DEPTH: 5,                // Maximum recursion depth for dependency trees
    DECISECONDS_PER_HOUR: 36000,      // Conversion factor: deciseconds to hours
    DECISECONDS_PER_MINUTE: 600,      // Conversion factor: deciseconds to minutes
    DEBOUNCE_DELAY: 300,              // Milliseconds to wait before search
    GOLD_ITEM_ID: 1                   // Item ID for gold currency
};

// ===== State Reference (set via setup) =====
let state;

export function setup(stateRef) {
    state = stateRef;
}

// ===== Utility Functions =====

/** O(1) recipe lookup by ID. */
export function findRecipeById(id) {
    return state.recipeIndex[id] || null;
}

/** O(1) category lookup for a recipe ID. */
export function findRecipeCategoryById(id) {
    return state.recipeCategoryIndex[id] || null;
}

// ===== Dependency Tree Building =====

/**
 * Build a downstream usage tree for a recipe (what recipes consume its outputs).
 */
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

// ===== Tree Statistics & Cost Calculations =====

/**
 * Calculate tree statistics (total recipes, max depth)
 */
export function calculateTreeStats(tree, direction = 'dependencies') {
    if (!tree) return { count: 0, depth: 0 };

    let count = 1; // Count current node
    let maxDepth = 0;

    const children = tree[direction] || tree.usages || [];
    children.forEach(child => {
        const childStats = calculateTreeStats(child, direction);
        count += childStats.count;
        maxDepth = Math.max(maxDepth, childStats.depth + 1);
    });

    return { count, depth: maxDepth };
}

/**
 * Calculate gold consumption for manual mode (category 1)
 * Manual mode uses recipe.cost as input
 */
export function calculateManualGoldConsumption(recipe) {
    let gold = 0;
    const resources = {};

    // For manual mode, we only look at the direct cost
    (recipe.cost || []).forEach(([itemId, quantity]) => {
        const shopPurchase = state.shopPurchaseData[itemId];

        if (shopPurchase) {
            const [requiredItemId, unitCost, packSize = 1] = shopPurchase;
            // Calculate cost per item and total cost
            const costPerItem = unitCost / packSize;
            const totalCost = costPerItem * quantity;

            if (requiredItemId === CONSTANTS.GOLD_ITEM_ID) {
                // Gold purchase
                gold += totalCost;
            } else {
                // Resource purchase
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

// ===== Time Calculations =====

/**
 * Calculate cumulative time per unit of output for a recipe
 * This follows the formula: cumulative_time = recipe.workload + sum(input_qty * cumulative_time_per_unit(input))
 *
 * Example: tofu - soy beans - soy bean seeds
 * - Soy bean seeds: base material (0 time)
 * - Soybeans: 9 seeds → 27 soybeans in 1h40m = 100m/27 per soybean
 * - Tofu: 15 soybeans → 1 tofu in 2h
 *   cumulative = 2h + 15 * (100m/27) = 120m + 55.56m = 175.56m per tofu
 */
export function calculateCumulativeTime(recipeId) {
    const recipe = findRecipeById(recipeId);
    if (!recipe) return recipe?.workload || 0;

    // Start with current recipe's workload (per output quantity)
    const outputQuantity = (recipe.commission_product?.[0]?.[1]) || 1;
    let cumulativeTimePerUnit = recipe.workload / outputQuantity;

    // Add time for each input material
    (recipe.commission_cost || []).forEach(([itemId, inputQuantity]) => {
        // Find recipes that produce this item
        const producers = state.dependencyGraph.producedBy[itemId] || [];

        if (producers.length > 0) {
            // Use the first producer (primary recipe)
            const producerRecipe = findRecipeById(producers[0]);
            if (producerRecipe) {
                // Recursively calculate cumulative time for the producer
                const producerCumulativeTime = calculateCumulativeTimeRecursive(producers[0]);

                // Add time for producing the needed input quantity
                cumulativeTimePerUnit += inputQuantity * producerCumulativeTime;
            }
        }
        // If no producer found, assume it's a base material with 0 time
    });

    return cumulativeTimePerUnit * outputQuantity; // Return total time for this recipe's output
}

/**
 * Helper function to recursively calculate cumulative time per unit
 */
function calculateCumulativeTimeRecursive(recipeId, visited = new Set()) {
    if (visited.has(recipeId)) return 0; // Prevent infinite loops
    visited.add(recipeId);

    const recipe = findRecipeById(recipeId);
    if (!recipe) return 0;

    const outputQuantity = (recipe.commission_product?.[0]?.[1]) || 1;
    let cumulativeTimePerUnit = recipe.workload / outputQuantity;

    // Add time for each input material
    (recipe.commission_cost || []).forEach(([itemId, inputQuantity]) => {
        const producers = state.dependencyGraph.producedBy[itemId] || [];

        if (producers.length > 0 && !visited.has(producers[0])) {
            const producerCumulativeTime = calculateCumulativeTimeRecursive(producers[0], new Set(visited));
            cumulativeTimePerUnit += inputQuantity * producerCumulativeTime;
        }
    });

    return cumulativeTimePerUnit;
}

/**
 * Calculate cumulative time for manual mode (category 1)
 * Manual mode has 30% time reduction for the current recipe
 * Input materials still use auto mode time (they're produced automatically)
 */
export function calculateCumulativeTimeManual(recipe) {
    // For manual mode in category 1, use drop_display quantity
    const outputQuantity = (recipe.drop_display?.[0]?.[1]) || (recipe.commission_product?.[0]?.[1]) || 1;

    // Manual mode: 30% time reduction for the main recipe
    let cumulativeTimePerUnit = (recipe.workload * CONSTANTS.MANUAL_TIME_MULTIPLIER) / outputQuantity;

    // Add time for each input material (using cost, not commission_cost)
    (recipe.cost || []).forEach(([itemId, inputQuantity]) => {
        // Find recipes that produce this item
        const producers = state.dependencyGraph.producedBy[itemId] || [];

        if (producers.length > 0) {
            // Use auto mode cumulative time for producing inputs
            const producerCumulativeTime = calculateCumulativeTimeRecursive(producers[0]);
            cumulativeTimePerUnit += inputQuantity * producerCumulativeTime;
        }
    });

    return cumulativeTimePerUnit * outputQuantity; // Return total time for this recipe's output
}
