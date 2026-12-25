/**
 * 전체 표정 (#face-grid) opens from INSIDE the fullscreen viewer (#stage-viewer) and is the EARLIER DOM sibling,
 * so at equal z-index it opens invisibly behind it. Only a hit test at its centre can tell: a buried grid is
 * still displayed and has a real box.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';
import { seedFuse } from './helpers.mjs';

test.setTimeout(90_000);

const SKIN_DETAIL_PATH = PAGE_CATALOG.find(({ key }) => key === 'SKIN_DETAIL')?.path;
if (!SKIN_DETAIL_PATH) {
    throw new Error('skin-detail-console: SKIN_DETAIL is missing from PAGE_CATALOG');
}

/**
 * 전체 표정 only renders when the 표정 strip overflows the dock frame, so the fixture has to be a skin with a LOT
 * of expressions. Manifest ids are `<clientId>` for the base painting.
 */
const manifest = JSON.parse(readFileSync(
    new URL('../../public/data/skin/expression_manifest.json', import.meta.url), 'utf8'
));
const skinIndex = JSON.parse(readFileSync(
    new URL('../../public/data/skin/skin_voiceline_index.json', import.meta.url), 'utf8'
));

const faceCount = new Map();
for (const [id, entry] of Object.entries(manifest)) {
    if (id.includes('_')) continue;                 // `<id>_n` is the zoomed painting
    faceCount.set(Number(id), (entry?.faces || []).length);
}

let fixture = null;
for (const [character, entry] of Object.entries(skinIndex.characters || {})) {
    for (const skin of entry?.skins || []) {
        if ((faceCount.get(Number(skin.clientId)) || 0) < 16) continue;
        fixture = { character, skin: skin.name };
        break;
    }
    if (fixture) break;
}
if (!fixture) {
    throw new Error('skin-detail-console: no skin with >=16 expressions in the committed manifest');
}

/**
 * A skin the manifest knows under BOTH `<id>` and `<id>_n`: the two paintings share one `baseDir` and are
 * told apart only by the file prefix.
 */
let zoomFixture = null;
for (const [character, entry] of Object.entries(skinIndex.characters || {})) {
    for (const skin of entry?.skins || []) {
        const id = Number(skin.clientId);
        if (!manifest[String(id)]?.faces?.length) continue;
        if (!manifest[`${id}_n`]?.faces?.length) continue;
        zoomFixture = { character, skin: skin.name, id };
        break;
    }
    if (zoomFixture) break;
}
if (!zoomFixture) {
    throw new Error('skin-detail-console: no skin with both <id> and <id>_n expression entries');
}

test('전체 표정 opened from the fullscreen viewer paints above it', async ({ page }) => {
    await seedFuse(page);

    const url = `${SKIN_DETAIL_PATH}?character=${encodeURIComponent(fixture.character)}`
        + `&skin=${encodeURIComponent(fixture.skin)}`;
    await page.goto(url);

    // The dock is built from the manifest, so its tiles are the signal that the
    // stage has finished resolving this skin's expressions.
    await expect(page.locator('#stage-dock .sdv-face-tile').first()).toBeAttached({ timeout: 45_000 });

    await page.locator('.sdv-art-full').click();
    await expect(page.locator('#stage-viewer')).not.toHaveClass(/hidden/);

    // The dock MOVES into the viewer's foot rather than being copied, so this is
    // the same button — and it must be reachable there.
    const allFaces = page.locator('#stage-viewer .sdv-face-all');
    await expect(allFaces).toBeVisible();
    await allFaces.click();

    await expect(page.locator('#face-grid')).not.toHaveClass(/hidden/);

    const stacking = await page.evaluate(() => {
        const grid = document.getElementById('face-grid');
        const box = grid.getBoundingClientRect();
        const hit = document.elementFromPoint(
            Math.round(box.left + box.width / 2),
            Math.round(box.top + 80),
        );
        return {
            owner: hit?.closest('#face-grid') ? 'face-grid'
                : hit?.closest('#stage-viewer') ? 'stage-viewer'
                    : (hit?.id || hit?.className || 'none'),
            gridZ: Number(getComputedStyle(grid).zIndex),
            viewerZ: Number(getComputedStyle(document.getElementById('stage-viewer')).zIndex),
        };
    });

    expect(stacking.owner).toBe('face-grid');
    expect(stacking.gridZ).toBeGreaterThan(stacking.viewerZ);

    await page.locator('#face-grid .sdv-facegrid-tile').first().click();
    await expect(page.locator('#face-grid')).toHaveClass(/hidden/);
});

/**
 * 1100px is the narrowest desktop width (a 386px stage column). The art label is awaited because it lands
 * last and is the widest member the row has to fit.
 */
test('caption keeps the 전체화면 button clear of the 대사 and 일러 columns', async ({ page }) => {
    await seedFuse(page);
    await page.setViewportSize({ width: 1100, height: 800 });

    const url = `${SKIN_DETAIL_PATH}?character=${encodeURIComponent(fixture.character)}`
        + `&skin=${encodeURIComponent(fixture.skin)}`;
    await page.goto(url);
    await expect(page.locator('#stage-art-label')).not.toBeEmpty({ timeout: 45_000 });

    const layout = await page.evaluate(() => {
        const rect = sel => document.querySelector(sel).getBoundingClientRect();
        const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const btn = rect('.sdv-art-full');
        const hit = document.elementFromPoint(btn.left + btn.width / 2, btn.top + btn.height / 2);
        const range = document.createRange();
        range.selectNodeContents(document.getElementById('skin-title'));
        return {
            buttonOnTop: !!hit?.closest('.sdv-art-full'),
            onVoice: meets(btn, rect('#sdv-voice')),
            onAssets: meets(btn, rect('#stage-assets')),
            titleLines: new Set([...range.getClientRects()].map(r => Math.round(r.top))).size,
        };
    });

    expect(layout).toMatchObject({ buttonOnTop: true, onVoice: false, onAssets: false });
    expect(layout.titleLines).toBeLessThanOrEqual(2);
});

test('확대 rail thumbnails come from painting_n, not the base painting', async ({ page }) => {
    await seedFuse(page);

    const url = `${SKIN_DETAIL_PATH}?character=${encodeURIComponent(zoomFixture.character)}`
        + `&skin=${encodeURIComponent(zoomFixture.skin)}`;
    await page.goto(url);
    await expect(page.locator('#stage-dock .sdv-face-tile').first()).toBeAttached({ timeout: 45_000 });

    // Deferred tiles hold the URL on data-src until they scroll in, so read both.
    const railSources = () => page.locator('#stage-dock .sdv-face-tile img').evaluateAll(
        imgs => imgs.map(img => img.dataset.src || img.getAttribute('src') || '')
    );

    const base = await railSources();
    expect(base.length).toBeGreaterThan(0);
    expect(base.every(src => /\/painting_face_\d+\./.test(src))).toBe(true);

    await page.locator('.sdv-asset[data-asset="확대"]').click();
    // Wait for the rail to be rebuilt for the new asset rather than racing it.
    await expect.poll(async () => (await railSources())[0] ?? '')
        .toMatch(/\/painting_n_face_\d+\./);

    const zoom = await railSources();
    expect(zoom.length).toBeGreaterThan(0);
    expect(zoom.every(src => /\/painting_n_face_\d+\./.test(src))).toBe(true);
});

/**
 * Alt-block skins sit 30000 above the base id, so dividing the skin's own id gives a gid no ship has (엔터프라이즈
 * 137061 → 13706). The fixture is such a skin; both links must carry the BASE gid.
 */
let altFixture = null;
for (const [character, entry] of Object.entries(skinIndex.characters || {})) {
    const ids = (entry?.skins || []).map(s => Number(s.clientId)).filter(Number.isFinite);
    if (!ids.length) continue;
    const base = Math.floor(Math.min(...ids) / 10);
    const alt = (entry.skins || []).find(s => Math.floor(Number(s.clientId) / 10) !== base);
    if (alt) { altFixture = { character, skin: alt.name, gid: base }; break; }
}
if (!altFixture) {
    throw new Error('skin-detail-console: no 함순이 with an alt-block skin in the skin index');
}

test('함순이 DB links point at the base gid and sit on top', async ({ page }) => {
    await seedFuse(page);
    await page.setViewportSize({ width: 1100, height: 800 });

    const url = `${SKIN_DETAIL_PATH}?character=${encodeURIComponent(altFixture.character)}`
        + `&skin=${encodeURIComponent(altFixture.skin)}`;
    await page.goto(url);
    await expect(page.locator('#skin-title')).toHaveText(altFixture.skin, { timeout: 45_000 });
    await expect(page.locator('#char-db-link')).toBeVisible();
    await expect(page.locator('#stage-db-link')).toBeVisible();

    const links = await page.evaluate(() => {
        const out = {};
        for (const id of ['char-db-link', 'stage-db-link']) {
            const a = document.getElementById(id);
            const r = a.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            out[id] = { href: a.getAttribute('href'), onTop: !!hit?.closest(`#${id}`) };
        }
        return out;
    });
    for (const link of Object.values(links)) {
        expect(link.onTop).toBe(true);
        expect(link.href).toContain('shipgirl/shipgirl-info/?ship=');
        expect(link.href).toMatch(new RegExp(`[?&]gid=${altFixture.gid}$`));
    }

    // A `.btn-block` is width: 100% + padding with no border-box, so it can run past the viewport and scroll
    // the whole page sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

test('the 함종 filter keeps a skin whose id is not in its 함순이 id block', async ({ page }) => {
    // 엔터프라이즈's alt-block skin 137061: floor(/10) is no 함순이.
    await seedFuse(page);
    await page.goto(SKIN_DETAIL_PATH);
    await page.locator('#skin-browse-btn').click();
    const cards = page.locator('#sf-results .sdv-card');
    await expect(cards.first()).toBeVisible();
    await page.locator('#sf-name').fill('스카이스케이프 다이버');
    await expect(cards).toHaveCount(1);
    await page.locator('#sf-shiptype').selectOption('항모');
    await expect(page.locator('#sf-count')).toBeVisible();
    await expect(cards).toHaveCount(1);
});
