const ShipgirlTrackerUtils = {
    parseProgress(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return {};

        const cleaned = {};
        for (const [shipId, state] of Object.entries(value)) {
            const numericState = Number(state);
            if (Number.isInteger(numericState) && numericState >= 0 && numericState <= 7) {
                cleaned[shipId] = numericState;
            }
        }
        return cleaned;
    }
};

export { ShipgirlTrackerUtils };
