import { test, expect } from '@playwright/test';

// Two banners that are always running. Their art is blocked, so the fallback picture (wider than the slide) shows.
const BANNERS = Object.fromEntries([1, 2].map((id) => [id, {
    id, type: 3, pic: `stub${id}`, param: '', time: [[[2020, 1, 1], [0, 0, 0]], [[2099, 1, 1], [0, 0, 0]]],
}]));

test.beforeEach(async ({ page }) => {
    await page.route('**/data/activity_banner.json', (route) => route.fulfill({ json: BANNERS }));
    await page.route(/mainuibanner/, (route) => route.abort());
});

test('the homepage boots while the analytics host never answers', async ({ page }) => {
    await page.route(/static\.cloudflareinsights\.com/, () => {});
    await page.goto('./', { waitUntil: 'commit' });
    await expect(page.locator('.event-banner')).toHaveCount(2);
    await expect(page.locator('#birthdayList .birthday-item').first()).toBeAttached();
});

for (const width of [390, 820, 1280]) {
    test(`an event slide is exactly as wide as its track at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 700 });
        await page.goto('./');
        await expect(page.locator('.event-banner')).toHaveCount(2);
        const { track, slides } = await page.evaluate(() => ({
            track: document.querySelector('.event-carousel-track').clientWidth,
            slides: [...document.querySelectorAll('.event-banner')].map((slide) => slide.offsetWidth),
        }));
        expect(slides).toEqual([track, track]);
    });
}
