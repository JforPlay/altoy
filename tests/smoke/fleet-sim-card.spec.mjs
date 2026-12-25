import { test, expect } from '@playwright/test';

const PAGE = 'simulators/fleet-sim/';

/** Put a ship in slot 0 and wait for the populated card to render.
 *  nth defaults to 3 because the first picker entries are the highest-rarity
 *  ships, and index 3 lands on one that reliably carries all five equip slots. */
async function addShip(page, slot = 0, nth = 3) {
    await page.locator(`.ship-card[data-slot="${slot}"] .ship-card-add`).click();
    await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
    await page.locator('#ship-picker-grid .picker-item').nth(nth).click();
    await expect(page.locator(`.ship-card[data-slot="${slot}"] .equip-slot`).first()).toBeVisible();
}

const card0 = (page) => page.locator('.ship-card[data-slot="0"]');
const setView = (page, view) => page.locator(`[data-action="set-view"][data-view="${view}"]`).click();

async function addRetrofitShip(page, slot = 0) {
    await page.locator(`.ship-card[data-slot="${slot}"] .ship-card-add`).click();
    await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
    await page.locator('#ship-picker-search').fill('유니콘');
    await expect(page.locator('#ship-picker-grid .picker-item')).toHaveCount(1);
    await page.locator('#ship-picker-grid .picker-item').first().click();
    await expect(page.locator(`.ship-card[data-slot="${slot}"] .ship-config-btn`)).toContainText('개장');
}

test('vitals strip renders with content on a ship carrying no equipment', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const vitals = page.locator('.ship-card[data-slot="0"] .ship-vitals');
    await expect(vitals).toHaveCount(1);
    // The regression being guarded is an EMPTY strip, so assert on content.
    await expect(vitals.locator('.vital-stat')).not.toHaveCount(0);
});

test('empty equip slots carry their type label, filled ones do not', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const slot0 = page.locator('.ship-card[data-slot="0"] .equip-slot[data-equip-index="0"]');
    await expect(slot0.locator('.equip-slot-caption--label')).toHaveCount(1);

    await slot0.click();
    await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
    await page.locator('#equip-picker-grid .picker-item').nth(2).click();

    await expect(slot0).toHaveClass(/equipped/);
    await expect(slot0.locator('.equip-slot-caption--label')).toHaveCount(0);
    await expect(slot0).toHaveAttribute('title', /.+:.+/);
});

test('rarity reads as a badge, and the card has no rarity border', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const card = page.locator('.ship-card[data-slot="0"]');
    await expect(card.locator('.ship-rarity-badge')).toHaveCount(1);
    await expect(card).not.toHaveAttribute('data-rarity', /.+/);
    const topBorder = await card.evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(parseFloat(topBorder)).toBeLessThanOrEqual(1);
});

test('empty fleet slots are compact', async ({ page }) => {
    await page.goto(PAGE);
    const box = await page.locator('.ship-card[data-slot="5"]').boundingBox();
    expect(box.height).toBeLessThan(140);
});

test('rarity badge stays rectangular, not a pill', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const badge = page.locator('.ship-card[data-slot="0"] .ship-rarity-badge');
    await expect(badge).toHaveCount(1);
    // rarity.css defaults .rarity-badge to a 0.75rem pill; the house rule is
    // rectangular chips (--radius-sm). Guards against a silent revert.
    const radius = await badge.evaluate((el) => getComputedStyle(el).borderRadius);
    expect(parseFloat(radius)).toBeLessThanOrEqual(6);
});

test('the config chip opens a panel whose edits reach the card and keep the panel open', async ({ page }) => {
    await page.goto(PAGE);
    await addRetrofitShip(page);
    const chip = card0(page).locator('.ship-config-btn');
    const pop = page.locator('#card-pop');
    await expect(chip).toHaveText('Lv125 · 사랑 · 개장');
    await expect(pop).toBeHidden();

    await chip.click();
    await expect(pop).toBeVisible();
    await pop.locator('[data-action="step-level"][data-dir="-1"]').click();
    await pop.locator('[data-action="step-level"][data-dir="-1"]').click();
    await expect(pop.locator('.stepper-value')).toHaveText('123');
    await pop.locator('.config-select').selectOption('oath');
    await pop.locator('.retrofit-toggle').click();
    await expect(chip).toHaveText('Lv123 · 서약');
    await expect(pop).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(pop).toBeHidden();
    await chip.click();
    await expect(pop).toBeVisible();
    await chip.click();
    await expect(pop).toBeHidden();
});

test('the ⋯ menu carries 장비 코드, 변경 and 제거', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const menu = card0(page).locator('.ship-menu-btn');
    const item = (action) => page.locator(`#card-pop [data-action="${action}"]`);

    await menu.click();
    await item('equip-code').click();
    await expect(page.locator('#equipCodeModal')).toBeVisible();
    await page.locator('#equipCodeModal .modal-close').click();

    await menu.click();
    await item('change-ship').click();
    await expect(page.locator('#shipPickerModal')).toBeVisible();
    await page.locator('#shipPickerModal .modal-close').click();

    await menu.click();
    await item('remove-ship').click();
    await expect(card0(page)).toHaveClass(/ship-card--empty/);
    await expect(page.locator('#card-pop')).toBeHidden();
});

test('identity exposes the grade for the compact view', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const card = page.locator('.ship-card[data-slot="0"]');
    // Compact view hides the rarity badge, so the grade also has to reach
    // the identity element for the portrait border to carry it there.
    await expect(card.locator('.ship-card-identity')).toHaveAttribute('data-rarity', /^(N|R|SR|SSR|UR)$/);
});

test('every select-wrap select suppresses its native chrome', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    await card0(page).locator('.ship-config-btn').click();
    const selects = page.locator('#card-pop .select-wrap select');
    await expect(selects.first()).toBeVisible();
    const appearances = await selects.evaluateAll((els) => els.map((el) => getComputedStyle(el).appearance));
    for (const appearance of appearances) {
        expect(appearance).toBe('none');
    }

    // The .select-wrap markup is injected rather than reached through the boss picker: every real stylesheet
    // is loaded, so the actual cascade applies, without coupling this guard to boss data and picker timing.
    const tier = await page.evaluate(() => {
        const wrap = document.createElement('span');
        wrap.className = 'select-wrap';
        wrap.innerHTML = '<select class="dmg-tier-select"></select>';
        document.body.appendChild(wrap);
        const style = getComputedStyle(wrap.querySelector('select'));
        const result = {
            appearance: style.getPropertyValue('appearance'),
            webkitAppearance: style.getPropertyValue('-webkit-appearance'),
        };
        wrap.remove();
        return result;
    });
    expect(tier.appearance).toBe('none');
    expect(tier.webkitAppearance).toBe('none');
});

test('a filled equip slot captions the equip name and badges inside the icon box', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const slot0 = page.locator('.ship-card[data-slot="0"] .equip-slot[data-equip-index="0"]');
    await slot0.click();
    await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
    const pickedName = await page.locator('#equip-picker-grid .picker-item').nth(2)
        .locator('.picker-item-name').innerText();
    await page.locator('#equip-picker-grid .picker-item').nth(2).click();

    await expect(slot0).toHaveClass(/equipped/);
    // Exact match against the picker's own text: a non-empty check still passes if the caption regresses to
    // the slot-type label.
    await expect(slot0.locator('.equip-slot-caption')).toHaveText(pickedName.trim());
    // Substring, NOT a RegExp built from data: equip names carry regex metacharacters ("(개조)", "+").
    const title = await slot0.getAttribute('title');
    expect(title).toContain(pickedName.trim());
    await expect(slot0.locator('.equip-slot-icon-box .equip-enhance-badge')).toHaveCount(1);
    await expect(slot0.locator('.equip-slot-caption .equip-eff-badge')).toHaveCount(0);
});

test('a 특수 장비 slot captions its weapon', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const sp = page.locator('.ship-card[data-slot="0"] .equip-slot.sp-slot');
    await expect(sp.locator('.equip-slot-caption--label')).toHaveCount(1);

    await sp.click();
    await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
    const picked = (await page.locator('#equip-picker-grid .picker-item').first().innerText()).trim();
    await page.locator('#equip-picker-grid .picker-item').first().click();

    await expect(sp).toHaveClass(/equipped/);
    await expect(sp.locator('.equip-slot-caption')).toHaveText(picked);
});

test('the efficiency badge is suppressed at 100%', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    // The slot must be FILLED: the eff-badge branch never runs on an empty one. Slot 2 (AA guns) sits at
    // exactly 100% base proficiency on the default test ship; slot 0 carries a +30% innate bonus.
    const slot2 = page.locator('.ship-card[data-slot="0"] .equip-slot[data-equip-index="2"]');
    await slot2.click();
    await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
    await page.locator('#equip-picker-grid .picker-item').first().click();
    await expect(slot2).toHaveClass(/equipped/);
    await expect(slot2.locator('.equip-eff-badge')).toHaveCount(0);
});

test('equip slots grow with the card instead of holding a fixed 64px', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    const tile = page.locator('.ship-card[data-slot="0"] .equip-slot-icon-box').first();
    const docked = await tile.boundingBox();
    // Closing the drawer widens the cards, and the tiles with them (~65 → 80px cap).
    await page.locator('#result-close').click();
    await expect.poll(async () => (await tile.boundingBox()).width).toBeGreaterThan(docked.width + 8);
    const box = await tile.boundingBox();
    expect(Math.abs(box.width - box.height)).toBeLessThan(2);

    // A long, nowrap equip NAME is the real stress: without min-width: 0 its min-content floor drags just its
    // own column wider. Take the longest name the picker offers, not a hard-coded id, which could go stale.
    const slot0 = page.locator('.ship-card[data-slot="0"] .equip-slot[data-equip-index="0"]');
    await slot0.click();
    await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
    const names = await page.locator('#equip-picker-grid .picker-item-name').allInnerTexts();
    let longestIndex = 0;
    for (let i = 1; i < names.length; i++) {
        if (names[i].length > names[longestIndex].length) longestIndex = i;
    }
    // Sanity: the picked name must actually be long enough to stress the
    // layout, or this assertion would pass vacuously on a short-name catalog.
    expect(names[longestIndex].length).toBeGreaterThanOrEqual(12);
    await page.locator('#equip-picker-grid .picker-item').nth(longestIndex).click();
    await expect(slot0).toHaveClass(/equipped/);

    const boxes = page.locator('.ship-card[data-slot="0"] .equip-slot-icon-box');
    await expect(boxes).toHaveCount(6);
    const widths = await boxes.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(2);
});

test('간편 보기 puts the portrait and six gear tiles on one band', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    await setView(page, 'compact');
    await expect(page.locator('.fleet-grid:not([data-view="compact"])')).toHaveCount(0);

    const g = await card0(page).evaluate((el) => {
        const r = (n) => { const b = n.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
        return { portrait: r(el.querySelector('.ship-portrait')), tiles: [...el.querySelectorAll('.equip-slot-icon-box')].map(r) };
    });
    expect(g.tiles).toHaveLength(6);
    const mid = (b) => b.y + b.h / 2;
    for (const [i, t] of g.tiles.entries()) {
        expect(t.x).toBeGreaterThan(i ? g.tiles[i - 1].x : g.portrait.x + g.portrait.w - 2);
        expect(Math.abs(mid(t) - mid(g.tiles[0]))).toBeLessThan(2);
        expect(Math.abs(mid(t) - mid(g.portrait))).toBeLessThan(g.portrait.h / 2);
    }
});

test('간편 보기 hides the details but keeps name, 레벨 · 호감도 and DPS', async ({ page }) => {
    await page.goto(PAGE);
    await addShip(page);
    await setView(page, 'compact');
    const card = card0(page);
    for (const sel of ['.ship-menu-btn', '.ship-vitals', '.stats-toggle', '.ship-reloads']) {
        await expect(card.locator(sel)).toBeHidden();
    }
    await expect(card.locator('.equip-slot-caption').first()).toBeHidden();
    await expect(card.locator('.ship-name')).toBeVisible();
    await expect(card.locator('.ship-config-btn')).toContainText('Lv125 · 사랑');

    const [bar, dps] = await Promise.all(['.ship-dps-bar', '.ship-dps'].map((s) => card.locator(s).boundingBox()));
    expect(dps.x).toBeGreaterThanOrEqual(bar.x + bar.width);
    expect(Math.abs((dps.y + dps.height / 2) - (bar.y + bar.height / 2))).toBeLessThan(4);
});

test('the chosen view survives a reload', async ({ page }) => {
    await page.goto(PAGE);
    const grid = page.locator('.fleet-grid').first();
    await expect(page.locator('[data-action="set-view"][data-view="full"]')).toHaveClass(/is-active/);
    await setView(page, 'compact');
    await page.reload();
    await expect(page.locator('[data-action="set-view"][data-view="compact"]')).toHaveClass(/is-active/);
    await expect(grid).toHaveAttribute('data-view', 'compact');
    await setView(page, 'full');
    await expect(grid).toHaveAttribute('data-view', 'full');
});

test.describe('phone (390px)', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('starts in 간편, and 자세히 keeps the name and 함종 · 진영 readable', async ({ page }) => {
        await page.goto(PAGE);
        await expect(page.locator('.fleet-grid').first()).toHaveAttribute('data-view', 'compact');
        await addRetrofitShip(page);
        await setView(page, 'full');
        const g = await card0(page).evaluate((el) => {
            const cut = (n) => n.scrollWidth > n.clientWidth;
            return { name: cut(el.querySelector('.ship-name')), nation: cut(el.querySelector('.ship-type-nation')),
                overflow: document.documentElement.scrollWidth - window.innerWidth };
        });
        expect(g).toEqual({ name: false, nation: false, overflow: 0 });
    });
});
