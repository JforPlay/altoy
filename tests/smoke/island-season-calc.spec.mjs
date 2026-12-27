import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';
import { seedFuse } from './helpers.mjs';

test('a multi-digit quantity can be typed in one go and moves the total', async ({ page }) => {
    await seedFuse(page);
    await page.addInitScript(() => localStorage.setItem('island-active-tab', 'season-calc'));
    await page.goto(PAGE_CATALOG.find(({ key }) => key === 'ISLAND').path, { waitUntil: 'domcontentloaded' });

    const input = page.locator('.calc-quantity').first();
    const total = page.locator('#calc-total');
    await expect(input).toBeVisible();
    await expect(total).toHaveText('0');
    await input.click();
    await page.keyboard.type('12');
    await expect(input).toHaveValue('12');
    await expect(input).toBeFocused();
    await expect(page.locator('.calc-item').first()).toHaveClass(/active/);
    await expect(total).not.toHaveText('0');
});

test('an edit after a Drive download keeps what was downloaded', async ({ page }) => {
    await seedFuse(page);
    await page.addInitScript(() => localStorage.setItem('island-active-tab', 'season-calc'));
    await page.goto(PAGE_CATALOG.find(({ key }) => key === 'ISLAND').path, { waitUntil: 'domcontentloaded' });

    const quantities = page.locator('.calc-quantity');
    await quantities.first().fill('12');
    const [first, second] = await page.locator('.calc-item').evaluateAll(rows => rows.slice(0, 2).map(row => row.dataset.itemId));

    // What drive-sync.engine.js does for each key it writes.
    await page.evaluate((downloaded) => {
        for (const [key, newValue] of Object.entries(downloaded)) {
            localStorage.setItem(key, newValue);
            window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea: localStorage }));
        }
    }, { 'island-season-quantities': JSON.stringify({ [second]: 3 }), 'island-season-owned-points': '500' });

    await expect(quantities.first()).toHaveValue('');
    await expect(quantities.nth(1)).toHaveValue('3');
    await expect(page.locator('#calc-owned-points')).toHaveValue('500');

    await quantities.first().fill('7');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('island-season-quantities')))).toEqual({ [first]: 7, [second]: 3 });
});

test('순수익 in the calculator is the number the 자원 tab shows', async ({ page }) => {
    await seedFuse(page);
    await page.addInitScript(() => localStorage.setItem('island-active-tab', 'season-calc'));
    await page.goto(PAGE_CATALOG.find(({ key }) => key === 'ISLAND').path, { waitUntil: 'domcontentloaded' });

    // 매화 향낭 is the fixture because its 매화 are only gathered.
    const card = page.locator('.calc-item', { hasText: '매화 향낭' });
    const net = (await card.locator('.isl-figure').nth(1).locator('b').innerText()).trim();
    expect(net).toMatch(/^[+-]\d/);
    await card.locator('.calc-link').click();
    const footer = page.locator('#recipe-detail tfoot tr').first().locator('td').last();
    await expect(footer).toBeVisible();
    expect(parseFloat(await footer.innerText())).toBeCloseTo(parseFloat(net), 1);
});
