/** The simulator pages while something is late or missing: fonts, data, plane pictures. */
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

const pathOf = (key) => PAGE_CATALOG.find((page) => page.key === key).path;
const SCREENS = { phone: { width: 390, height: 664 }, tablet: { width: 820, height: 1106 }, desktop: { width: 1440, height: 900 } };

for (const key of ['SIM_WEAPON', 'SIM_AIRCRAFT', 'CROSS_FLEET_BARRAGES', 'FLEET_SIM']) {
    for (const [screen, viewport] of Object.entries(SCREENS)) {
        test(`${key} does not jump while it loads (${screen})`, async ({ page }) => {
            await page.setViewportSize(viewport);
            await page.addInitScript(() => {
                window.__shifts = [];
                new PerformanceObserver((list) => {
                    for (const { value, sources } of list.getEntries()) {
                        window.__shifts.push({ value, nodes: sources.map(({ node }) => node?.id || node?.className || '?') });
                    }
                }).observe({ type: 'layout-shift', buffered: true });
            });
            // Never answered, so a picture has to hold its space without its file.
            await page.route('https://raw.githubusercontent.com/**', () => {});
            // Held until the shell has painted, or a fast machine paints everything at once and nothing can shift.
            await page.route(/\.woff2|\/js\/simulators\/|\/data\/.*\.json/, async (route) => {
                await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
                await route.continue();
            });
            await page.goto(pathOf(key));
            if (key === 'FLEET_SIM') await expect(page.locator('.fleet-grid[data-view]').first()).toBeVisible();
            else await expect(page.locator('.sim-weapon').first()).toBeAttached();
            await page.waitForTimeout(300);

            const shifts = await page.evaluate(() => window.__shifts);
            const total = shifts.reduce((sum, { value }) => sum + value, 0);
            expect(total, JSON.stringify(shifts)).toBeLessThan(0.05);
            if (key === 'SIM_WEAPON') {
                expect(await page.locator('#ship-art').evaluate((el) => el.offsetHeight)).toBeGreaterThan(80);
            }
        });
    }
}

test('a plane with no picture flies as its equipment icon, and a skill plane as the drawn marker', async ({ page }) => {
    await page.route(/\/aircrafticon\//, (route) => route.fulfill({ status: 404 }));
    await page.goto(`${pathOf('SIM_AIRCRAFT')}?equip=17220`);
    await page.locator('#fire-button').click();
    await expect(page.locator('.aircraft-entity img[src*="/equips/"]').first()).toBeAttached();

    await page.goto(`${pathOf('CROSS_FLEET_BARRAGES')}?skill_id=150750`);
    await page.locator('#fire-button').click();
    await expect(page.locator('.aircraft-entity:not(.has-icon)').first()).toBeAttached();
    await expect(page.locator('.aircraft-entity img')).toHaveCount(0);
});
