import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

const MAIN_STORY = PAGE_CATALOG.find(({ path }) => path.includes('story-viewer/main-story/')).path;

for (const [name, path] of [['home', './'], ['a page', MAIN_STORY]]) {
    test(`${name}: the navbar stays one row at every width`, async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 700 });
        await page.goto(path, { waitUntil: 'domcontentloaded' });
        await page.evaluate(() => document.fonts.ready);
        const heights = {};
        for (const width of [360, 768, 769, 844, 1024, 1180, 1181, 1280]) {
            await page.setViewportSize({ width, height: 700 });
            heights[width] = await page.locator('.navbar').evaluate((n) => n.offsetHeight);
        }
        for (const [width, h] of Object.entries(heights)) expect(h, `${width}px: ${JSON.stringify(heights)}`).toBeLessThan(76);
    });
}

test('a phone held sideways opens the menu with a tap and can reach its last link', async ({ browser }, info) => {
    const page = await browser.newPage({ ...info.project.use, hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
    await page.goto(MAIN_STORY, { waitUntil: 'domcontentloaded' });
    await page.locator('.menu-icon').tap();
    const section = page.locator('.mega-dropdown').nth(1);
    await section.locator('> .nav-links').tap();
    await expect(section).toHaveClass(/active/);
    const last = section.locator('.mega-menu-link').last();
    await expect(last).toBeVisible();
    await page.waitForTimeout(500); // the accordion opens over 0.3 s
    await last.scrollIntoViewIfNeeded();
    const hit = await last.evaluate((a) => {
        const r = a.getBoundingClientRect();
        return r.bottom <= innerHeight && document.elementFromPoint(r.left + 40, r.top + r.height / 2)?.closest('a') === a;
    });
    expect(hit).toBe(true);
    await page.close();
});

test('a phone keeps its base size when it is turned; a short desktop window keeps the desktop one', async ({ browser }, info) => {
    const baseSize = async (options) => {
        const page = await browser.newPage({ ...info.project.use, ...options });
        await page.goto(MAIN_STORY, { waitUntil: 'domcontentloaded' });
        const size = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
        await page.close();
        return size;
    };
    const phone = { hasTouch: true, isMobile: true };
    expect(await baseSize({ ...phone, viewport: { width: 390, height: 844 } })).toBe('14px');
    expect(await baseSize({ ...phone, viewport: { width: 844, height: 390 } })).toBe('14px');
    expect(await baseSize({ viewport: { width: 844, height: 390 } })).toBe('16px');
});
