import { test, expect } from '@playwright/test';

test('a chapter that fails to load says so and opens on the next click', async ({ page }) => {
    await page.route('**/main_story_chapters/**', (route) => route.abort());
    await page.goto('story-viewer/main-story/');
    const card = page.locator('#event-grid .grid-card').nth(1);
    await card.click();
    await expect(page.locator('#error-container')).toBeVisible();
    await expect(card).toBeVisible();

    await page.unroute('**/main_story_chapters/**');
    await card.click();
    await expect(page.locator('#memory-grid .grid-card').first()).toBeVisible();
});

test('the event list comes back with the same card in the same place', async ({ page }) => {
    await page.goto('story-viewer/event-story/');
    const card = page.locator('#event-grid .grid-card:not(:has-text("메인스토리"))').nth(20);
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // The rows above get their real height (content-visibility) a few frames after a jump.
    await page.evaluate(() => new Promise((resolve) => {
        let frames = 10;
        const tick = () => (frames-- ? requestAnimationFrame(tick) : resolve());
        tick();
    }));
    const top = (await card.boundingBox()).y;
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);

    await card.click();
    await page.locator('#back-to-event-selection').click();
    await expect.poll(async () => Math.abs((await card.boundingBox()).y - top)).toBeLessThan(5);
});
