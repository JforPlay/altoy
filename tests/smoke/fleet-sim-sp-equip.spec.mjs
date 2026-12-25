import { test, expect } from '@playwright/test';

const PAGE = 'simulators/fleet-sim/';

/** Backline (전함), so slots 0-2; 11 levels. */
const BACKLINE_SP = { name: '애리조나', weapon: '다시는 울지 않아', maxLevel: 10 };

/** 특장형 부린 MKIII: frontline (구축) → slots 3-5, and the ONE ship whose
 *  전용 장비 (슈퍼 레인보우 망치 1호) has a single level. */
const FRONTLINE_ONE_LEVEL = { name: '특장형 부린 MKIII', slot: 3 };

async function addNamedShip(page, slot, name) {
    await page.locator(`.ship-card[data-slot="${slot}"] .ship-card-add`).click();
    await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
    await page.locator('#ship-picker-search').fill(name);
    await page.locator('#ship-picker-grid .picker-item', { hasText: name }).first().click();
    await expect(page.locator(`.ship-card[data-slot="${slot}"] .equip-slot`).first()).toBeVisible();
}

test('a 전용 특수 장비 is equipped by default, at max level', async ({ page }) => {
    await page.goto(PAGE);
    await addNamedShip(page, 0, BACKLINE_SP.name);

    const sp = page.locator('.ship-card[data-slot="0"] .equip-slot.sp-slot');
    await expect(sp).toHaveClass(/equipped/);
    await expect(sp.locator('.equip-slot-caption')).toHaveText(BACKLINE_SP.weapon);
    await expect(sp.locator('.equip-enhance-badge')).toHaveText(`+${BACKLINE_SP.maxLevel}`);
});

test('the 전용 slot is selectable and its level is editable', async ({ page }) => {
    await page.goto(PAGE);
    await addNamedShip(page, 0, BACKLINE_SP.name);

    const sp = page.locator('.ship-card[data-slot="0"] .equip-slot.sp-slot');
    await expect(sp).toHaveAttribute('data-action', 'change-sp-weapon');
    await expect(sp.locator('.equip-enhance-badge')).toHaveAttribute('data-action', 'change-sp-level');

    await sp.locator('.equip-enhance-badge').click();
    await expect(page.locator('.enhance-popover input[type="range"]')).toBeVisible();
});

test("the SP picker lists the ship's own 전용, and a rarity chip cannot hide it", async ({ page }) => {
    await page.goto(PAGE);
    await addNamedShip(page, 0, BACKLINE_SP.name);

    await page.locator('.ship-card[data-slot="0"] .equip-slot.sp-slot').click();
    const own = page.locator('#equip-picker-grid .picker-item', { hasText: BACKLINE_SP.weapon });
    await expect(own).toHaveCount(1);
    await expect(own).toContainText('전용');

    // The chips filter on rarity_name: an entry without that field vanishes the moment any chip is active.
    await page.locator('#equip-rarity-filters .chip[data-rarity="ssr"]').click();
    await expect(own).toHaveCount(1);
});

test('the SP level popover derives its max from the weapon, not a hardcoded 10', async ({ page }) => {
    await page.goto(PAGE);
    await addNamedShip(page, FRONTLINE_ONE_LEVEL.slot, FRONTLINE_ONE_LEVEL.name);

    const badge = page.locator(
        `.ship-card[data-slot="${FRONTLINE_ONE_LEVEL.slot}"] .equip-slot.sp-slot .equip-enhance-badge`
    );
    await expect(badge).toHaveText('+0');
    await badge.click();
    // One level ⇒ +0 is the only legal value; the damage calc silently clamps anything else back to index 0.
    await expect(page.locator('.enhance-popover input[type="range"]')).toHaveAttribute('max', '0');
});

test('the SP level popover still offers the full range on an 11-level weapon', async ({ page }) => {
    await page.goto(PAGE);
    await addNamedShip(page, 0, BACKLINE_SP.name);

    await page.locator('.ship-card[data-slot="0"] .equip-slot.sp-slot .equip-enhance-badge').click();
    await expect(page.locator('.enhance-popover input[type="range"]'))
        .toHaveAttribute('max', String(BACKLINE_SP.maxLevel));
});

test('별명 find an equip whose own name shares nothing with the query', async ({ page }) => {
    await page.goto(PAGE);
    await addNamedShip(page, 0, BACKLINE_SP.name);

    // The 별명 is "정예 대미지 컨트롤 만쥬, 다메콘": the query is the SECOND half, so the comma split is the path exercised,
    // and it shares not one character with the equip's own name, so a name-only index cannot fuzzy-match it.
    await page.locator('.ship-card[data-slot="0"] .equip-slot[data-equip-index="3"]').click();
    const items = page.locator('#equip-picker-grid .picker-item');
    await expect(items.first()).toBeVisible();
    const unfiltered = await items.count();

    await page.locator('#equip-picker-search').fill('다메콘');
    await expect(items).not.toHaveCount(unfiltered);
    await expect(items.filter({ hasText: '엘리트 응급 수리(유니온)' })).toHaveCount(1);
});

test('a 별명 typed before the nickname file arrives still finds its equip', async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route('**/data/equip/equip_hearing.json', async (route) => {
        await held;
        await route.continue();
    });
    await page.goto(PAGE);
    await addNamedShip(page, 0, BACKLINE_SP.name);
    await page.locator('.ship-card[data-slot="0"] .equip-slot[data-equip-index="3"]').click();
    const target = page.locator('#equip-picker-grid .picker-item').filter({ hasText: '엘리트 응급 수리(유니온)' });
    await expect(target).toHaveCount(1);
    await page.locator('#equip-picker-search').fill('다메콘');
    await expect(target).toHaveCount(0);

    release();
    await expect(target).toHaveCount(1);
});

test('the equip picker restores its title after an SP picker open', async ({ page }) => {
    await page.goto(PAGE);
    await addNamedShip(page, 0, BACKLINE_SP.name);
    const title = page.locator('#equipPickerModal-title');

    await page.locator('.ship-card[data-slot="0"] .equip-slot.sp-slot').click();
    await expect(title).toHaveText('특수 장비 선택');
    await page.keyboard.press('Escape');

    // Both pickers reuse #equipPickerModal, so each must set its own title.
    await page.locator('.ship-card[data-slot="0"] .equip-slot[data-equip-index="3"]').click();
    await expect(title).toHaveText('장비 선택');
});

test('a short result set keeps its card height in the full-screen mobile picker', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(PAGE);
    await addNamedShip(page, 0, BACKLINE_SP.name);

    // The SP picker filtered to one weapon is a single row in a full-height grid.
    await page.locator('.ship-card[data-slot="0"] .equip-slot.sp-slot').click();
    await page.locator('#equip-picker-search').fill(BACKLINE_SP.weapon);
    const own = page.locator('#equip-picker-grid .picker-item', { hasText: BACKLINE_SP.weapon });
    await expect(own).toBeVisible();
    await expect.poll(async () => (await own.boundingBox()).height).toBeLessThan(150);
});
