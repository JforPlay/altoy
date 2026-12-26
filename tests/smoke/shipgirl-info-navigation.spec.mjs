import { test, expect } from '@playwright/test';

const PAGE = 'shipgirl/shipgirl-info/';
const openShip = (page) => page.locator('#detailView').evaluate((el) => !el.classList.contains('hidden') && new URL(location.href).searchParams.get('gid'));

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('Back returns to the same place in the list', async ({ page }) => {
    await page.goto(PAGE);
    await page.waitForSelector('.shipgirl-card');
    await page.evaluate(() => window.scrollTo(0, 6000));
    await page.waitForTimeout(200);
    const before = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => document.elementFromPoint(200, 500).closest('.shipgirl-card').click());
    await page.waitForSelector('#levelSlider');
    await page.goBack();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 100);
});

test('the 관계도 button opens the map on the same 함순이', async ({ page }) => {
    await page.goto(`${PAGE}?gid=10109`);
    const name = (await page.locator('.detail-title').evaluate((el) => el.firstChild.textContent)).trim();
    await page.getByRole('link', { name: '관계도에서 보기' }).click();
    await expect(page.locator('.relmap-head h2')).toHaveText(name);
});

test('dragging the level slider and Alt+Left keep the open 함순이', async ({ page }) => {
    await page.goto(`${PAGE}?gid=10109`);
    const slider = page.locator('#levelSlider');
    await slider.waitFor();
    await slider.scrollIntoViewIfNeeded();
    const level = await slider.inputValue();
    const box = await slider.boundingBox();
    const y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
    const start = box.x + box.width * 0.8;
    await touch('touchStart', start);
    for (let i = 1; i <= 8; i++) await touch('touchMove', start - i * 16);
    await touch('touchEnd');
    await expect.poll(() => slider.inputValue(), 'the drag must reach the slider').not.toBe(level);
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForTimeout(500);
    expect(await openShip(page)).toBe('10109');
});
