import { test, expect } from '@playwright/test';

for (const [path, card] of [
    ['shipgirl/shipgirl-info/', '.shipgirl-card'],
    ['map/boss-viewer/', '.boss-card'],
    ['equip/equip-viewer/', '.hearing-card'],
]) {
    test(`${path} adds cards while the page scrolls`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 664 });
        await page.goto(path);
        const cards = page.locator(card);
        await expect(cards.first()).toBeVisible();
        const first = await cards.count();
        expect(first).toBeLessThan(200);
        await expect.poll(async () => {
            await page.mouse.wheel(0, 3000);
            return cards.count();
        }).toBeGreaterThan(first + 60);
    });
}

test('the skin list keeps filling a screen taller than one batch', async ({ page }) => {
    await page.setViewportSize({ width: 3840, height: 2160 });
    await page.goto('skin/skin-list-viewer/');
    await expect.poll(() => page.locator('.sl-scroll').evaluate((box) => box.scrollHeight > box.clientHeight + 800)).toBe(true);
});

test('the boss list draws while the search library is out of reach', async ({ page }) => {
    await page.route(/cdn\.jsdelivr\.net/, () => {}); // never answers
    await page.goto('map/boss-viewer/', { waitUntil: 'commit' });
    await expect(page.locator('.boss-card').first()).toBeVisible();
});

test('the BGM controls can be reached on a phone on its side', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 340 });
    await page.goto('misc/bgm-player/');
    const audio = page.locator('audio').first();
    await audio.scrollIntoViewIfNeeded();
    await expect(audio).toBeInViewport({ ratio: 1 });
});

test('the juustagram gallery shows the small copy of a picture, and the picture where there is none', async ({ page }) => {
    let small, plain;
    await page.route('**/data/juustagram_lite.json*', async (route) => {
        const posts = await (await route.fetch()).json();
        [small, plain] = Object.values(posts).filter((post) => post.picture);
        small.thumb = 'juustagram/thumbs/small.webp';
        plain.thumb = null;
        await route.fulfill({ json: posts });
    });
    await page.goto('juustagram/');
    const src = (post) => page.locator(`.gallery-thumbnail[data-post-id="${post.id}"] img`)
        .evaluate((img) => img.dataset.src || img.src);
    await expect(page.locator('.gallery-thumbnail').first()).toBeAttached();
    expect(await src(small)).toMatch(/\/juustagram\/thumbs\/small\.webp$/);
    expect(await src(plain)).toContain(plain.picture);
    // Opened, the post still shows the full picture.
    await page.locator(`.gallery-thumbnail[data-post-id="${small.id}"]`).click();
    await expect(page.locator(`#post-display img[src$="${small.picture}"]`)).toBeAttached();
});
