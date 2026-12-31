import { test, expect } from '@playwright/test';

const PAGE = 'simulators/fleet-sim/';
const none = [null, null, null, null, null];
const link = (ships, extra = {}) => `${PAGE}?fleet=${encodeURIComponent(Buffer.from(JSON.stringify({
    s: [...ships, ...new Array(6 - ships.length).fill(null)], ...extra,
})).toString('base64'))}`;

/** 애리조나 with a 356mm gun and another gun beside it; 유니콘 waits as her alternative, with a fighter. */
const GUN = 14440;
const OTHER_GUN = 14360;
const arizona = (extra = {}) => ({ g: 10504, l: 120, a: 'love', e: [[GUN, 13], ...none.slice(1)], sp: null, ...extra });
const unicorn = { g: 20603, l: 100, a: 'oath', e: none, sp: null, r: 1 };

const card = (page, slot = 0) => page.locator(`.ship-card[data-slot="${slot}"]`);
const gear = (page, i = 0) => card(page).locator(`.equip-slot[data-equip-index="${i}"]`);
const swapGear = (page, i = 0) => card(page).locator(`[data-action="swap-equip"][data-equip-index="${i}"]`);
const swapShip = (page) => card(page).locator('[data-action="swap-ship"]');
const name = (page) => card(page).locator('.ship-name');
const dps = async (page) => {
    await expect(card(page).locator('.ship-dps strong')).toHaveText(/\d/);
    return (await card(page).locator('.ship-dps strong').textContent()).trim();
};
const tab = (page, kind, alt) => page.locator(`#${kind}-picker-target [data-alt="${alt ? 1 : 0}"]`);

test('the small gear tile trades places with the worn gear and the DPS follows', async ({ page }) => {
    await page.goto(link([arizona({ e: [[GUN, 13, OTHER_GUN, 10], ...none.slice(1)] })]));
    const before = await gear(page).getAttribute('title');
    const firstDps = await dps(page);
    await expect(card(page).locator('.alt-swap')).toHaveCount(1);

    await swapGear(page).click();
    await expect(gear(page)).not.toHaveAttribute('title', before);
    await expect(gear(page).locator('.equip-enhance-badge')).toHaveText('+10');
    await expect(card(page).locator('.ship-dps strong')).not.toHaveText(firstDps);
    // The swap must not have opened the picker of the tile behind it.
    await expect(page.locator('#equipPickerModal')).toBeHidden();
    await expect(swapGear(page)).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(gear(page)).toHaveAttribute('title', before);
    await expect(card(page).locator('.ship-dps strong')).toHaveText(firstDps);
});

test('the gear picker fills, and empties, the alternative without touching the worn gear', async ({ page }) => {
    await page.goto(link([arizona()]));
    const worn = await gear(page).getAttribute('title');
    const firstDps = await dps(page);

    await gear(page).click();
    await expect(tab(page, 'equip', false)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#equip-picker-grid [data-unequip]')).toHaveText(/장착 해제/);
    await tab(page, 'equip', true).click();
    await expect(page.locator('#equip-picker-grid [data-unequip]')).toHaveCount(0);
    await page.locator(`#equip-picker-grid [data-equip-id="${OTHER_GUN}"]`).click();
    await expect(page.locator('#equipPickerModal')).toBeHidden();
    await expect(swapGear(page)).toBeVisible();
    await expect(gear(page)).toHaveAttribute('title', worn);
    await expect(card(page).locator('.ship-dps strong')).toHaveText(firstDps);

    // Reopening starts on the worn gear again.
    await gear(page).click();
    await expect(tab(page, 'equip', false)).toHaveAttribute('aria-pressed', 'true');
    await tab(page, 'equip', true).click();
    await page.locator('#equip-picker-grid [data-unequip]').click();
    await expect(swapGear(page)).toHaveCount(0);
    await expect(gear(page)).toHaveAttribute('title', worn);

    // Closed on the 대체 tab, and nothing is left there: the tabs are still offered.
    await gear(page).click();
    await expect(tab(page, 'equip', true)).toBeVisible();
});

test('an empty slot and the 특수 장비 slot offer no alternative', async ({ page }) => {
    await page.goto(link([arizona()]));
    await gear(page, 1).click();
    await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
    await expect(page.locator('#equip-picker-target')).toBeHidden();
    await page.locator('#equipPickerModal .modal-close').click();

    await card(page).locator('.sp-slot').click();
    await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
    await expect(page.locator('#equip-picker-target')).toBeHidden();
    await page.locator('#equipPickerModal .modal-close').click();

    await card(page, 1).locator('.ship-card-add').click();
    await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
    await expect(page.locator('#ship-picker-target')).toBeHidden();
});

test('the small portrait trades the whole card', async ({ page }) => {
    await page.goto(link([arizona({ x: unicorn })]));
    await expect(name(page)).toHaveText('애리조나');
    await expect(gear(page)).toHaveClass(/equipped/);

    await swapShip(page).click();
    await expect(name(page)).toHaveText('유니콘');
    await expect(card(page).locator('.ship-config-btn')).toContainText('Lv100');
    await expect(gear(page)).not.toHaveClass(/equipped/);
    await expect(page.locator('#shipPickerModal')).toBeHidden();

    await swapShip(page).click();
    await expect(name(page)).toHaveText('애리조나');
    await expect(gear(page)).toHaveClass(/equipped/);
});

test('an alternative ship arrives with the gear that fits her, and outlives a change of the main ship', async ({ page }) => {
    // Slot 4 holds 1식 철갑탄. The second battleship can wear both; a carrier could not wear the gun.
    await page.goto(link([arizona({ e: [[GUN, 13], null, null, [600, 13], null] })]));
    const pick = async (alt, ship) => {
        await card(page).locator('.ship-portrait').click();
        await tab(page, 'ship', alt).click();
        const items = page.locator('#ship-picker-grid .picker-item');
        const all = await items.count();
        await page.locator('#ship-picker-search').fill(ship);
        await expect(items).not.toHaveCount(all);
        await items.filter({ hasText: ship }).first().click();
        await expect(page.locator('#shipPickerModal')).toBeHidden();
    };
    await pick(true, '엔터프라이즈');
    await swapShip(page).click();
    await expect(name(page)).toHaveText(/^엔터프라이즈/);
    await expect(gear(page, 0)).not.toHaveClass(/equipped/);
    await swapShip(page).click();

    await pick(true, '펜실베이니아');
    await expect(name(page)).toHaveText('애리조나');
    await pick(false, '유니콘');
    await expect(name(page)).toHaveText('유니콘');
    await expect(gear(page)).not.toHaveClass(/equipped/);

    await swapShip(page).click();
    await expect(name(page)).toHaveText('펜실베이니아');
    await expect(gear(page, 0)).toHaveClass(/equipped/);
    await expect(gear(page, 3)).toHaveClass(/equipped/);
    await swapShip(page).click();

    await card(page).locator('.ship-portrait').click();
    await tab(page, 'ship', true).click();
    await page.locator('#ship-picker-grid [data-unequip]').click();
    await expect(swapShip(page)).toHaveCount(0);
    await expect(name(page)).toHaveText('유니콘');
});

test('sharing writes a short code that brings both alternatives back', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(link([arizona({ e: [[GUN, 13, OTHER_GUN, 10], ...none.slice(1)], x: unicorn })]));
    await expect(name(page)).toHaveText('애리조나');
    await page.locator('#share-btn').click();
    await expect.poll(() => new URL(page.url()).searchParams.get('fleet')?.[0]).toBe('1');
    expect(new URL(page.url()).searchParams.get('fleet').length).toBeLessThan(60);

    await page.reload();
    await expect(name(page)).toHaveText('애리조나');
    await expect(swapGear(page)).toHaveCount(1);
    await swapShip(page).click();
    await expect(name(page)).toHaveText('유니콘');
});

test('a damaged link says so instead of opening an empty page', async ({ page }) => {
    await page.goto(`${PAGE}?fleet=1ZQJHxkhtAgDJNEWjQtEHGin`);
    await expect(page.locator('.global-toast', { hasText: '편성 코드' })).toBeVisible();
});

test('a save keeps the alternatives, and the bulk level reaches them', async ({ page }) => {
    await page.goto(link([arizona({ e: [[GUN, 13, OTHER_GUN, 10], ...none.slice(1)], x: unicorn })]));
    await page.locator('[data-action="open-bulk"]').click();
    await page.locator('#bulk-level').fill('110');
    await page.locator('[data-action="apply-bulk"]').click();
    await page.locator('#save-load-btn').click();
    await page.locator('#save-name-input').fill('대체');
    await page.locator('#save-btn').click();
    await expect(page.locator('#save-slot-list .save-slot-item')).toHaveCount(1);

    await page.goto(PAGE);
    await page.locator('#save-load-btn').click();
    await page.locator('#save-slot-list .save-slot-info').click();
    await expect(name(page)).toHaveText('애리조나');
    await expect(swapGear(page)).toHaveCount(1);
    await swapShip(page).click();
    await expect(name(page)).toHaveText('유니콘');
    await expect(card(page).locator('.ship-config-btn')).toContainText('Lv110');
});

test('the 추천 편성 list shows both alternatives', async ({ page }) => {
    const code = link([arizona({ e: [[GUN, 13, OTHER_GUN, 10], ...none.slice(1)], x: unicorn })]).split('fleet=')[1];
    await page.route('**/data/fleet_sim_presets.json', (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ version: 1, presets: [{ id: 'alt', name: '대체', code: `x?fleet=${code}` }] }),
    }));
    await page.goto(PAGE);
    await page.locator('#preset-btn').click();
    await expect(page.locator('#preset-list .preset-alt')).toHaveCount(2);
    await expect(page.locator('#preset-list .preset-alt').first()).toHaveAttribute('title', '대체: 유니콘');
    await expect(page.locator('#preset-list .save-slot-meta')).toHaveText('1척');
});

test('the small tiles stay tappable and inside the card in both views on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(link([arizona({ e: [[GUN, 13, OTHER_GUN, 10], ...none.slice(1)], x: unicorn })]));
    for (const view of ['compact', 'full']) {
        await page.locator(`[data-action="set-view"][data-view="${view}"]`).click();
        const found = await page.evaluate(() => {
            const box = document.querySelector('.ship-card[data-slot="0"]').getBoundingClientRect();
            return [...document.querySelectorAll('.ship-card[data-slot="0"] .alt-swap')].map((el) => {
                const r = el.getBoundingClientRect();
                const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                const tile = el.parentElement.getBoundingClientRect();
                const centre = document.elementFromPoint(tile.x + tile.width / 2, tile.y + tile.width / 2);
                return {
                    size: Math.min(r.width, r.height), hit: el.contains(top), centreIsTile: !el.contains(centre),
                    inside: r.left >= box.left && r.bottom <= box.bottom,
                };
            });
        });
        expect(found).toHaveLength(2);
        for (const f of found) {
            expect(f.size).toBeGreaterThanOrEqual(24);
            expect(f).toMatchObject({ hit: true, centreIsTile: true, inside: true });
        }
    }
});

test('a swap that puts one ship on two cards gives each card its own DPS', async ({ page }) => {
    const lion = (e) => ({ g: 20516, l: 125, a: 'love', e, sp: null });
    await page.goto(link([arizona({ x: lion([[GUN, 13], ...none.slice(1)]) }), lion(none)]));
    const bare = card(page, 1).locator('.ship-dps strong');
    await expect(bare).toHaveText(/\d/);
    await swapShip(page).click();
    await expect(name(page)).toHaveText('라이온');
    await expect(card(page).locator('.ship-dps strong')).toHaveText(/\d/);
    await expect.poll(async () => await bare.textContent() !== await card(page).locator('.ship-dps strong').textContent()).toBe(true);
});

test('a dragged card takes its alternatives along, and 잠수함대 / 지원함대 cards swap too', async ({ page }) => {
    const sub = (g, x) => [{ g, l: 125, a: 'love', e: none, sp: null, x }];
    await page.goto(link([arizona({ e: [[GUN, 13, OTHER_GUN, 10], ...none.slice(1)], x: unicorn })], {
        sb: [sub(10801, { g: 10802, l: 90, a: 'oath', e: none, sp: null })],
        su: sub(20603, { g: 10706, l: 80, a: 'love', e: none, sp: null }),
    }));
    await card(page).locator('.ship-name').dragTo(card(page, 2));
    await expect(card(page, 2).locator('.ship-name')).toHaveText('애리조나');
    await expect(card(page, 2).locator('.alt-swap')).toHaveCount(2);

    for (const [scope, slot, level] of [['sub', 6, 'Lv90'], ['support', 9, 'Lv80']]) {
        await page.locator(`[data-action="switch-scope"][data-scope="${scope}"]`).click();
        const before = await card(page, slot).locator('.ship-name').textContent();
        await card(page, slot).locator('.alt-swap').click();
        await expect(card(page, slot).locator('.ship-config-btn')).toContainText(level);
        await expect(card(page, slot).locator('.ship-name')).not.toHaveText(before);
    }
});
