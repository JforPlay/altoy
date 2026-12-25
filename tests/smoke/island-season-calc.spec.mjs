/** Season calculator: typing a quantity must not lose the field, and must move the pass bar. */
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';
import { seedFuse } from './helpers.mjs';

test('a multi-digit quantity can be typed in one go and moves the season bar', async ({ page }) => {
    await seedFuse(page);
    await page.addInitScript(() => localStorage.setItem('island-active-tab', 'season-calc'));
    await page.goto(PAGE_CATALOG.find(({ key }) => key === 'ISLAND').path, { waitUntil: 'domcontentloaded' });

    const input = page.locator('.calc-quantity-input').first();
    const bar = page.locator('.season-pass-progress-text');
    await expect(bar).toHaveText(/^0 \//);
    await input.click();
    await page.keyboard.type('12');
    await expect(input).toHaveValue('12');
    await expect(input).toBeFocused();
    await expect(page.locator('.calc-item-card').first()).toHaveClass(/has-quantity/);
    await expect(bar).not.toHaveText(/^0 \//);
});

test('순수익 in the calculator is the number the 자원 tab shows', async ({ page }) => {
    await seedFuse(page);
    await page.addInitScript(() => localStorage.setItem('island-active-tab', 'season-calc'));
    await page.goto(PAGE_CATALOG.find(({ key }) => key === 'ISLAND').path, { waitUntil: 'domcontentloaded' });

    // 매화 향낭: its 매화 are only gathered, the case the two tabs used to disagree on.
    const card = page.locator('.calc-item-card', { hasText: '매화 향낭' });
    const net = (await card.locator('.calc-net-gain-value').first().innerText()).trim();
    expect(net).toMatch(/^[+-]\d/);
    await card.locator('.calc-view-recipe-btn').click();
    const footer = page.locator('#recipe-detail tfoot tr').first().locator('td').last();
    await expect(footer).toBeVisible();
    expect(parseFloat(await footer.innerText())).toBeCloseTo(parseFloat(net), 1);
});
