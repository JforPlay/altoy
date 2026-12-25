/**
 * 엠덴 15510 is the fixture because her buff is gated on a slot it does not touch (`check_weapon index:[2]
 * label:["CL","MG"]`): swapping her 부무장 from a DD gun to a CL gun raises her 주포 damage.
 * No `labels` fixture on purpose: dropping `labels` applies the buff in EVERY state, a constant shift no
 * differential sees. Only the node matcher tests can check it.
 */
import { test, expect } from '@playwright/test';

const PAGE = 'simulators/fleet-sim/';

async function addShip(page, slot, name) {
  await page.locator(`.ship-card[data-slot="${slot}"] .ship-card-add`).click();
  await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
  const unfiltered = await page.locator('#ship-picker-grid .picker-item').count();
  await page.locator('#ship-picker-search').fill(name);
  await expect(page.locator('#ship-picker-grid .picker-item')).not.toHaveCount(unfiltered);
  await page.locator('#ship-picker-grid .picker-item', { hasText: name }).first().click();
  await expect(page.locator(`.ship-card[data-slot="${slot}"] .ship-vitals`)).toBeVisible();
}

async function fitEquip(page, slot, index, name) {
  await page.locator(`.ship-card[data-slot="${slot}"] .equip-slot[data-equip-index="${index}"]`).click();
  await expect(page.locator('#equip-picker-grid .picker-item').first()).toBeVisible();
  const unfiltered = await page.locator('#equip-picker-grid .picker-item').count();
  await page.locator('#equip-picker-search').fill(name);
  await expect(page.locator('#equip-picker-grid .picker-item')).not.toHaveCount(unfiltered);
  // By NAME, not `.first()`: once a slot is filled the grid leads with a 장착 해제
  // entry the search box does not filter out, so `.first()` empties the slot instead.
  await page.locator('#equip-picker-grid .picker-item', { hasText: name }).first().click();
}

/** 일격 (per-hit damage) of one row of a card's weapon breakdown. */
const hit = (page, slot, label) =>
  page.locator(`.ship-card[data-slot="${slot}"] .dmg-weapon-table tbody tr`)
    .filter({ hasText: label }).first().locator('td').nth(1);

const num = async (loc) => Number((await loc.innerText()).replace(/,/g, ''));

test('an install gate decides whether the 숙련도 buff applies, off a slot it does not touch', async ({ page }) => {
  await page.goto(PAGE);
  await addShip(page, 3, '엠덴');
  await page.locator('.ship-card[data-slot="3"] .stats-toggle').click();

  await fitEquip(page, 3, 0, '128mm SKC/41 연장 양용포');
  const main = hit(page, 3, '주포');
  await expect(main).toBeVisible();

  // 부무장 slot holding a DD gun — the gate wants a 경순양함 주포 there.
  await fitEquip(page, 3, 1, '128mm SKC/41 연장 양용포');
  await expect(main).not.toHaveText('');
  const gateShut = await num(main);

  // Only the OTHER slot changed. Her barrage row appearing is the same gate opening, and it says the
  // re-render landed.
  await fitEquip(page, 3, 1, '152mm 단장포');
  await expect(page.locator('.ship-card[data-slot="3"] .dmg-weapon-table .dmg-row-barrage')
    .filter({ hasText: 'Eeny meeny miny moe' })).toHaveCount(1);
  expect(await num(main)).toBeGreaterThan(gateShut);
});
