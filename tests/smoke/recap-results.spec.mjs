/**
 * 한해 돌아보기 결과 view: the poll totals are fetched only when 결과 opens, so the all-pages sweep never
 * loads them. This opens ?view=result for every RESULT_YEARS year and asserts the file reached dist/
 * (a BUILD_ONLY_DATA slip would 404 it) and every candidate question rendered.
 *
 * A poll year without published totals keeps the tab but shows only a waiting note (no 중간 집계, by
 * user decision) — and must not request a results file that doesn't exist yet.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';
import { RECAP_YEARS, RESULT_YEARS } from '../../public/js/skin/recap.model.js';

const PAGE_PATH = PAGE_CATALOG.find(({ key }) => key === 'RECAP')?.path;
if (!PAGE_PATH) throw new Error('recap-results: RECAP is missing from PAGE_CATALOG');
const snapshot = (year) => JSON.parse(readFileSync(new URL(`../../public/data/recap/recap_${year}.json`, import.meta.url), 'utf8'));

for (const year of RESULT_YEARS) {
    test(`${year} 결과 renders every question from the deep link`, async ({ page }) => {
        const snap = snapshot(year);
        await page.route(/cloudflareinsights\.com/, (r) => r.abort());
        await page.goto(`${PAGE_PATH}?year=${year}&view=result`);
        await expect(page.locator('#r-sum .rr-banner')).toBeVisible();
        for (const q of snap.questions) await expect(page.locator(`#r-${q.key}`)).toHaveCount(1);
        await expect(page.locator('#rc-modes [data-mode="res"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#rc-q')).toBeHidden(); // search doesn't apply to totals
    });
}

for (const year of RECAP_YEARS.filter((y) => snapshot(y).form && !RESULT_YEARS.includes(y))) {
    test(`${year} 결과 waits for the final count`, async ({ page }) => {
        const asked = [];
        page.on('request', (r) => { if (/_results\.json/.test(r.url())) asked.push(r.url()); });
        await page.route(/cloudflareinsights\.com/, (r) => r.abort());
        await page.goto(`${PAGE_PATH}?year=${year}&view=result`);
        const tab = page.locator('#rc-modes [data-mode="res"]');
        await expect(tab).toHaveAttribute('aria-pressed', 'true');
        await expect(tab).toHaveText('투표 결과');
        await expect(page.locator('#r-wait')).toBeVisible();
        await expect(page.locator('#r-sum')).toHaveCount(0);
        await expect(page.locator('.rc-bar')).toBeHidden(); // nothing to jump to → no empty sticky strip
        expect(asked).toEqual([]);
    });
}
