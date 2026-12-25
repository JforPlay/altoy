export function buildPoolProbabilities(base) {
    const out = {};
    for (const poolId of Object.keys(base)) {
        const baseProbs = base[poolId];
        const total = Object.values(baseProbs).reduce((sum, val) => sum + val, 0);
        out[poolId] = { ...baseProbs, N: Math.max(0, 100 - total) };
    }
    return out;
}

export function applyDespairUrPickup(baseProbs, despairRates, hasUR) {
    if (!hasUR) return { ...baseProbs };
    const urIncrease = despairRates.UR - baseProbs.UR;
    return {
        ...baseProbs,
        UR: despairRates.UR,
        N: Math.max(0, baseProbs.N - urIncrease),
    };
}

export function regularShipSingleProb(rarityProbPercent, pickupTotal, regularShipsCount) {
    const remaining = Math.max(0, rarityProbPercent - pickupTotal);
    return regularShipsCount > 0 ? remaining / regularShipsCount : 0;
}

export function rarityShares(ships, rarityProbPercent) {
    const rated = ships.reduce((sum, s) => sum + (s.pickupRate || 0), 0);
    const regularCount = ships.filter((s) => !s.pickupRate).length;
    const scale = rated > rarityProbPercent || !regularCount ? rarityProbPercent / rated : 1;
    const regular = regularShipSingleProb(rarityProbPercent, rated, regularCount);
    return ships.map((s) => (s.pickupRate ? s.pickupRate * scale : regular));
}

export function cumulativeChance(singleProbPercent, builds) {
    return (1 - Math.pow(1 - (singleProbPercent / 100), builds)) * 100;
}

export function formatPercent(p) {
    return Number(p.toFixed(2)).toString();
}
