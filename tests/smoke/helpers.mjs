/**
 * Shared helpers for the Playwright smoke specs. Named without `.test`/`.spec`
 * so neither `node --test` nor the Playwright collector picks it up directly.
 */

/**
 * The callback is serialized into the page by addInitScript, so it must stay self-contained (no outer-scope
 * references).
 */
export function seedFuse(page) {
    return page.addInitScript(() => {
        globalThis.Fuse = class {
            constructor(data) {
                this.data = data;
            }

            getIndex() {
                return { docs: this.data };
            }

            search(query) {
                const normalized = String(query).toLowerCase();
                return this.data
                    .filter((item) => [item?.name, ...(Array.isArray(item?.alias) ? item.alias : [])]
                        .some(value => String(value ?? '').toLowerCase().includes(normalized)))
                    .map(item => ({ item, matches: [], score: 0 }));
            }
        };
    });
}
