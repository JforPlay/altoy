import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';
import { seedFuse } from './helpers.mjs';

test.setTimeout(60_000);

const pathOf = (key) => {
    const p = PAGE_CATALOG.find((e) => e.key === key)?.path;
    if (!p) throw new Error(`annual-audit-fixes: ${key} missing from PAGE_CATALOG`);
    return p;
};
const open = (page, key, query = '') => page.goto(pathOf(key) + query, { waitUntil: 'domcontentloaded' });

test('secretary story: the search text and the 완료됨 filter work together', async ({ page }) => {
    await seedFuse(page);
    await open(page, 'SECRETARY_STORY');
    const cards = page.locator('#event-grid .grid-card');
    await expect(cards.nth(5)).toBeVisible();
    const total = await cards.count();
    const name = (await cards.nth(3).locator('.card-title').textContent()).trim();

    await cards.nth(3).locator('.card-checkbox').click();
    await expect(cards.nth(3)).toHaveClass(/completed-card/);
    await page.locator('.filter-btn[data-filter="completed"]').click();
    await expect(cards).toHaveCount(1);

    await page.locator('#search-bar').fill('존재하지않는이름');
    await expect(cards).toHaveCount(0);
    await page.locator('#search-bar').fill(name);
    await expect(cards).toHaveCount(1);
    await page.locator('#search-bar').fill('');
    await page.locator('.filter-btn[data-filter="all"]').click();
    await expect(cards).toHaveCount(total);
});

test('equip viewer: a 전용 장비 offers no icon save, and a double click locks the page once', async ({ page }) => {
    await seedFuse(page);
    await open(page, 'EQUIP_VIEWER');
    await expect(page.locator('.hearing-card').first()).toBeVisible(); // booted, listeners on
    await page.locator('#viewToggle [role="tab"]').first().click(); // 간략히
    const equip = page.locator('.equip-card:not([data-sp-weapon="1"])').first();
    await expect(equip).toBeVisible();
    await equip.evaluate((card) => { card.click(); card.click(); });
    await expect(page.locator('#detailPanel')).toHaveClass(/open/);
    await expect(page.locator('#detailDownloadBtn')).toBeVisible();
    await page.locator('#detailPanelClose').click();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');

    const sp = page.locator('.equip-card[data-sp-weapon="1"]').first();
    await expect(async () => { // cards arrive in batches, these near the end
        await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
        expect(await sp.count()).toBe(1);
    }).toPass();
    await sp.dispatchEvent('click');
    await expect(page.locator('#detailPanel')).toHaveClass(/open/);
    await expect(page.locator('#detailDownloadBtn')).toBeHidden();
});

test('equip upgrade: clicking the active nation again keeps a type tab lit', async ({ page }) => {
    await open(page, 'EQUIP_UPGRADE');
    const nation = page.locator('.cat1-tab').first();
    await nation.click();
    await expect(page.locator('.cat2-tab.active')).toHaveCount(1);
    await nation.click();
    await expect(page.locator('.cat2-tab.active')).toHaveCount(1);
});

test('build sim: 풀 초기화 keeps the banner pickups, and a fast second 10연차 counts both', async ({ page }) => {
    page.on('dialog', (d) => d.accept());
    await open(page, 'SHIPGIRL_BUILD');
    const pickups = page.locator('#ship-grid .pickup-badge');
    await expect(pickups.first()).toBeAttached();
    const before = await pickups.count();
    await page.locator('#reset-pool-btn').dispatchEvent('click');
    await expect(pickups).toHaveCount(before);

    await page.evaluate(() => {
        document.getElementById('build-ten').click();
        document.getElementById('build-ten').click();
    });
    await expect(page.locator('#stat-total')).toHaveText('20');
    await expect(page.locator('#build-results .ship-card')).toHaveCount(10);
    await page.waitForTimeout(500);
    await expect(page.locator('#build-results .ship-card')).toHaveCount(10);
});

test('research tracker: un-checking 120 takes the 유닛 breaks back', async ({ page }) => {
    await seedFuse(page);
    await open(page, 'RESEARCH_TRACKER');
    const row = page.locator('.rt-ship-row').first();
    await expect(row).toBeAttached();
    const id = await row.getAttribute('data-ship-id');
    await page.evaluate((gid) => {
        localStorage.setItem('shipgirlTrackerProgress', JSON.stringify({ [gid]: 7 }));
        localStorage.setItem('shipgirlInvestment', JSON.stringify({ v: 1, d: { [gid]: { cap: 5, memo: 'm' } } }));
    }, id);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const level = page.locator(`.rt-ship-row[data-ship-id="${id}"] [data-type="level"]`).first();
    await expect(level).toBeChecked();
    await level.dispatchEvent('click');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('shipgirlInvestment')).d))
        .toEqual({ [id]: { memo: 'm' } });
});

test('dorm: Escape in the middle of a drag leaves the furniture solid', async ({ page }) => {
    await open(page, 'DORM_VIEWER');
    await page.locator('.theme-header').first().click();
    const icons = page.locator('.furniture-grid:visible .furniture-icon-wrapper');
    await expect(icons.first()).toBeVisible();
    const count = page.locator('#itemCount');
    const box = await page.locator('#dormCanvas').boundingBox();
    const at = [box.x + box.width / 2, box.y + box.height / 2];

    // The first piece that can stand in the middle and blocks a second copy of itself.
    let icon = null;
    for (let i = 0; i < await icons.count() && !icon; i++) {
        await icons.nth(i).click();
        await page.mouse.click(...at);
        await page.mouse.click(...at);
        await page.keyboard.press('Escape');
        await expect(page.locator('.furniture-icon-wrapper.selected')).toHaveCount(0);
        if (await count.textContent() === '1') icon = icons.nth(i);
        else {
            page.once('dialog', (d) => d.accept());
            await page.locator('#btnClear').dispatchEvent('click');
        }
    }
    expect(icon, 'no blocking furniture in the first theme').not.toBeNull();

    await page.mouse.move(...at);
    await page.mouse.down();
    await page.mouse.move(at[0] + 60, at[1] + 30, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await icon.click();
    await page.mouse.click(...at);
    await expect(count).toHaveText('1');
});

test('child story: a visit story shows its category in the title', async ({ page }) => {
    await open(page, 'LORA_STORY', '?category=visits&story=1');
    await expect(page.locator('#story-title')).toHaveText(/^동료방문 - ./);
});

test('weapon sim: a link opens her skill, and all her skills are there to pick', async ({ page }) => {
    await open(page, 'SIM_WEAPON', '?skill_id=29102');
    await expect(page.locator('#pick-list .isl-row.active')).toContainText('벨파스트');
    await expect(page.locator('#pick-list .isl-row.active')).toBeInViewport();
    await expect(page.locator('#skill-tabs button')).toHaveCount(5);
    await expect(page.locator('#skill-tabs [aria-pressed="true"]')).toHaveAttribute('data-value', '29102');
    await page.locator('#skill-tabs button').first().click();
    await expect(page).toHaveURL(/skill_id=4101/);
});

test('weapon sim: on a phone the list is a sheet that closes on a pick', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, 'SIM_WEAPON');
    await expect(page.locator('#pick-panel')).toBeHidden();
    await page.locator('.sim-panel-open').click();
    await page.locator('#pick-search').fill('멜로딕');
    await expect(page.locator('#pick-list .isl-row')).toHaveCount(1);
    await page.locator('#pick-list .isl-row').click();
    await expect(page.locator('#pick-panel')).toBeHidden();
    await expect(page.locator('#skill-tabs [aria-pressed="true"]')).toContainText('멜로딕');
});

test('weapon sim: a speed picked while paused waits for 재생', async ({ page }) => {
    await open(page, 'SIM_WEAPON');
    await expect(page.locator('#pick-list .isl-row').first()).toBeVisible(); // filled after the controls are wired
    const pause = page.locator('#pause-button');
    await pause.click();
    await page.locator('.speed-btn[data-speed="2"]').click();
    await expect(pause).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.speed-btn[data-speed="2"]')).toHaveClass(/is-active/);
});

test('weapon sim: a failed weapon file says so and the next skill still loads', async ({ page }) => {
    let fail = true;
    await page.route(/weapon_chunks\/chunk_\d+\.json/, (route) => (fail ? route.abort() : route.continue()));
    await open(page, 'SIM_WEAPON', '?skill_id=112130');
    await expect(page.locator('#weapon-cards-container')).toContainText('불러올 수 없습니다');
    fail = false;
    await page.locator('#skill-tabs button').first().click();
    await expect(page.locator('#weapon-cards-container li').first()).toBeVisible();
});

test('aircraft sim: a link opens that grade, and the grade and level are picked directly', async ({ page }) => {
    await open(page, 'SIM_AIRCRAFT', '?equip=17220');
    await expect(page.locator('#pick-list .isl-row.active')).toContainText('F4U 콜세어');
    await expect(page.locator('#plane-grades [aria-pressed="true"]')).toHaveText('R T2');
    const ids = page.locator('.sim-weapon-head small');
    await expect(ids.first()).toBeVisible();
    const atZero = await ids.allTextContents();
    await page.locator('#plane-level').fill('5');
    await expect(page.locator('#plane-level-value')).toHaveText('+5');
    await expect.poll(() => ids.allTextContents()).not.toEqual(atZero);
    await page.locator('#plane-grades button').last().click();
    await expect(page).toHaveURL(/equip=17240/);
    await expect(page.locator('#plane-level-value')).toHaveText('+5');
    await page.locator('#fire-button').click();
    await expect(page.locator('.aircraft-entity').first()).toBeVisible();
});

test('cross-fleet sim: a support fires all it sets off, and a buff has nothing to fire', async ({ page }) => {
    await open(page, 'CROSS_FLEET_BARRAGES', '?skill_id=150020');
    await expect(page.locator('#pick-list .isl-row.active')).toContainText('알자스');
    await expect(page.locator('.sim-weapon').first()).toBeVisible();
    await page.locator('#fire-button').click();
    await expect(page.locator('.space-laser-column').first()).toBeAttached();
    await expect(page.locator('.bullet.aersasi_zhuixingzidan').first()).toBeAttached();

    await page.locator('#ship-faction').click();
    await expect(page.locator('#pick-list .isl-row')).toHaveCount(2);
    await page.locator('#pick-filter [data-value="buff"]').click();
    await page.locator('#pick-list .isl-row').click();
    await expect(page).toHaveURL(/skill_id=150040/);
    await expect(page.locator('#fire-button')).toBeDisabled();
    await expect(page.locator('#barrage-detail')).toBeHidden();
});

test('bgm misc: moving the volume in one tab does not reload the other', async ({ context }) => {
    const [a, b] = [await context.newPage(), await context.newPage()];
    for (const p of [a, b]) {
        await open(p, 'BGM_MISC');
        await expect(p.locator('#bgm-misc-list button').first()).toBeAttached();
    }
    await b.evaluate(() => { window.__same = true; });
    await a.evaluate(() => {
        const v = document.getElementById('bgm-misc-volume');
        v.value = v.max;
        v.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect.poll(() => a.evaluate(() => localStorage.getItem('bgm-misc-player'))).toContain('"volume":1');
    await a.waitForTimeout(500);
    expect(await b.evaluate(() => window.__same)).toBe(true);
});

test('main storyline: a resize keeps the search dimming', async ({ page }) => {
    await open(page, 'MAIN_STORYLINE');
    const items = page.locator('.timeline-item');
    await expect(items.first()).toBeAttached();
    const name = await items.first().getAttribute('data-name');
    await page.evaluate((text) => {
        const input = document.getElementById('search-input') || document.querySelector('input[type="search"], input[type="text"]');
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }, name);
    await expect(page.locator('.timeline-item.dimmed').first()).toBeAttached();
    const dimmed = await page.locator('.timeline-item.dimmed').count();
    await page.setViewportSize({ width: 900, height: 700 });
    await page.waitForTimeout(500);
    await expect(page.locator('.timeline-item.dimmed')).toHaveCount(dimmed);
});

test('island: one restaurant event at a time', async ({ page }) => {
    await seedFuse(page);
    await page.addInitScript(() => {
        localStorage.setItem('island-active-tab', 'restaurant');
        if (!sessionStorage.seeded) {
            sessionStorage.seeded = '1';
            localStorage.setItem('island-restaurant-events', JSON.stringify(['health_day', 'food_review', 'nope']));
        }
    });
    await open(page, 'ISLAND');
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('island-restaurant-events')));
    const pick = page.locator('#restaurant-event');
    await expect(pick).toHaveValue('food_review'); // an old save with several events: the last one it knows
    await pick.selectOption('health_day');
    await expect.poll(saved).toEqual(['health_day']);
    await pick.selectOption('');
    await expect.poll(saved).toEqual([]);
});

test('secretary story: boot skips the story file and a deep link still opens one', async ({ page }) => {
    const requested = [];
    page.on('request', (r) => { if (/secretary_story_/.test(r.url())) requested.push(r.url().split('/').pop()); });
    await open(page, 'SECRETARY_STORY');
    await expect(page.locator('#event-grid .grid-card').first()).toBeVisible();
    expect(requested).toEqual([]);

    await open(page, 'SECRETARY_STORY', '?eventid=0&story=5001');
    await expect(page.locator('#story-viewer-view')).toBeVisible();
    await expect(page.locator('#dialogue-text')).toContainText('귀가', { timeout: 15_000 });
    expect(requested).toEqual(['chapter_0.json']);
});
