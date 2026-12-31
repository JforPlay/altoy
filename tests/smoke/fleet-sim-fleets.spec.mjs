import { test, expect } from '@playwright/test';
import { unpackConfig } from '../../public/js/simulators/fleet-sim.share-code.js';

const PAGE = 'simulators/fleet-sim/';

/** 애리조나 is a 전함 (slots 0-2) and carries the 전용 장비 다시는 울지 않아. */
const SP_SHIP = '애리조나';

const tabs = (page) => page.locator('#fleet-tabs [data-action="switch-fleet"]');
const slot0 = (page) => page.locator('.ship-card[data-slot="0"]');

/**
 * A cold boot structured-clones ~10 MB into IndexedDB before the tab strip renders, which outlasts expect's 5
 * s default on a loaded CI runner.
 */
async function open(page, url = PAGE) {
    await page.goto(url);
    await expect(tabs(page).first()).toBeVisible({ timeout: 15_000 });
}

async function addNamedShip(page, name) {
    await slot0(page).locator('.ship-card-add').click();
    await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
    await page.locator('#ship-picker-search').fill(name);
    await page.locator('#ship-picker-grid .picker-item', { hasText: name }).first().click();
    await expect(slot0(page).locator('.equip-slot').first()).toBeVisible();
}

async function shipName(page) {
    return (await slot0(page).locator('.ship-name').textContent()).trim();
}

async function sharedPayload(page) {
    await page.locator('#share-btn').click();
    await expect(page).toHaveURL(/[?&]fleet=/);
    const encoded = new URL(page.url()).searchParams.get('fleet');
    return unpackConfig(encoded);
}

async function saveAs(page, name) {
    await page.locator('#save-load-btn').click();
    await page.locator('#save-name-input').fill(name);
    await page.locator('#save-btn').click();
    await expect(page.locator('#save-slot-list .save-slot-item')).toHaveCount(1);
}

async function loadFirstSave(page) {
    await page.locator('#save-load-btn').click();
    await page.locator('#save-slot-list .save-slot-info').first().click();
    await expect(page.locator('#saveLoadModal')).toBeHidden();
}

test('fleets hold their own ships, and switching preserves both', async ({ page }) => {
    await open(page);
    await expect(tabs(page)).toHaveCount(1);

    await addNamedShip(page, SP_SHIP);
    const first = await shipName(page);

    await page.locator('#fleet-tabs [data-action="add-fleet"]').click();
    await expect(tabs(page)).toHaveCount(2);
    await expect(slot0(page)).toHaveClass(/ship-card--empty/);

    await addNamedShip(page, '유니콘');
    expect(await shipName(page)).not.toBe(first);

    await tabs(page).nth(0).click();
    expect(await shipName(page)).toBe(first);
    await expect(tabs(page).nth(0)).toHaveClass(/is-active/);
});

test('← and → walk through the fleets and keep the focus on the strip', async ({ page }) => {
    await open(page);
    for (let i = 0; i < 2; i++) await page.locator('#fleet-tabs [data-action="add-fleet"]').click();
    await tabs(page).nth(0).focus();
    await page.keyboard.press('Enter');
    await expect(tabs(page).nth(0)).toBeFocused();
    for (const [key, to] of [['ArrowRight', 1], ['ArrowRight', 2], ['ArrowRight', 0], ['ArrowLeft', 2]]) {
        await page.keyboard.press(key);
        await expect(tabs(page).nth(to)).toHaveAttribute('aria-pressed', 'true');
        await expect(tabs(page).nth(to)).toBeFocused();
    }
});

test('the strip refuses to drop the last fleet or add a fifth', async ({ page }) => {
    await open(page);
    const add = page.locator('#fleet-tabs [data-action="add-fleet"]');
    const remove = page.locator('#fleet-tabs [data-action="remove-fleet"]');

    await expect(remove).toBeDisabled();
    await expect(add).toBeEnabled();

    for (let i = 0; i < 3; i++) await add.click();
    await expect(tabs(page)).toHaveCount(4);
    await expect(add).toBeDisabled();
    await expect(remove).toBeEnabled();

    // An empty fleet needs no confirmation, so this exercises the plain path.
    await remove.click();
    await expect(tabs(page)).toHaveCount(3);
    await expect(add).toBeEnabled();
});

test('a single-fleet share link restores one fleet', async ({ page }) => {
    await open(page);
    await addNamedShip(page, SP_SHIP);

    const payload = await sharedPayload(page);
    expect(payload.s.filter(Boolean)).toHaveLength(1);
    expect(payload.f).toBeUndefined();

    await open(page, page.url());
    await expect(tabs(page)).toHaveCount(1);
    expect(await shipName(page)).toBe(SP_SHIP);
});

test('a multi-fleet share link restores every fleet', async ({ page }) => {
    await open(page);
    await addNamedShip(page, SP_SHIP);
    await page.locator('#fleet-tabs [data-action="add-fleet"]').click();
    await addNamedShip(page, '유니콘');

    const payload = await sharedPayload(page);
    expect(payload.f).toHaveLength(2);
    expect(payload.af).toBe(1);

    await open(page, page.url());
    await expect(tabs(page)).toHaveCount(2);
    await expect(tabs(page).nth(1)).toHaveClass(/is-active/);
    expect(await shipName(page)).toBe('유니콘');
    await tabs(page).nth(0).click();
    expect(await shipName(page)).toBe(SP_SHIP);
});

test('a save carries all its fleets, and the library row says how many', async ({ page }) => {
    await open(page);
    await addNamedShip(page, SP_SHIP);
    await page.locator('#fleet-tabs [data-action="add-fleet"]').click();
    await addNamedShip(page, '유니콘');

    await saveAs(page, '2함대 저장');
    await expect(page.locator('#save-slot-list .save-slot-meta')).toContainText('2함대');

    // Reload so the load path hydrates from storage, not from live state.
    await open(page);
    await expect(tabs(page)).toHaveCount(1);
    await loadFirstSave(page);

    await expect(tabs(page)).toHaveCount(2);
    expect(await shipName(page)).toBe(SP_SHIP);
    await tabs(page).nth(1).click();
    expect(await shipName(page)).toBe('유니콘');
});

test('an un-equipped 전용 특수 장비 stays un-equipped through a save/load', async ({ page }) => {
    await open(page);
    await addNamedShip(page, SP_SHIP);

    const sp = slot0(page).locator('.equip-slot.sp-slot');
    await expect(sp).toHaveClass(/equipped/);
    await sp.click();
    await page.locator('#equip-picker-grid .picker-item-unequip').click();
    await expect(sp).not.toHaveClass(/equipped/);

    await saveAs(page, '전용 해제');
    await open(page);
    await loadFirstSave(page);

    // Removal must be saved explicitly: with the field omitted, the hydration step that rescues old saves
    // puts the 전용 straight back on.
    await expect(slot0(page).locator('.equip-slot.sp-slot')).not.toHaveClass(/equipped/);
});

test('a ship that stands in both fleets never shows the other fleet\'s DPS', async ({ page }) => {
    await open(page);
    await addNamedShip(page, SP_SHIP);
    await page.locator('#fleet-tabs [data-action="add-fleet"]').click();
    await addNamedShip(page, SP_SHIP);
    await expect(slot0(page).locator('.ship-dps strong')).toHaveText(/\d/);
    // The switch draws the cards at once and the new run lands later: read the card in the same step as the click.
    const shown = await tabs(page).nth(0).evaluate((tab) => {
        tab.click();
        return document.querySelector('.ship-card[data-slot="0"] .ship-dps strong').textContent;
    });
    expect(shown).toBe('–');
    await expect(slot0(page).locator('.ship-dps strong')).toHaveText(/\d/);
});
