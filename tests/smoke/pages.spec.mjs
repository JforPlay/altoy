import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

const MATERIAL_ICONS = JSON.parse(readFileSync(new URL('../../src/data/material_icons.json', import.meta.url), 'utf8'));

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|ico)(\?|#|$)/i;

const TARGETS = [
    { key: 'HOME', path: './' },
    ...PAGE_CATALOG.map(({ key, path }) => ({ key, path })),
];

for (const { key, path } of TARGETS) {
    test(`${key} boots clean (${path})`, async ({ page, baseURL }) => {
        const origin = new URL(baseURL).origin;
        const problems = [];

        page.on('pageerror', err => {
            problems.push(`uncaught exception: ${err.message}`);
        });

        page.on('response', res => {
            let url;
            try { url = new URL(res.url()); } catch { return; }
            if (url.origin !== origin) return;
            if (IMAGE_EXT_RE.test(url.pathname)) return;
            if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${url.pathname}`);
        });

        page.on('requestfailed', req => {
            let url;
            try { url = new URL(req.url()); } catch { return; }
            if (url.origin !== origin) return;
            if (IMAGE_EXT_RE.test(url.pathname)) return;
            problems.push(`request failed: ${url.pathname} (${req.failure()?.errorText})`);
        });

        page.on('console', msg => {
            if (msg.type() !== 'error') return;
            const src = msg.location()?.url ?? '';
            // Filter by text: network-layer chatter (resource 404s, CORS rejections) is attributed to the
            // page itself, and the response/requestfailed handlers above own network gating.
            if (!src.startsWith(origin)) return;
            if (/Failed to load resource|blocked by CORS policy|net::ERR_/.test(msg.text())) return;
            problems.push(`console.error: ${msg.text()}`);
        });

        // loadingbg / comic-viewer / island-misc list their images through the unauthenticated GitHub
        // contents API (60 req/hr per IP). CI runners share IPs, so a real call intermittently fails; an
        // empty listing keeps boot deterministic.
        await page.route('https://api.github.com/**', route =>
            route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));

        const response = await page.goto(path, { waitUntil: 'load' });
        expect(response.ok(), `page load returned ${response.status()}`).toBe(true);

        // Bounded settle window for page init and its data fetches; errors thrown after it aren't caught.
        await page.waitForTimeout(2000);

        problems.push(...await page.$$eval('.material-symbols-outlined', (icons, listed) => icons
            .map((icon) => icon.textContent.trim())
            .filter((name) => name && !listed.includes(name))
            .map((name) => `icon not in material_icons.json: ${name}`), MATERIAL_ICONS));

        expect(problems).toEqual([]);
    });
}

// Astro does NOT prefix the meta-refresh destination with `base`, so a bare '/recap' would 404 under /altoy/.
test('the retired skin poll URL lands on 한해 돌아보기 (/recap/)', async ({ page, baseURL }) => {
    await page.goto('skin/skin-poll/');
    await page.waitForURL(/\/recap\/$/);
    expect(new URL(page.url()).pathname).toBe(`${new URL(baseURL).pathname.replace(/\/$/, '')}/recap/`);
    await expect(page.locator('#rc-modes')).toBeAttached();
});
