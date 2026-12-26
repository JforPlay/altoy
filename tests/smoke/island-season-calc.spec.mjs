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

test('순수익 in the calculator is the number the 자원 tab shows', async ({ page }) => {
    await seedFuse(page);
    await page.addInitScript(() => localStorage.setItem('island-active-tab', 'season-calc'));
    await page.goto(PAGE_CATALOG.find(({ key }) => key === 'ISLAND').path, { waitUntil: 'domcontentloaded' });

    // 매화 향낭 is the fixture because its 매화 are only gathered.
    const card = page.locator('.calc-item', { hasText: '매화 향낭' });
    const net = (await card.locator('.calc-figure').nth(1).locator('b').innerText()).trim();
    expect(net).toMatch(/^[+-]\d/);
    await card.locator('.calc-link').click();
    const footer = page.locator('#recipe-detail tfoot tr').first().locator('td').last();
    await expect(footer).toBeVisible();
    expect(parseFloat(await footer.innerText())).toBeCloseTo(parseFloat(net), 1);
});
