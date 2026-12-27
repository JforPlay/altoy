'use strict';

export const RANK_COEFFICIENTS = {
    bronze: 0.9,
    silver: 1.0,
    gold: 1.1,
    diamond: 1.15
};

export const RANK_NAMES = {
    bronze: '브론즈',
    silver: '실버',
    gold: '골드',
    diamond: '다이아몬드'
};

export const ATTRIBUTE_NAMES = [
    '재배',
    '채집',
    '사육',
    '요리',
    '경영',
    '제조'
];

export const ATTRIBUTE_RANK_VALUES = {
    'E': 0.05,
    'D': 0.16,
    'C': 0.30,
    'B': 0.42,
    'A': 0.56,
    'S': 0.72,
    'SS': 0.84,
    'SSS': 1.00
};

// Sales calculation coefficients from game data (divided by 100)
export const SALES_COEFFICIENTS = {
    argA: 0.60,
    argB: 2.40,
    argC: 0,
    saleConst: 1.60
};

export const RANK_RANDOM_RANGES = {
    bronze: { min: -1, max: 0 },
    silver: { min: -1, max: 1 },
    gold: { min: -1, max: 2 },
    diamond: { min: -1, max: 2 }
};

export const RANK_MAX_SALES = {
    bronze: 5,
    silver: 6,
    gold: 6,
    diamond: 6
};

export const EVENT_BONUSES = {
    manjuu_tour: { name: '단체 관광객 만쥬', bonus: 0.10 },
    health_day: { name: '건강의 날', bonus: 0.20 },
    food_review: { name: '메탈 블러드 사절 방문', bonus: 0.30 }
};

/** Material Symbols names by restaurant id. */
export const RESTAURANT_ICONS = {
    601: 'rice_bowl',
    602: 'local_drink',
    603: 'lunch_dining',
    604: 'outdoor_grill',
    901: 'local_cafe'
};

let state;

export function setup(stateRef) {
    state = stateRef;
}

export function calculateMenuCost(formulaId) {
    if (!formulaId) {
        return { gold: 0, resources: {} };
    }

    if (state.costCache[formulaId]) {
        return state.costCache[formulaId];
    }

    const tree = window.IslandEngine.buildRecipeDependencyTree(
        formulaId,
        state.recipeIndex,
        state.recipeCategoryIndex,
        state.dependencyGraph,
        state.shopPurchaseData,
        { useManualMode: false, quantityMultiplier: 1 }
    );

    if (!tree) {
        return { gold: 0, resources: {} };
    }

    const costs = window.IslandEngine.calculateTreeCost(tree);

    state.costCache[formulaId] = costs;

    return costs;
}

export function calculateProfit(itemId, formulaId, rank = 'silver', events = []) {
    const item = state.items[itemId];
    if (!item) return null;

    const baseSellPrice = item.order_price || 0;
    const costData = calculateMenuCost(formulaId);
    const goldCost = costData.gold || 0;

    const rankCoeff = RANK_COEFFICIENTS[rank] || 1.0;

    const eventBonus = getEventBonus(events);
    const finalSellPrice = baseSellPrice * (1 + eventBonus);
    const profit = finalSellPrice - goldCost;
    const profitMargin = finalSellPrice > 0 ? (profit / finalSellPrice) * 100 : 0;

    const salesCount = calculateSalesCount(itemId, rank, events);

    return {
        itemId,
        itemName: item.name || `Item ${itemId}`,
        baseSellPrice,
        cost: goldCost,
        costBreakdown: costData,
        rankCoeff,
        eventBonus,
        finalSellPrice: Math.round(finalSellPrice),
        profit: Math.round(profit),
        profitMargin: profitMargin.toFixed(1),
        salesCount: salesCount
    };
}

/**
 * Results are cached in state.salesCache by item and rank only: clear it whenever an event or shipgirl
 * preference changes.
 */
export function calculateSalesCount(itemId, rank = 'silver', events = []) {
    const cacheKey = `${itemId}_${rank}`;
    if (state.salesCache[cacheKey]) {
        return state.salesCache[cacheKey];
    }

    const item = state.items[itemId];
    if (!item) return 0;

    const manageInfluence = item.manage_influence || 0;
    const subAttributeId = item.sub_attribute && item.sub_attribute.length > 0 ? item.sub_attribute[0] : 0;
    const subAttributeValue = item.sub_attribute && item.sub_attribute.length > 1 ? item.sub_attribute[1] : 0;

    const rankFactor = RANK_COEFFICIENTS[rank] || 1.0;
    const mainAttrFactor = getMainAttrFactor(rank);
    const subAttrFactor = getSubAttrFactor(subAttributeId, rank);

    const baseCount = Math.floor(
        (manageInfluence / 100 + getEventBonus(events)) *
        (SALES_COEFFICIENTS.argA + mainAttrFactor) *
        (SALES_COEFFICIENTS.argB + subAttrFactor * subAttributeValue / 100) *
        (SALES_COEFFICIENTS.argC + rankFactor) /
        SALES_COEFFICIENTS.saleConst
    );

    const randomRange = RANK_RANDOM_RANGES[rank] || { min: 0, max: 0 };
    const maxSalesCap = RANK_MAX_SALES[rank] || 6;
    const minSales = Math.min(maxSalesCap, Math.max(1, baseCount + randomRange.min));
    const maxSales = Math.min(maxSalesCap, Math.max(1, baseCount + randomRange.max));

    const result = { min: minSales, max: maxSales, base: baseCount };

    state.salesCache[cacheKey] = result;

    return result;
}

const SORT_VALUES = {
    price: (row) => row.finalSellPrice,
    cost: (row) => row.cost,
    profit: (row) => row.profit,
    // A range counts by its middle.
    sales: (row) => row.salesCount.min + row.salesCount.max,
    total: (row) => row.profit * (row.salesCount.min + row.salesCount.max)
};

/** `menus` are `{ itemId, formulaId }`; a row adds its figures. `sort` is `name` or a key of `SORT_VALUES`. */
export function listMenus(menus, { rank, events = [], sort = 'total', isDescending = true }) {
    const direction = isDescending ? -1 : 1;
    const byName = (a, b) => a.itemName.localeCompare(b.itemName, 'ko');
    const compare = sort === 'name' ? byName : (a, b) => SORT_VALUES[sort](a) - SORT_VALUES[sort](b);

    return menus
        .map(menu => ({ ...menu, ...calculateProfit(menu.itemId, menu.formulaId, rank, events) }))
        .filter(row => row.itemName)
        .sort((a, b) => direction * compare(a, b) || SORT_VALUES.total(b) - SORT_VALUES.total(a) || byName(a, b));
}

/** The running event's bonus: the same rate raises the price and the sales influence. */
function getEventBonus(events) {
    return EVENT_BONUSES[events[0]]?.bonus || 0;
}

export const hasSecondShipgirl = (rank) => rank === 'gold' || rank === 'diamond';

function getMainAttrFactor(rank) {
    let factor = ATTRIBUTE_RANK_VALUES[state.shipgirl1Attr.main] || 0;
    if (hasSecondShipgirl(rank)) {
        factor += ATTRIBUTE_RANK_VALUES[state.shipgirl2Attr.main] || 0;
    }
    return factor;
}

function getSubAttrFactor(subAttributeId, rank) {
    if (!subAttributeId || subAttributeId < 1 || subAttributeId > 6) return 0;
    if (subAttributeId === 5) return getMainAttrFactor(rank);

    let factor = ATTRIBUTE_RANK_VALUES[state.shipgirl1Attr[subAttributeId]] || 0;
    if (hasSecondShipgirl(rank)) {
        factor += ATTRIBUTE_RANK_VALUES[state.shipgirl2Attr[subAttributeId]] || 0;
    }
    return factor;
}

export function aggregateIngredients(node, resultObj) {
    if (node.isStopNode || node.isShopPurchase) {
        const itemId = node.itemId;
        const itemInfo = node.itemInfo || window.IslandEngine.getItemInfo(itemId) || state.items[itemId] || {};
        const qty = node.quantityNeeded || node.quantity || 0;

        if (!resultObj[itemId]) {
            resultObj[itemId] = {
                id: itemId,
                name: itemInfo.name,
                icon: itemInfo.icon,
                quantity: 0,
                rarity: itemInfo.rarity,
                location: getIngredientLocation(itemId)
            };
        }
        resultObj[itemId].quantity += qty;
        return;
    }

    if (node.dependencies && node.dependencies.length > 0) {
        node.dependencies.forEach(dep => aggregateIngredients(dep, resultObj));
    }
}

export function getIngredientLocation(itemId) {
    const itemInfo = state.items[itemId];
    if (itemInfo && Array.isArray(itemInfo.jump_page) && itemInfo.jump_page.length > 0) {
        const label = itemInfo.jump_page[0] && itemInfo.jump_page[0][0];
        if (label) return label;
    }
    return '기타';
}

export function groupIngredientsByLocation(ingredients) {
    const groups = {};
    Object.values(ingredients).forEach(item => {
        const location = item.location || '기타';
        if (!groups[location]) groups[location] = [];
        groups[location].push(item);
    });

    Object.values(groups).forEach(list => {
        list.sort((a, b) => (parseInt(a.id) || 0) - (parseInt(b.id) || 0));
    });

    return Object.keys(groups).sort().reduce((acc, key) => {
        acc[key] = groups[key];
        return acc;
    }, {});
}
