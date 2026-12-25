/**
 * A differential, and both halves are load-bearing: 퀸시 (Astoria-Class) must RISE, or a build where `tag_list`
 * never arrives passes by blocking every clause; 펜사콜라 (Pensacola-Class) must HOLD.
 * 아스토리아 is the caster because 11470 is her ONLY passive; her two fleet-mates carry none, so nothing else can
 * move a number.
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

const firepower = (page, slot) =>
  page.locator(`.ship-card[data-slot="${slot}"] .vital-stat`)
    .filter({ hasText: '포격' }).locator('.vital-value');

test('a class-gated passive raises its own class and leaves the rest of the fleet alone', async ({ page }) => {
  await page.goto(PAGE);
  await addShip(page, 3, '퀸시');
  await addShip(page, 4, '펜사콜라');

  const before = { quincy: await firepower(page, 3).innerText(),
                   pensacola: await firepower(page, 4).innerText() };

  await addShip(page, 5, '아스토리아');

  // Assert the RISE first: it retries, so it also waits out the fleet re-render that
  // the hold below depends on having finished.
  await expect(firepower(page, 3)).not.toHaveText(before.quincy);
  expect(Number(await firepower(page, 3).innerText())).toBeGreaterThan(Number(before.quincy));
  await expect(firepower(page, 4)).toHaveText(before.pensacola);
});
