/**
 * 펜실베이니아 (20초마다 60%) is the fixture because she carries NO 전용 특수 장비: the SP skill remap would re-pin this
 * test on whichever rung the data currently upgrades into.
 */
import { test, expect } from '@playwright/test';

const PAGE = 'simulators/fleet-sim/';

test('a timer barrage renders as a 탄막 row carrying its cadence, not a reload time', async ({ page }) => {
  await page.goto(PAGE);
  await page.locator('.ship-card[data-slot="0"] .ship-card-add').click();
  await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
  const unfiltered = await page.locator('#ship-picker-grid .picker-item').count();
  await page.locator('#ship-picker-search').fill('펜실베이니아');
  await expect(page.locator('#ship-picker-grid .picker-item')).not.toHaveCount(unfiltered);
  await page.locator('#ship-picker-grid .picker-item').first().click();

  await page.locator('.ship-card[data-slot="0"] .stats-toggle').click();

  const barrage = page.locator('.ship-card[data-slot="0"] .dmg-weapon-table .dmg-row-barrage');
  await expect(barrage.first()).toBeVisible();
  await expect(barrage.first().locator('td').nth(0)).toContainText('탄막 ·');
  // The proc chance is NOT in the cadence: the simulator folds `rant` into the activation count (발사/90초), so
  // a trailing 60% would state the same discount twice.
  await expect(barrage.first().locator('td').nth(2)).toHaveText('20초마다');
});

/**
 * The sim equips the 전용 특수 장비 at max by default, so 워싱턴 fires 1011000 영용포격+, not the 11000 용감한 포격 her card
 * lists. ONLY the upgraded rung casts her 경사 탄막 (weapon 165400, 「10초 후 20초마다」).
 */
test('a maxed 전용 장비 swaps the barrage rung it fires', async ({ page }) => {
  await page.goto(PAGE);
  await page.locator('.ship-card[data-slot="0"] .ship-card-add').click();
  await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
  const unfiltered = await page.locator('#ship-picker-grid .picker-item').count();
  await page.locator('#ship-picker-search').fill('워싱턴');
  await expect(page.locator('#ship-picker-grid .picker-item')).not.toHaveCount(unfiltered);
  await page.locator('#ship-picker-grid .picker-item').first().click();
  await page.locator('.ship-card[data-slot="0"] .stats-toggle').click();

  const barrage = page.locator('.ship-card[data-slot="0"] .dmg-weapon-table .dmg-row-barrage');
  await expect(barrage.first()).toBeVisible();
  // Not `.first()`: the row order follows the sim's own.
  await expect(barrage.filter({ hasText: '10초 후 20초마다' })).toHaveCount(1);
  // EXACT, on the cadence cell: '20초마다' is a SUBSTRING of the '10초 후 20초마다' row, so a `hasText` filter on the
  // row passes with the base rung entirely gone.
  await expect(barrage.locator('td:nth-child(3)').filter({ hasText: /^\s*20초마다\s*$/ }).first())
    .toBeVisible();
});

test('a second recompute does not duplicate the unmodelled-barrage note', async ({ page }) => {
  // 윌리엄 D 포터 is a DD, so she needs a front-row slot (3-5). She carries a barrage gap, so the breakdown is
  // [table, note], and _updateCardBreakdowns must clean up EVERY sibling or the note orphans on every
  // recompute.
  await page.goto(PAGE);
  await page.locator('.ship-card[data-slot="3"] .ship-card-add').click();
  await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
  const unfiltered = await page.locator('#ship-picker-grid .picker-item').count();
  await page.locator('#ship-picker-search').fill('윌리엄 D 포터');
  await expect(page.locator('#ship-picker-grid .picker-item')).not.toHaveCount(unfiltered);
  await page.locator('#ship-picker-grid .picker-item').first().click();

  await page.locator('.ship-card[data-slot="3"] .stats-toggle').click();
  const note = page.locator('.ship-card[data-slot="3"] .dmg-unmodeled-note');
  const table = page.locator('.ship-card[data-slot="3"] .dmg-weapon-table');
  // The FIRST recompute has landed and this ship really carries a note: one with no barrage gaps (like 워싱턴)
  // cannot exercise this.
  await expect(note).toHaveCount(1);
  await expect(note).toHaveText(/발동 조건이 아직 구현되지 않은/);

  // The adapt row is rebuilt only inside renderDamagePanel's async completion, so is-active confirms the
  // SECOND recompute has landed.
  await page.locator('.fs-rows summary', { hasText: '타겟 조건' }).click();
  const fullAdaptBtn = page.locator('.dmg-adapt-btn[data-adapt="full"]');
  await fullAdaptBtn.click();
  await expect(fullAdaptBtn).toHaveClass(/is-active/);

  await expect(table).toHaveCount(1);
  await expect(note).toHaveCount(1);
});

/**
 * 꼬마 아마기 14480 is the fixture because her whole barrage output (weapon 64090) sits behind the label gate
 * `["BB", "MG", "AP"]`; the two guns differ only in HE / AP. A ship with a 전용 특수 장비 is unusable: its remap
 * swaps in a rung gated on a different label.
 * The "before" half anchors on the WEAPON rows: with the gate shut she has no barrage to wait for.
 */
test('a label-gated barrage appears only once the equip carrying that label is fitted', async ({ page }) => {
  await page.goto(PAGE);
  // 꼬마 아마기 is a 전함 — 후열, so slots 0-2.
  await page.locator('.ship-card[data-slot="0"] .ship-card-add').click();
  await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
  const unfilteredShips = await page.locator('#ship-picker-grid .picker-item').count();
  await page.locator('#ship-picker-search').fill('꼬마 아마기');
  await expect(page.locator('#ship-picker-grid .picker-item')).not.toHaveCount(unfilteredShips);
  await page.locator('#ship-picker-grid .picker-item').first().click();
  await page.locator('.ship-card[data-slot="0"] .stats-toggle').click();

  const barrage = page.locator('.ship-card[data-slot="0"] .dmg-weapon-table .dmg-row-barrage');
  const fitMainGun = async (name) => {
    await page.locator('.ship-card[data-slot="0"] .equip-slot[data-equip-index="0"]').click();
    await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
    const unfiltered = await page.locator('#equip-picker-grid .picker-item').count();
    await page.locator('#equip-picker-search').fill('410mm');
    await expect(page.locator('#equip-picker-grid .picker-item')).not.toHaveCount(unfiltered);
    // Pick by NAME, not `.first()`: once a slot is filled the grid leads with a
    // 장착 해제 entry that the search box does not filter out, so `.first()` unequips
    // the slot and the second fit silently becomes a removal.
    await page.locator('#equip-picker-grid .picker-item', { hasText: name }).first().click();
  };

  // The HE gun is one label short of the gate. Its own weapon row is what says the
  // breakdown has rendered, so the absence below means the gate and not "not yet".
  const rows = page.locator('.ship-card[data-slot="0"] .dmg-weapon-table tbody tr');
  await fitMainGun('삼식탄');
  await expect(rows.first()).toBeVisible();
  await expect(barrage.filter({ hasText: '사전 방비' })).toHaveCount(0);

  await fitMainGun('시제형 410mm 3연장포');
  await expect(barrage.filter({ hasText: '사전 방비' })).toHaveCount(1);
});
