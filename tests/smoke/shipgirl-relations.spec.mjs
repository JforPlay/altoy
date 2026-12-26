import { test, expect } from '@playwright/test';

const PAGE = 'shipgirl/shipgirl-relations/';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('phone: the info panel folds to its header and stays folded', async ({ page }) => {
    await page.goto(`${PAGE}?gid=10109`);
    const panel = page.locator('#relmap-panel');
    const height = () => panel.evaluate((el) => el.offsetHeight);
    await expect(panel.locator('.relmap-row').nth(5)).toBeAttached();
    await expect.poll(height).toBeGreaterThan(300);

    await panel.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(panel.locator('.relmap-close'), 'the header must not scroll away').toBeInViewport({ ratio: 1 });

    await panel.locator('.relmap-fold').tap();
    await expect.poll(height).toBeLessThan(120);
    expect(new URL(page.url()).searchParams.get('gid')).toBe('10109');

    await page.locator('#relmap-search').fill('아야나미');
    await page.locator('#relmap-search').press('Enter');
    await expect(panel.locator('h2')).toHaveText('아야나미');
    expect(await height()).toBeLessThan(120);

    const cdp = await page.context().newCDPSession(page);
    const swipe = async (dy) => {
        const { x, y } = await panel.locator('.relmap-head').evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x, y: at }] });
        await touch('touchStart', y);
        for (let i = 1; i <= 6; i++) await touch('touchMove', y + (dy * i) / 6);
        await touch('touchEnd');
    };
    await swipe(-90);
    await expect.poll(height).toBeGreaterThan(300);
    await swipe(90);
    await expect.poll(height).toBeLessThan(120);
});

test('phone: a tap low on the map selects that 함순이, not the panel row that opens under the finger', async ({ page }) => {
    await page.goto(`${PAGE}?gid=10109`);
    await expect(page.locator('.relmap-row').nth(5)).toBeAttached();
    await page.waitForTimeout(800); // the fly-to
    await page.locator('.relmap-close').tap();
    await expect(page.locator('#relmap-panel')).toBeHidden();
    // She sits in the middle of the uncovered part at zoom 1.4: find a dot in what the panel will cover.
    const target = await page.evaluate(async () => {
        const { nodes } = await (await fetch(new URL('../../data/relmap/relmap_graph.json', location.href))).json();
        const box = document.querySelector('#relmap-canvas').getBoundingClientRect();
        const me = nodes.find((n) => n[0] === 10109);
        const at = (n) => ({ gid: String(n[0]), x: box.left + box.width / 2 + (n[3] - me[3]) * 1.4, y: box.top + box.height / 2 - innerHeight * 0.225 + (n[4] - me[4]) * 1.4 });
        return nodes.map(at).find((p) => p.x > 40 && p.x < innerWidth - 40 && p.y > innerHeight * 0.68 && p.y < innerHeight - 60);
    });
    expect(target, 'a dot in the lower part of the map').toBeTruthy();
    await page.touchscreen.tap(target.x, target.y);
    await page.waitForTimeout(500);
    expect(new URL(page.url()).searchParams.get('gid')).toBe(target.gid);
});
