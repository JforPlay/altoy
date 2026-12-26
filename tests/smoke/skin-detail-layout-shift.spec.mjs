/**
 * A link names its 함순이 before any data arrives, so the rail has to hold that space from the first paint.
 * Reserving it at DOMContentLoaded is too late: the shell has painted by then and the stage jumps anyway.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';
import { seedFuse } from './helpers.mjs';

const SKIN_DETAIL_PATH = PAGE_CATALOG.find(({ key }) => key === 'SKIN_DETAIL').path;
const { characters } = JSON.parse(readFileSync(
    new URL('../../public/data/skin/skin_voiceline_index.json', import.meta.url), 'utf8'
));
const [character] = Object.entries(characters).find(([, entry]) => entry.skins?.length >= 2);

test('a phone link keeps the stage in place while the skin loads', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedFuse(page);
    await page.addInitScript(() => {
        window.__shifts = [];
        new PerformanceObserver((list) => {
            for (const { value, sources } of list.getEntries()) {
                window.__shifts.push({ value, nodes: sources.map(({ node }) => node?.id || node?.className || '?') });
            }
        }).observe({ type: 'layout-shift', buffered: true });
    });
    // Never answered: a failed painting is replaced by a message box, which is a shift of its own.
    await page.route('https://raw.githubusercontent.com/**', () => {});
    // Held until the shell has painted, or a fast machine paints everything at once and nothing can shift.
    await page.route(/\/skin_voiceline_index\.json/, async (route) => {
        await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
        await route.continue();
    });

    await page.goto(`${SKIN_DETAIL_PATH}?${new URLSearchParams({ character })}`);
    await expect(page.locator('#stage-assets .sdv-asset').first()).toBeVisible();
    await page.waitForTimeout(300);

    const shifts = await page.evaluate(() => window.__shifts);
    const total = shifts.reduce((sum, { value }) => sum + value, 0);
    // 0.12 when the rail does not hold its space. The header row alone can still cost 0.04, depending on timing.
    expect(total, JSON.stringify(shifts)).toBeLessThan(0.08);
    await expect(page.locator('.sdv-console')).not.toHaveClass(/is-linked/);
});
