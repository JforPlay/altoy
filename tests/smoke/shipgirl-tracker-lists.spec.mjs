/**
 * Multi-name search, named lists and saved filters on /shipgirl/shipgirl-tracker/.
 */
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

test.setTimeout(60_000);

const TRACKER_PATH = PAGE_CATALOG.find(({ key }) => key === 'SHIPGIRL_TRACKER')?.path;
const cards = (page) => page.locator('#ship-list-container .ship-card');
const names = (page) => page.locator('#ship-list-container .nm').allTextContents();
const count = (page) => page.locator('#shown-count');
const scope = (page, name) => page.locator('#list-nav .tk-nav', { hasText: name });

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(TRACKER_PATH);
    await expect(cards(page).first()).toBeVisible();
});

test('commas split names; a full name is exact and partial text matches all', async ({ page }) => {
    await page.fill('#search-bar', '라피, 헬레나, 엔터프라이즈,');
    await expect(page.locator('.tk-term')).toHaveCount(3);
    await expect(count(page)).toHaveText('3');
    expect((await names(page)).sort()).toEqual(['라피', '엔터프라이즈', '헬레나']);

    await page.locator('.tk-term').first().click(); // remove 라피
    await expect(count(page)).toHaveText('2');
    await page.fill('#search-bar', '라피'); // still typing: every name containing it
    await expect.poll(async () => (await names(page)).filter((n) => n.includes('라피')).length).toBeGreaterThan(1);
});

test('keyboard: arrows pick a suggestion, Backspace drops the last name', async ({ page }) => {
    const input = page.locator('#search-bar');
    await input.pressSequentially('헬레나');
    await expect(page.locator('#search-dropdown [role="option"]').first()).toBeVisible();
    await input.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', 'search-opt-0');
    await input.press('Enter');
    await expect(page.locator('.tk-term')).toHaveCount(1);
    await expect(count(page)).toHaveText('1');
    await input.press('Backspace');
    await expect(page.locator('.tk-term')).toHaveCount(0);
});

test('a pasted column of names becomes one search', async ({ page }) => {
    await page.locator('#search-bar').focus();
    await page.evaluate(() => {
        const data = new DataTransfer();
        data.setData('text', '라피\n헬레나\n없는이름<img src=x>');
        document.getElementById('search-bar').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(page.locator('.tk-term')).toHaveCount(3);
    await expect(page.locator('.tk-term.none')).toHaveCount(1);
    await expect(page.locator('.tk-term.none img')).toHaveCount(0);
    await expect(count(page)).toHaveText('2');
});

test('search results go into a new list, which then combines with filters', async ({ page }) => {
    await page.fill('#search-bar', '라피, 헬레나, 엔터프라이즈,');
    await expect(count(page)).toHaveText('3');
    // It reads as one phrase with the count: "3척 목록에 담기".
    const near = await page.locator('[data-action="list-results"]').boundingBox();
    const total = await page.locator('.tk-count').boundingBox();
    expect(near.x - (total.x + total.width)).toBeLessThan(24);
    await page.locator('[data-action="list-results"]').click();
    await page.fill('.tk-pop input', '120 <우선>');
    await page.locator('.tk-pop form button').click();
    await page.keyboard.press('Escape');
    await expect(scope(page, '120 <우선>')).toContainText('3');

    await page.locator('[data-action="clear"]').click();
    await scope(page, '120 <우선>').click();
    await expect(count(page)).toHaveText('3');
    await page.locator('#filter-facets [data-key="rarities:SSR"]').click();
    await expect(count(page)).toHaveText('1');

    // Scope and filter are where the visitor left them.
    await page.reload();
    await expect(cards(page).first()).toBeVisible();
    await expect(count(page)).toHaveText('1');
    await expect(scope(page, '120 <우선>')).toHaveAttribute('aria-pressed', 'true');
});

test('a list can be edited from a card, renamed and deleted without touching records', async ({ page }) => {
    const first = cards(page).first();
    await first.locator('[data-key="get"]').click();
    await page.locator('#tk-side [data-action="new-list"]').click();
    await page.fill('.tk-pop input', '1함대');
    await page.keyboard.press('Enter');
    await expect(scope(page, '1함대')).toContainText('0');

    await first.hover();
    await first.locator('[data-action="list"]').click();
    await page.locator('.tk-pop [data-pop]').first().click();
    await expect(page.locator('.tk-pop [data-pop]').first()).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(first.locator('[data-action="list"]')).toBeFocused();
    await expect(scope(page, '1함대')).toContainText('1');

    await scope(page, '1함대').click();
    await expect(count(page)).toHaveText('1');
    await page.locator('[data-action="rename-list"]').click();
    await page.fill('.tk-pop input', '2함대');
    await page.keyboard.press('Enter');
    await expect(scope(page, '2함대')).toBeVisible();

    await page.locator('[data-action="drop-list"]').click();
    await page.locator('#modal-confirm-btn').click();
    await expect(scope(page, '2함대')).toHaveCount(0);
    await expect(scope(page, '전체')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#owned-count')).toHaveText('1');
});

test('메모 있음 is a built-in list that follows the memos', async ({ page }) => {
    await scope(page, '메모 있음').click();
    await expect(page.locator('#tracker-empty')).toContainText('메모를 눌러');
    await scope(page, '전체').click();
    await cards(page).first().locator('[data-action="memo"]').click();
    await page.fill('#tk-memo', '이벤트 전에 120');
    await page.keyboard.press('Escape');
    await expect(scope(page, '메모 있음')).toContainText('1');
    await scope(page, '메모 있음').click();
    await expect(count(page)).toHaveText('1');
    await page.reload(); // the open list is remembered
    await expect(count(page)).toHaveText('1');
    await cards(page).first().locator('[data-action="memo"]').click();
    await page.fill('#tk-memo', '');
    await page.keyboard.press('Escape');
    await expect(cards(page)).toHaveCount(0); // it left the list with its memo
});

test('a filter set is saved, toggled on and off, and deleted', async ({ page }) => {
    const all = await count(page).textContent();
    await page.locator('#filter-facets [data-key="rarities:UR"]').click();
    await page.locator('#filter-facets [data-key="types:1"]').click();
    const filtered = await count(page).textContent();
    expect(filtered).not.toBe(all);
    await page.locator('[data-action="save-filter"]').click();
    await page.fill('.tk-pop input', 'UR 구축');
    await page.keyboard.press('Enter');

    const saved = page.locator('#saved-nav [data-action="saved"]');
    await expect(saved).toHaveAttribute('aria-pressed', 'true');
    await expect(saved).toContainText(filtered);
    await expect(page.locator('[data-action="save-filter"]')).toHaveCount(0); // already saved
    await saved.click();
    await expect(count(page)).toHaveText(all);
    await page.reload();
    await saved.click();
    await expect(count(page)).toHaveText(filtered);

    await page.locator('#saved-nav .tk-saved').hover();
    await page.locator('#saved-nav [data-action="drop-saved"]').click();
    await page.locator('#modal-confirm-btn').click();
    await expect(saved).toHaveCount(0);
});

test('lists and records follow changes made in another tab', async ({ page, context }) => {
    const other = await context.newPage();
    await other.goto(TRACKER_PATH);
    await expect(cards(other).first()).toBeVisible();
    await other.locator('#tk-side [data-action="new-list"]').click();
    await other.fill('.tk-pop input', '다른 탭');
    await other.keyboard.press('Enter');
    await cards(other).first().locator('[data-key="get"]').click();
    await expect(scope(page, '다른 탭')).toBeVisible();
    await expect(cards(page).first().locator('[data-key="get"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#owned-count')).toHaveText('1');
});
