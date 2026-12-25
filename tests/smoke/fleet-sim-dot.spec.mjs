/**
 * 라이온 is the fixture because her burn exercises every branch of the lane at once: hit_ignore (it attaches on
 * a bare card), a permanent buff (life 0), the only leveled record, and the only reachable one carrying 받는
 * 피해. She attaches the common burn as well, and two different buffs burn side by side.
 */
import { test, expect } from '@playwright/test';

const PAGE = 'simulators/fleet-sim/';

test('a burn renders as its own 지속 피해 row with no hit or crit', async ({ page }) => {
  await page.goto(PAGE);
  await page.locator('.ship-card[data-slot="0"] .ship-card-add').click();
  await expect(page.locator('#ship-picker-grid .picker-item').first()).toBeVisible();
  const unfiltered = await page.locator('#ship-picker-grid .picker-item').count();
  await page.locator('#ship-picker-search').fill('라이온');
  await expect(page.locator('#ship-picker-grid .picker-item')).not.toHaveCount(unfiltered);
  await page.locator('#ship-picker-grid .picker-item').first().click();

  await page.locator('.ship-card[data-slot="0"] .stats-toggle').click();

  const rows = page.locator('.ship-card[data-slot="0"] .dmg-weapon-table tbody tr');
  const burn = rows.filter({ hasText: '지속 피해 ·' });
  await expect(burn).toHaveCount(2);
  for (const row of await burn.all()) {
    await expect(row.locator('td').nth(2)).toHaveText('3초마다');
    await expect(row.locator('td').nth(4)).not.toHaveText('0');
  }
  await expect(page.locator('.ship-card[data-slot="0"] .ship-dps-bar .dps-seg--dot')).toHaveCount(1);

  await expect(page.locator('.dmg-target-injure').filter({ hasText: '지속 피해' })).toHaveCount(1);
});
