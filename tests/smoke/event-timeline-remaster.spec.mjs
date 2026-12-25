/**
 * Event timeline 선택 복각 view: the 4th view button lists every 선택형 경량화 복각
 * banner (data/event-timeline/remaster_banners.json), only the search box filters
 * it, the #510/#521 timeline cards link into it, and the stored view survives a
 * reload. The last case feeds tampered responses to prove a ship missing from
 * ship_group_data, an unknown reward type, and a failed 별명 fetch all degrade
 * instead of breaking the view.
 *
 * Fixtures come from the committed banners file, never build artifacts.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const banners = JSON.parse(readFileSync(
    new URL('../../public/data/event-timeline/remaster_banners.json', import.meta.url), 'utf8'));
const TOTAL = banners.banners.length;

async function openView(page) {
    await page.goto('event-timeline/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#viewRemasterBtn')).toBeEnabled();
    await page.locator('#viewRemasterBtn').click();
    await expect(page.locator('.remaster-card')).toHaveCount(TOTAL);
}

test('선택 복각 view lists every banner and disables the non-search filters', async ({ page }) => {
    await openView(page);
    await expect(page.locator('#categoryFilter')).toBeDisabled();
    await expect(page.locator('#showJpDatesFilter')).toBeDisabled();
    await expect(page.locator('#searchInput')).toBeEnabled();
    await expect(page.locator('#viewRemasterBtn')).toHaveClass(/is-active/);
});

// The 6-ship 높은 탑의 장미 lineup must not stack one ship per line (too much scroll).
// Notes are served empty: a memo'd row takes a full line, and the committed notes
// file is the curator's to fill, so it must not decide this test.
test.describe('layout', () => {
    test.use({ serviceWorkers: 'block' });
    test.beforeEach(async ({ page }) => {
        await page.route(/remaster_banner_notes\.json/, route => route.fulfill({
            contentType: 'application/json', body: JSON.stringify({ timelineRows: ['510', '521'], banners: {} })
        }));
    });

    for (const [label, width, perRow] of [['desktop', 1280, 3], ['mobile', 375, 2]]) {
        test(`함순이 rows sit side by side (${label})`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await openView(page);
            const layout = await page.locator('.remaster-card').filter({ hasText: '높은 탑의 장미' })
                .evaluate(card => {
                    const tops = [...card.querySelector('.remaster-section .remaster-rows').children]
                        .map(r => Math.round(r.getBoundingClientRect().top));
                    const root = document.documentElement;
                    return {
                        firstLine: tops.filter(t => t === tops[0]).length,
                        overflowX: root.scrollWidth - root.clientWidth
                    };
                });
            expect(layout.firstLine).toBeGreaterThanOrEqual(perRow);
            expect(layout.overflowX).toBe(0);
        });
    }
});

test('banners are ordered by id (oldest original first)', async ({ page }) => {
    await openView(page);
    const byId = [...banners.banners].sort((a, b) => a.id - b.id).map(b => b.name);
    await expect(page.locator('.remaster-card-title')).toHaveText(byId);
});

test('gear icons sit on the equip viewer\'s rarity background', async ({ page }) => {
    await openView(page);
    const bg = page.locator('.remaster-card').filter({ hasText: '높은 탑의 장미' }).locator('img.remaster-equip-bg');
    await bg.scrollIntoViewIfNeeded();
    await expect(bg).toHaveAttribute('src', /weaponframes\/bg5\.webp$/);
    await expect.poll(() => bg.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
});

test('gear rarity uses the shared rarity badge styling', async ({ page }) => {
    await openView(page);
    const badge = page.locator('.remaster-card').filter({ hasText: '높은 탑의 장미' })
        .locator('.rarity-badge.rarity-UR');
    await expect(badge).toHaveText('UR');
    // rarity.css paints UR with the rainbow gradient; unstyled it stays 'none'.
    await expect(badge).toHaveCSS('background-image', /gradient/);
});

test('search filters banners, including by equip 별명', async ({ page }) => {
    await openView(page);
    const cards = page.locator('.remaster-card');

    await page.locator('#searchInput').fill('라이온포');
    await expect(cards).not.toHaveCount(TOTAL);
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('높은 탑의 장미');

    await page.locator('#searchInput').fill('zzzz없음');
    await expect(page.locator('#eventCount')).toHaveText('선택 복각 배너 0개');

    await page.locator('#clearBtn').click();
    await expect(cards).toHaveCount(TOTAL);
});

test('leaving the view re-enables the filters', async ({ page }) => {
    await openView(page);
    await page.locator('#viewTimelineBtn').click();
    await expect(page.locator('#categoryFilter')).toBeEnabled();
    await expect(page.locator('#showJpDatesFilter')).toBeEnabled();
});

test('the 선택형 경량화 복각 timeline card links into the view', async ({ page }) => {
    await page.goto('event-timeline/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#viewTimelineBtn')).toBeEnabled();
    await page.locator('#viewTimelineBtn').click();
    const card = page.locator('.event-card')
        .filter({ has: page.locator('.event-title', { hasText: '선택형 경량화 복각' }) })
        .filter({ hasText: '8배너' });
    await expect(card).toHaveCount(1);
    await card.getByRole('button', { name: '선택 복각 배너 보기' }).click();
    await expect(page.locator('.remaster-card')).toHaveCount(TOTAL);
    await expect(page.locator('#viewRemasterBtn')).toHaveClass(/is-active/);
});

test('the card link clears a search that only matched the timeline card', async ({ page }) => {
    await page.goto('event-timeline/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#viewTimelineBtn')).toBeEnabled();
    await page.locator('#viewTimelineBtn').click();
    await page.locator('#searchInput').fill('경량');
    const card = page.locator('.event-card').filter({ hasText: '8배너' });
    await expect(page.locator('.event-card')).toHaveCount(2);
    await card.getByRole('button', { name: '선택 복각 배너 보기' }).click();
    await expect(page.locator('.remaster-card')).toHaveCount(TOTAL);
    await expect(page.locator('#searchInput')).toHaveValue('');
});

test('the stored 선택 복각 view survives a reload', async ({ page }) => {
    await openView(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('.remaster-card')).toHaveCount(TOTAL);
    await expect(page.locator('#categoryFilter')).toBeDisabled();
});

test.describe('degraded data', () => {
    test.use({ serviceWorkers: 'block' });

    test('unknown ship, unknown reward type and a failed 별명 fetch still render', async ({ page }) => {
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));

        const tampered = structuredClone(banners);
        const rose = tampered.banners.find(b => b.id === 6);
        rose.rewards.push(
            { kind: 'ship', id: 1, name: '테스트함', source: '한정 건조' },
            { kind: 'other', type: 99, id: 7, name: '미지의 보상', source: '?' });
        await page.route(/remaster_banners\.json/, route =>
            route.fulfill({ contentType: 'application/json', body: JSON.stringify(tampered) }));
        await page.route(/equip_hearing\.json/, route => route.abort());

        await openView(page);
        const card = page.locator('.remaster-card').filter({ hasText: '높은 탑의 장미' });
        await expect(card).toContainText('테스트함');
        await expect(card).toContainText('시제형 406mm 3연장포 Mk.II');
        await expect(card.locator('.chip', { hasText: '라이온포' })).toHaveCount(0);
        await card.locator('details.remaster-others summary').click();
        await expect(card.locator('details.remaster-others')).toContainText('미지의 보상');
        expect(errors).toEqual([]);
    });

    test('filled note slots render, empty [] slots render nothing', async ({ page }) => {
        const rose = banners.banners.find(b => b.id === 6);
        const ship = rose.rewards.find(r => r.kind === 'ship');
        const equip = rose.rewards.find(r => r.kind === 'equip');
        const notes = {
            timelineRows: ['510', '521'],
            banners: {
                6: {
                    name: rose.name, lines: ['배너 메모 테스트'], items: {
                        [`ship:${ship.id}`]: { name: ship.name, lines: ['함순이 메모 테스트'] },
                        [`equip:${equip.id}`]: { name: equip.name, lines: [] }
                    }
                },
                7: { name: 'x', lines: [], items: {} }
            }
        };
        await page.route(/remaster_banner_notes\.json/, route =>
            route.fulfill({ contentType: 'application/json', body: JSON.stringify(notes) }));

        await openView(page);
        const card = page.locator('.remaster-card').filter({ hasText: rose.name });
        await expect(card.locator('.remaster-notes')).toHaveText('배너 메모 테스트');
        await expect(card.locator('.remaster-item-notes')).toHaveText('함순이 메모 테스트');
        await expect(page.locator('.remaster-notes, .remaster-item-notes')).toHaveCount(2);
    });

    test('the 한줄평 tag sits on the same line as the memo\'s first line', async ({ page }) => {
        const rose = banners.banners.find(b => b.id === 6);
        const ship = rose.rewards.filter(r => r.kind === 'ship')[1];
        const notes = {
            timelineRows: ['510', '521'],
            banners: { 6: { name: rose.name, lines: [], items: {
                [`ship:${ship.id}`]: { name: ship.name, lines: ['짧은 메모', '둘째 줄'] }
            } } }
        };
        await page.route(/remaster_banner_notes\.json/, route =>
            route.fulfill({ contentType: 'application/json', body: JSON.stringify(notes) }));

        await openView(page);
        const row = page.locator('.remaster-card').filter({ hasText: rose.name })
            .locator('.remaster-row').filter({ hasText: ship.name });
        const box = await row.evaluate(r => {
            const tag = r.querySelector('.remaster-note-tag').getBoundingClientRect();
            const line = r.querySelector('.remaster-note-line').getBoundingClientRect();
            return { tagMid: (tag.top + tag.bottom) / 2, lineTop: line.top, lineBottom: line.bottom };
        });
        expect(box.tagMid).toBeGreaterThanOrEqual(box.lineTop);
        expect(box.tagMid).toBeLessThanOrEqual(box.lineBottom);
    });

    test('a long memo stays in the grid, clamped to 2 lines, and 더보기 expands it', async ({ page }) => {
        const rose = banners.banners.find(b => b.id === 6);
        const ships = rose.rewards.filter(r => r.kind === 'ship');
        const [long, short] = [ships[3], ships[1]];
        const notes = {
            timelineRows: ['510', '521'],
            banners: { 6: { name: rose.name, lines: [], items: {
                [`ship:${long.id}`]: { name: long.name, lines: ['긴 메모 '.repeat(60), '둘째 줄'] },
                [`ship:${short.id}`]: { name: short.name, lines: ['짧은 메모'] }
            } } }
        };
        await page.route(/remaster_banner_notes\.json/, route =>
            route.fulfill({ contentType: 'application/json', body: JSON.stringify(notes) }));

        await openView(page);
        const card = page.locator('.remaster-card').filter({ hasText: rose.name });
        const grid = card.locator('.remaster-section .remaster-rows').first();
        // Config order kept; the memo'd row stays one grid cell wide.
        await expect(grid.locator('.remaster-row-name').first()).toHaveText(ships[0].name);
        const longRow = grid.locator('.remaster-row').filter({ hasText: long.name });
        const shortRow = grid.locator('.remaster-row').filter({ hasText: short.name });
        const widths = await grid.evaluate(g => [...g.children].map(r => Math.round(r.getBoundingClientRect().width)));
        expect(new Set(widths).size).toBe(1);

        // Each memo'd row is tagged under its icon; the short memo needs no 더보기.
        await expect(card.locator('.remaster-note-tag')).toHaveCount(2);
        await expect(longRow.locator('.remaster-note-tag')).toHaveText('한줄평');
        await expect(shortRow.getByRole('button', { name: '더보기' })).toBeHidden();

        const memo = longRow.locator('.remaster-item-notes');
        const lineHeight = await memo.evaluate(m => parseFloat(getComputedStyle(m).lineHeight));
        expect((await memo.boundingBox()).height).toBeLessThanOrEqual(lineHeight * 2 + 1);
        await longRow.getByRole('button', { name: '더보기' }).click();
        await expect(longRow.getByRole('button', { name: '접기' })).toHaveAttribute('aria-expanded', 'true');
        await expect.poll(async () => (await memo.boundingBox()).height).toBeGreaterThan(lineHeight * 3);
    });
});

// The page used to empty its data on pagehide, so after Back every search found nothing.
test('search still works on a page restored from the back/forward cache', async ({ page }) => {
    await page.goto('event-timeline/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#viewRemasterBtn')).toBeEnabled();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    await page.locator('#searchInput').fill('이벤트');
    await expect(page.locator('#eventCount')).toHaveText(/총 [1-9]\d*개/);
});
