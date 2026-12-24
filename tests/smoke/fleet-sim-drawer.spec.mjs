/**
 * Guards for the fleet-sim result drawer and the toolbar around it:
 *   - docked (≥1280px) it opens by default, remembers being closed, and its strip
 *     still answers "does this clear?"
 *   - below that it is an overlay that starts closed and paints ABOVE its own scrim
 *     (sticky makes the aside a stacking context, which once buried it)
 *   - on a phone it is a bottom bar that slides up
 *   - an edit inside it keeps the caret, and an emptied fleet leaves no stale figures
 *   - 잠수/지원 are scopes: one on screen at a time, counted on their tabs
 *   - 일괄 edits every ship in the scope on screen
 */
import { test, expect } from '@playwright/test';

const PAGE = 'simulators/fleet-sim/';
const card = (page, slot) => page.locator(`.ship-card[data-slot="${slot}"]`);
const panel = (page) => page.locator('#result-panel');
const strip = (page) => page.locator('#result-strip');

async function addShip(page, slot, nth = 0) {
    await card(page, slot).locator('.ship-card-add').click();
    await page.locator('#ship-picker-grid .picker-item').nth(nth).click();
    await expect(card(page, slot).locator('.equip-slot').first()).toBeVisible();
}

async function open(page) {
    await page.goto(PAGE);
    await expect(page.locator('#loading-overlay')).toBeHidden({ timeout: 15_000 });
}

/** What the user would actually hit at an element's centre. */
const topmostIsInside = (page, sel) => page.locator(sel).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});

test('docked: open by default, closing is remembered, and the strip keeps the verdict', async ({ page }) => {
    await open(page);
    await expect(panel(page)).toBeVisible();
    await addShip(page, 0);
    await expect(page.locator('.dmg-verdict-text')).toBeVisible();
    await expect(page.locator('.dmg-fig-value')).toHaveCount(2);

    await page.locator('#result-close').click();
    await expect(panel(page)).toBeHidden();
    await expect(strip(page)).toBeFocused();
    await expect(strip(page).locator('.fs-strip-verdict')).toBeVisible();
    await expect(strip(page).locator('.fs-strip-dps')).toBeVisible();

    await page.reload();
    await expect(page.locator('#loading-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(panel(page)).toBeHidden();
});

test('editing 제한 시간 recalculates without losing the caret', async ({ page }) => {
    await open(page);
    await addShip(page, 0);
    await page.locator('.fs-rows summary', { hasText: '타겟 조건' }).click();
    const limit = page.locator('[data-action="dmg-window"]');
    await limit.fill('60');
    await expect(page.locator('#sum-conditions')).toContainText('60초');
    await expect(limit).toBeFocused();
    await expect(limit).toHaveValue('60');
});

test('removing the last ship clears the figures', async ({ page }) => {
    await open(page);
    await addShip(page, 0);
    await expect(page.locator('.dmg-ship-row')).toHaveCount(1);
    await card(page, 0).locator('.ship-menu-btn').click();
    await page.locator('#card-pop [data-action="remove-ship"]').click();
    await expect(page.locator('.dmg-ship-row')).toHaveCount(0);
    await expect(page.locator('#damage-results')).toContainText('함순이를 추가하면');
    await expect(page.locator('#fleet-summary')).toBeHidden();
});

test('잠수/지원 are scopes with counts, and 일괄 edits only the scope on screen', async ({ page }) => {
    await open(page);
    await addShip(page, 0);
    await expect(card(page, 9)).toBeHidden();

    await page.locator('[data-action="switch-scope"][data-scope="support"]').click();
    await expect(card(page, 0)).toBeHidden();
    await addShip(page, 9);
    await expect(page.locator('#support-count')).toHaveText('1/6');
    // The sim never sees 지원, so its card must not show a damage figure.
    await expect(card(page, 9).locator('.ship-dps')).toHaveCount(0);

    await page.locator('[data-action="open-bulk"]').click();
    await page.locator('#bulk-level').fill('100');
    await page.locator('#bulk-affinity').selectOption('oath');
    await page.locator('[data-action="apply-bulk"]').click();
    await expect(card(page, 9).locator('.ship-config-btn')).toContainText('Lv100 · 서약');

    await page.locator('#fleet-tabs [data-action="switch-fleet"]').first().click();
    await expect(card(page, 0).locator('.ship-config-btn')).toContainText('Lv125 · 사랑');
});

test.describe('overlay (1024px)', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test('starts closed, opens above its scrim, and Escape closes it', async ({ page }) => {
        await open(page);
        await expect(panel(page)).toBeHidden();
        await strip(page).click();
        await expect(panel(page)).toBeVisible();
        await expect.poll(() => topmostIsInside(page, '#result-panel')).toBe(true);
        await page.keyboard.press('Escape');
        await expect(panel(page)).toBeHidden();
        // An overlay's state is not a preference: nothing stored, so docked still opens.
        expect(await page.evaluate(() => localStorage.getItem('fleetSimDrawer'))).toBeNull();
    });
});

test.describe('phone (390px)', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the bottom bar shows the verdict and slides the sheet up', async ({ page }) => {
        await open(page);
        await addShip(page, 0);
        await expect(strip(page).locator('.fs-strip-verdict')).toBeVisible();
        const bar = await strip(page).boundingBox();
        expect(Math.round(bar.y + bar.height)).toBe(844);

        await strip(page).click();
        await expect.poll(async () => { const b = await panel(page).boundingBox(); return Math.round(b.y + b.height); }).toBe(844);
        expect(await topmostIsInside(page, '#result-panel')).toBe(true);
        await page.locator('#result-close').click();
        await expect(panel(page)).toBeHidden();
    });
});
