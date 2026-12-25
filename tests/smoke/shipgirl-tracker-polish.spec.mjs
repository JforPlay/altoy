/**
 * Layout and state guard for /shipgirl/shipgirl-tracker/: no horizontal overflow,
 * every action reachable at 320px, only nearby cards drawn, the detail panel, the
 * 스작/호감작 menu, the 풀돌 rule and the facet filters.
 */
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

test.setTimeout(60_000);

const TRACKER_PATH = PAGE_CATALOG.find(({ key }) => key === 'SHIPGIRL_TRACKER')?.path;
if (!TRACKER_PATH) throw new Error('shipgirl-tracker-polish: SHIPGIRL_TRACKER missing from PAGE_CATALOG');

const cards = (page) => page.locator('#ship-list-container .ship-card');
const setView = (page, view) => page.locator(`#view-group [data-key="${view}"]`).click();

async function boot(page, viewport = { width: 1440, height: 900 }) {
    await page.setViewportSize(viewport);
    await page.goto(TRACKER_PATH);
    await expect(cards(page).first()).toBeVisible();
}

test('no horizontal overflow at reviewed widths, in every view', async ({ page }) => {
    for (const width of [1440, 1024, 768, 390, 320]) {
        await boot(page, { width, height: 900 });
        for (const view of ['cards', 'ledger', 'wall']) {
            await setView(page, view);
            await expect(page.locator('#ship-list-container')).toHaveAttribute('data-view', view);
            const over = await page.evaluate(() => {
                const main = document.getElementById('tk-main');
                return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, main.scrollWidth - main.clientWidth);
            });
            expect(over, `${width}px ${view}`).toBeLessThanOrEqual(0);
        }
    }
});

test('320px: title and actions are visible and do not overlap', async ({ page }) => {
    await boot(page, { width: 320, height: 800 });
    const title = await page.locator('.tk-title h1').boundingBox();
    for (const id of ['score-modal-btn', 'goal-modal-btn', 'more-btn', 'filter-btn', 'view-group']) {
        const box = await page.locator(`#${id}`).boundingBox();
        expect(box, id).not.toBeNull();
        expect(box.x, id).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, id).toBeLessThanOrEqual(320);
        expect(box.y >= title.y + title.height || box.x >= title.x + title.width, `${id} clears the title`).toBe(true);
    }
});

test('only cards near the viewport are drawn, and scrolling draws the rest', async ({ page }) => {
    await boot(page);
    const total = Number((await page.locator('#shown-count').textContent()).replace(/\D/g, ''));
    expect(total).toBeGreaterThan(800);
    expect(await cards(page).count()).toBeLessThan(100);
    const heightBefore = await page.locator('#tk-main').evaluate((el) => el.scrollHeight);
    await page.locator('#tk-main').evaluate((el) => el.scrollTo(0, 5000));
    await expect.poll(() => cards(page).count()).toBeGreaterThan(48);
    // The spacer already held the full height, so the scrollbar did not jump.
    const heightAfter = await page.locator('#tk-main').evaluate((el) => el.scrollHeight);
    expect(Math.abs(heightAfter - heightBefore) / heightBefore).toBeLessThan(0.05);
});

test('detail panel opens below the navbar, saves the memo and returns focus', async ({ page }) => {
    await boot(page);
    const first = cards(page).first();
    await first.locator('[data-action="memo"]').click();
    const panel = page.locator('#tk-panel');
    await expect(panel).toHaveClass(/open/);
    await expect(page.locator('#tk-memo')).toBeFocused();
    const navH = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--navbar-height')) || 65);
    expect((await panel.boundingBox()).y).toBeGreaterThanOrEqual(navH - 1);

    await page.fill('#tk-memo', '<b>다음 이벤트</b>');
    await page.keyboard.press('Escape');
    await expect(panel).not.toHaveClass(/open/);
    await expect(first.locator('[data-action="memo"]')).toContainText('<b>다음 이벤트</b>'); // literal text
    await expect(first.locator('[data-action="open"]').first()).toBeFocused();
    await page.reload();
    await expect(cards(page).first().locator('[data-action="memo"]')).toContainText('다음 이벤트');
});

test('status menu selects an exact value and returns focus', async ({ page }) => {
    await boot(page);
    const aff = cards(page).first().locator('[data-action="aff"]');
    await aff.click();
    const menu = page.locator('.st-status-menu');
    await expect(menu).toBeVisible();
    await menu.locator('[data-value="2"]').click();
    await expect(aff).toContainText('100 완료');
    await expect(aff).toBeFocused();
});

test('cards is the default view and switching keeps the records', async ({ page }) => {
    await boot(page);
    await expect(page.locator('#ship-list-container')).toHaveAttribute('data-view', 'cards');
    const get = cards(page).first().locator('[data-key="get"]');
    await get.click();
    await expect(get).toBeFocused(); // the button was repainted under the pointer
    await expect(page.locator('#owned-count')).toHaveText('1');
    await setView(page, 'wall');
    await expect(cards(page).first()).toHaveAttribute('data-wall', '1');
    await setView(page, 'ledger');
    await expect(cards(page).first().locator('[data-key="get"]')).toHaveAttribute('aria-pressed', 'true');
});

test('unchecking 풀돌 leaves Lv120 standing, also after a reload', async ({ page }) => {
    // META / UR / research ships reach Lv120 without 한계돌파.
    await boot(page);
    const step = (key) => cards(page).first().locator(`[data-key="${key}"]`);
    await step('120').click();
    await expect(step('upgrade')).toHaveAttribute('aria-pressed', 'true'); // forward rule
    await step('upgrade').click();
    for (let round = 0; round < 2; round++) {
        await expect(step('upgrade')).toHaveAttribute('aria-pressed', 'false');
        await expect(step('120')).toHaveAttribute('aria-pressed', 'true');
        await page.reload();
        await expect(cards(page).first()).toBeVisible();
    }
});

test('bulk check asks first and touches only what is shown', async ({ page }) => {
    await boot(page);
    await page.fill('#search-bar', '라피,');
    await expect(page.locator('#shown-count')).toHaveText('1');
    await page.locator('#more-btn').click();
    await page.locator('.tk-pop [data-pop="level"]').click();
    await expect(page.locator('#modal-text')).toContainText('1척');
    await expect(page.locator('#owned-count')).toHaveText('0');
    await page.locator('#modal-confirm-btn').click();
    await expect(page.locator('#owned-count')).toHaveText('1');
    await expect(cards(page).first().locator('[data-key="120"]')).toHaveAttribute('aria-pressed', 'true');
});

test('점수판 and 연구 목표 load on first use', async ({ page }) => {
    await boot(page);
    await cards(page).nth(5).locator('[data-key="get"]').click();
    await page.locator('#score-modal-btn').click();
    await expect(page.locator('#fleet-tech-container table')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('#goal-modal-btn').click();
    await expect(page.locator('#goal-modal .goal-card')).toBeVisible();
});

test('a facet ORs its values and a chip removes just one', async ({ page }) => {
    await boot(page);
    const ids = await cards(page).evaluateAll((els) => els.slice(0, 3).map((c) => c.dataset.shipId));
    await page.evaluate(([a, b, c]) => {
        localStorage.setItem('shipgirlInvestment', JSON.stringify({ v: 1, d: { [a]: { aff: 1 }, [b]: { aff: 2 }, [c]: { aff: 2 } } }));
    }, ids);
    await boot(page);
    const count = page.locator('#shown-count');
    await page.locator('#filter-facets summary[data-key="aff"]').click();
    await page.locator('#filter-facets [data-key="aff:1"]').click(); // 100 예정
    await expect(count).toHaveText('1');
    await page.locator('#filter-facets [data-key="aff:2"]').click(); // 100 완료
    await expect(count).toHaveText('3'); // the union, not the last click
    await expect(page.locator('#filter-chips .tk-chip')).toHaveCount(2);
    await page.locator('#filter-chips .tk-chip').first().click();
    await expect(count).toHaveText('2');
});

test('filter groups remember being folded or opened', async ({ page }) => {
    await boot(page);
    const group = (key) => page.locator(`#filter-facets details:has(> summary[data-key="${key}"])`);
    await expect(page.locator('#filter-facets details').first()).toHaveAttribute('data-facets', 'getAttr');
    await group('getAttr').locator('summary').click();   // folded by default
    await group('rarities').locator('summary').press('Enter'); // open by default
    for (let round = 0; round < 2; round++) {
        await expect(group('getAttr')).toHaveAttribute('open', '');
        await expect(group('rarities')).not.toHaveAttribute('open');
        await page.reload();
        await expect(cards(page).first()).toBeVisible();
    }
});

test('desktop: the sidebar folds, stays folded and still says what is applied', async ({ page }) => {
    await boot(page);
    const btn = page.locator('#side-btn');
    const side = page.locator('#tk-side-body');
    const place = await btn.boundingBox();
    await page.locator('#filter-facets [data-key="rarities:SR"]').click();
    await page.locator('#tk-main').evaluate((el) => el.scrollTo(0, 3000));
    await btn.click();
    await expect(side).toBeHidden();
    await expect(btn).toBeFocused();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(await btn.boundingBox()).toEqual(place); // same spot: fold and unfold without moving the pointer
    await expect(page.locator('#rail-badge')).toHaveText('1');
    // The new width is filled with cards, not left short.
    await expect.poll(() => page.evaluate(() => document.getElementById('tk-spacer').getBoundingClientRect().top > innerHeight)).toBe(true);
    await page.reload();
    await expect(cards(page).first()).toBeVisible();
    await expect(side).toBeHidden();
    await page.locator('.tk-rail [data-key="filters"]').click();
    await expect(side).toBeVisible();
    await expect(page.locator('#tk-side-filters h2')).toBeInViewport();
    await expect(btn).toBeFocused();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
});

test('jumping past the drawn cards stays where it was asked to go', async ({ page }) => {
    await boot(page);
    const main = page.locator('#tk-main');
    await main.evaluate((el) => el.scrollTo(0, 5000));
    await expect.poll(() => page.evaluate(() => document.getElementById('tk-spacer').getBoundingClientRect().top > innerHeight)).toBe(true);
    expect(await main.evaluate((el) => el.scrollTop)).toBe(5000);
    expect(await cards(page).count()).toBeLessThan(200);
});

test('folding the sidebar keeps the card being looked at in view', async ({ page }) => {
    await boot(page);
    await page.locator('#tk-main').evaluate((el) => el.scrollTo(0, 3000));
    await expect.poll(() => page.evaluate(() => document.getElementById('tk-spacer').getBoundingClientRect().top > innerHeight)).toBe(true);
    const topCard = () => page.evaluate(() => {
        const edge = document.getElementById('tk-tools').getBoundingClientRect().bottom;
        const el = [...document.querySelectorAll('.ship-card')].find((c) => c.getBoundingClientRect().bottom > edge);
        return el.dataset.shipId;
    });
    const gid = await topCard();
    await page.locator('#side-btn').click();
    await page.waitForTimeout(300);
    const box = await page.locator(`.ship-card[data-ship-id="${gid}"]`).boundingBox();
    expect(box.y + box.height).toBeGreaterThan(150);
    expect(box.y).toBeLessThan(900);
});

test('phone: the filter sheet filters and closes back to the results', async ({ page }) => {
    await boot(page, { width: 390, height: 844 });
    await expect(page.locator('#tk-side')).toBeHidden();
    await page.locator('#filter-btn').click();
    await expect(page.locator('#tk-side')).toBeVisible();
    await page.locator('#filter-facets [data-key="rarities:UR"]').click();
    await page.locator('#show-results').click();
    await expect(page.locator('#tk-side')).toBeHidden();
    await expect(page.locator('#filter-badge')).toHaveText('1');
    await expect(cards(page).first()).toHaveClass(/rarity-UR/);
});
