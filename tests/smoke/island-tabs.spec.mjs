import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

const ISLAND_PATH = PAGE_CATALOG.find(({ key }) => key === 'ISLAND').path;

test('on a phone the tab strip shows the open tab, and the page stays at the top', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem('island-active-tab', 'achievements'));
    await page.goto(ISLAND_PATH, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.achv-series').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    await expect(page.locator('.tab-button.active')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
