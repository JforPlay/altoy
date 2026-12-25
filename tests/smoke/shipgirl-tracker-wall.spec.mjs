/**
 * 요약 guard for /shipgirl/shipgirl-tracker/: the step gestures write the same records
 * the other views show, the 지표 switch re-reads the same tiles, and the order only
 * changes on entry, on a 지표 change or on 재정렬, never while sweeping.
 */
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

test.setTimeout(60_000);

const TRACKER_PATH = PAGE_CATALOG.find(({ key }) => key === 'SHIPGIRL_TRACKER')?.path;
if (!TRACKER_PATH) throw new Error('shipgirl-tracker-wall: SHIPGIRL_TRACKER missing from PAGE_CATALOG');

const cards = (page) => page.locator('#ship-list-container .ship-card');
const cardFor = (page, gid) => page.locator(`#ship-list-container .ship-card[data-ship-id="${gid}"]`);
const setView = async (page, view) => {
    await page.locator(`#view-group [data-key="${view}"]`).click();
    await expect(page.locator('#ship-list-container')).toHaveAttribute('data-view', view);
};
const order = (page, n = 12) => cards(page).evaluateAll((els, k) => els.slice(0, k).map((c) => c.dataset.shipId), n);
const accent = (page) => page.locator('#tracker').evaluate((el) => getComputedStyle(el).getPropertyValue('--tk-wall').trim());

async function bootWall(page) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(TRACKER_PATH);
    await expect(cards(page).first()).toBeVisible();
    await setView(page, 'wall');
}

test('지표 row is present only in 요약', async ({ page }) => {
    await bootWall(page);
    await expect(page.locator('#wall-metric-row')).toBeVisible();
    for (const view of ['ledger', 'cards']) {
        await setView(page, view);
        await expect(page.locator('#wall-metric-row')).toBeHidden();
    }
});

test('a tile walks the 육성 레벨 ladder both ways and 목록 agrees', async ({ page }) => {
    await bootWall(page);
    const [gid] = await order(page, 1);
    const card = cardFor(page, gid);
    const tile = card.locator('.hit');
    const pressed = async (expected) => {
        await setView(page, 'ledger');
        for (const [key, on] of Object.entries(expected)) await expect(card.locator(`[data-key="${key}"]`), key).toHaveAttribute('aria-pressed', String(on));
        await setView(page, 'wall');
    };
    await expect(card).toHaveAttribute('data-wall', '0');
    await tile.click();
    await expect(card).toHaveAttribute('data-wall', '1');
    await pressed({ get: true, upgrade: false, 120: false }); // rung 1 is 보유 alone
    await tile.click();
    await expect(card).toHaveAttribute('data-wall', '2');
    await pressed({ get: true, upgrade: true, 120: true, 125: false });
    for (let i = 0; i < 3; i++) await tile.click(); // clamps
    await expect(card).toHaveAttribute('data-wall', '3');
    await expect(card).toHaveClass(/top/);
    await tile.click({ modifiers: ['Shift'] });
    await expect(card).toHaveAttribute('data-wall', '2');
    await tile.click({ button: 'right' });
    await expect(card).toHaveAttribute('data-wall', '1');
});

test('지표 switch re-reads the tiles against another ladder', async ({ page }) => {
    await bootWall(page);
    const [gid] = await order(page, 1);
    const card = cardFor(page, gid);
    for (let i = 0; i < 3; i++) await card.locator('.hit').click();
    await expect(card).toHaveAttribute('data-wall', '3');
    const lv = await accent(page);
    expect(lv).not.toBe('');

    await page.locator('#wall-metric-group [data-key="skl"]').click();
    expect(await accent(page)).not.toBe(lv);
    await expect(card).toHaveAttribute('data-wall', '0');
    await expect(card).not.toHaveClass(/\bun\b/); // owned whatever the 지표
    for (let i = 0; i < 3; i++) await card.locator('.hit').click();
    await setView(page, 'ledger');
    await expect(card.locator('[data-action="skl"]')).toContainText('완료');
});

test('order is descending and holds still until 재정렬', async ({ page }) => {
    await bootWall(page);
    const before = await order(page);
    const late = cardFor(page, before[8]);
    await late.locator('.hit').click();
    expect(await order(page)).toEqual(before);
    await page.locator('#wall-sort-btn').click();
    await expect.poll(async () => (await order(page))[0]).toBe(before[8]);
    const values = await cards(page).evaluateAll((els) => els.map((c) => Number(c.dataset.wall)));
    expect(values).toEqual([...values].sort((a, b) => b - a));

    // 스작 is 0 for everyone: ownership still decides the tie.
    await page.locator('#wall-metric-group [data-key="skl"]').click();
    expect((await order(page))[0]).toBe(before[8]);
});

test('정보 보기 opens the panel instead of writing progress', async ({ page }) => {
    await bootWall(page);
    await page.locator('#wall-mode-group [data-key="info"]').click();
    const card = cards(page).first();
    await card.locator('.hit').click();
    await expect(page.locator('#tk-panel')).toHaveClass(/open/);
    await expect(card).toHaveAttribute('data-wall', '0');
});

test('a tile is a labelled button usable from the keyboard', async ({ page }) => {
    await bootWall(page);
    const card = cards(page).first();
    await expect(card.locator('.hit')).toHaveAttribute('aria-label', /육성 레벨/);
    await card.locator('.hit').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // focus survived the repaint
    await expect(card).toHaveAttribute('data-wall', '2');
});

test('a stored 요약 preference boots sorted', async ({ page }) => {
    await bootWall(page);
    const gid = (await order(page))[8];
    for (let i = 0; i < 3; i++) await cardFor(page, gid).locator('.hit').click();
    await page.reload();
    await expect(cards(page).first()).toBeVisible();
    await expect(page.locator('#ship-list-container')).toHaveAttribute('data-view', 'wall');
    expect((await order(page))[0]).toBe(gid);
});

test.describe('touch', () => {
    test.use({ hasTouch: true });
    test('a long press steps down once', async ({ page }) => {
        await bootWall(page);
        const card = cards(page).first();
        const hit = card.locator('.hit');
        for (let i = 0; i < 2; i++) await hit.click();
        await expect(card).toHaveAttribute('data-wall', '2');
        await hit.dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true });
        await expect(card).toHaveAttribute('data-wall', '1');
        // the click that follows the press must not step back up
        await hit.dispatchEvent('pointerup', { pointerType: 'touch', bubbles: true });
        await hit.dispatchEvent('click', { bubbles: true });
        await expect(card).toHaveAttribute('data-wall', '1');
    });
});
