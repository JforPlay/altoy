import { test, expect } from '@playwright/test';

const PAGE = 'story-viewer/story-search/';

test('default list, search, and selection render memories', async ({ page }) => {
    await page.goto(PAGE);

    const ships = page.locator('.story-search-ship');
    await expect(ships.first()).toBeVisible();
    const defaultCount = await ships.count();
    expect(defaultCount).toBeGreaterThan(5);

    await page.fill('#ship-search', '엔터프라이즈');
    await expect(ships.first()).toContainText('엔터프라이즈');

    await expect(page.locator('.story-search-results-title')).toContainText('엔터프라이즈');
    await expect(page.locator('.story-search-memory').first()).toBeVisible();

    const groups = page.locator('.story-search-group');
    expect(await groups.count()).toBeGreaterThan(0);
    const total = Number((await page.locator('.story-search-results-count').textContent()).replace(/\D/g, ''));
    expect(await page.locator('.story-search-memory').count()).toBe(total);
});

test('a name typed before the index arrives still opens its memories', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route('**/story_actor_index.json', async (route) => { await gate; await route.continue(); });
    await page.goto(PAGE);
    await page.fill('#ship-search', '엔터프라이즈');
    release();
    await expect(page.locator('.story-search-results-title')).toContainText('엔터프라이즈');
});

test('?gid= restores a selection and highlights it in the list', async ({ page }) => {
    await page.goto(`${PAGE}?gid=10706`);
    await expect(page.locator('.story-search-results-title')).toContainText('엔터프라이즈');
    await expect(page.locator('.story-search-ship[aria-pressed="true"]')).toContainText('엔터프라이즈');
});

test('each source group deep-links into a viewer that opens the memory', async ({ page }) => {
    await page.goto(PAGE);
    await page.fill('#ship-search', '엔터프라이즈');
    await expect(page.locator('.story-search-results-title')).toContainText('엔터프라이즈');

    const groups = page.locator('.story-search-group');
    for (let i = 0; i < await groups.count(); i++) {
        const group = groups.nth(i);
        const label = await group.locator('.section-title').textContent();
        const href = await group.locator('.story-search-memory').first().getAttribute('href');
        const title = await group.locator('.story-search-memory-title').first().textContent();

        await page.goto(href);
        // The heading may prefix the event name, so match on containment.
        await expect(page.locator('#story-viewer-view'), `${label} → ${href}`).toBeVisible();
        await expect(page.locator('#story-title')).toContainText(title.trim());
        await page.goBack();
    }
});
