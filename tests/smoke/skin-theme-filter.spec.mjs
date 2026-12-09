/**
 * skin-theme-filter.spec.mjs
 * The 스킨 타입 filter on skin-poll and skin-list-viewer is built from the loaded
 * data, not from a hand-typed list: skin-poll's <select> ships one markup option
 * that JS replaces; skin-list-viewer's filter rail is built entirely by JS.
 *
 * This is the check the all-pages sweep cannot make: an empty or unpopulated
 * filter raises no console error, so pages.spec.mjs stays green while the whole
 * filter is dead. Assert the list GREW past its markup baseline — a bare
 * "some theme is present" assertion would pass against the markup itself.
 */
import { test, expect } from '@playwright/test';

// Themes that only exist because they were read out of the skin records.
// '기본' is the null-theme bucket the page adds itself; 개조/서약 are real
// shop_type_ids (9997/9998), not markup.
const EXPECTED = ['기본', '수영복', '개조', '서약'];

test('skin-poll derives its 스킨 타입 options from the data', async ({ page }) => {
    await page.goto('skin/skin-poll/');

    const options = page.locator('#skin-type-select option');
    // Markup ships 1 option; anything at or below 2 means JS never ran or
    // produced an empty theme list.
    await expect.poll(() => options.count(), { timeout: 15000 }).toBeGreaterThan(20);

    const values = await options.evaluateAll(els => els.map(el => el.value));
    expect(values[0]).toBe('all');
    for (const theme of EXPECTED) expect(values).toContain(theme);

    // Derived list is ko-sorted after the two fixed leading entries.
    const themes = values.slice(2);
    expect(themes).toEqual([...themes].sort((a, b) => a.localeCompare(b, 'ko')));
});

test('skin-list-viewer derives its 스킨 타입 filter from the data', async ({ page }) => {
    await page.goto('skin/skin-list-viewer/');

    const options = page.locator('.sl-rail [data-facet="type"]');
    await expect.poll(() => options.count(), { timeout: 15000 }).toBeGreaterThan(20);
    const values = await options.evaluateAll(els => els.map(el => el.dataset.value));
    for (const theme of EXPECTED) expect(values).toContain(theme);
});

const shownCount = async (page) => Number(((await page.locator('.sl-total b').textContent()) || '0').replace(/\D/g, ''));

test('picking a theme filters skin-list-viewer and lands in the URL', async ({ page }) => {
    await page.goto('skin/skin-list-viewer/');
    await expect.poll(() => page.locator('.sl-results [data-skin-id]').count(), { timeout: 15000 }).toBeGreaterThan(20);
    const unfiltered = await shownCount(page);

    // 온천 타임 is a small theme, so it sits behind the list's "더보기".
    await page.locator('[data-facet-block="type"] .sl-more').click();
    await page.locator('[data-facet="type"][data-value="온천 타임"]').click();

    // Assert the result set MOVED before asserting what is in it.
    await expect.poll(() => shownCount(page)).toBeLessThan(unfiltered);
    expect(await shownCount(page)).toBeGreaterThan(0);
    expect(new URL(page.url()).searchParams.getAll('type')).toEqual(['온천 타임']);
});

test('pre-rework skin-list-viewer links still filter', async ({ page }) => {
    await page.goto('skin/skin-list-viewer/');
    await expect.poll(() => shownCount(page), { timeout: 15000 }).toBeGreaterThan(50);
    const unfiltered = await shownCount(page);

    // Old scheme: rarities=comma list, period=한정|상시.
    await page.goto(`skin/skin-list-viewer/?rarities=UR&period=${encodeURIComponent('한정')}`);
    await expect.poll(() => shownCount(page), { timeout: 15000 }).toBeLessThan(unfiltered);
    await expect(page.locator('[data-facet="rarity"][data-value="UR"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-facet="sale"][data-value="판매중"]')).toHaveAttribute('aria-pressed', 'true');
});
