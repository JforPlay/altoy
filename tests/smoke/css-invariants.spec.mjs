import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

const pathFor = (sub) => {
    const hit = PAGE_CATALOG.find((p) => p.path.includes(sub));
    if (!hit) throw new Error(`css-invariants: no PAGE_CATALOG path matching "${sub}"`);
    return hit.path;
};

const HOME = './'; // resolves to the '/altoy/' homepage, as in pages.spec.mjs

// A check() only reads: any probe element it injects is gone again in the same evaluate().
// Checks on the same page and theme therefore share one load (see the bottom of the file).
// Anything that moves the mouse, resizes, or leaves the page changed stays a plain test().
const groups = new Map();
function check(path, title, read, theme) {
    const key = `${path} (${theme ?? 'default'} theme)`;
    if (!groups.has(key)) groups.set(key, { path, theme, checks: [] });
    groups.get(key).checks.push({ title, read });
}
const checkLight = (path, title, read) => check(path, title, read, 'light');

const bodyBgImage = (page) =>
    page.evaluate(() => getComputedStyle(document.body).backgroundImage);
const bodyVar = (page, name) =>
    page.evaluate((n) => getComputedStyle(document.body).getPropertyValue(n).trim(), name);

const DEFAULT_PAGES = ['shipgirl-stats', 'equip-viewer', 'wiki'];
const OVERRIDE_PAGES = ['skin-list-viewer', 'dorm3d', 'main-storyline', 'juustagram'];

for (const sub of DEFAULT_PAGES) {
    check(pathFor(sub), `default page ${sub} resolves the shared body gradient`, async (page) => {
        expect(await bodyBgImage(page)).toContain('gradient');
    });
}

for (const sub of OVERRIDE_PAGES) {
    check(pathFor(sub), `override page ${sub} does not inherit the global gradient`, async (page) => {
        const bg = await bodyBgImage(page);
        expect(bg, `expected no gradient bleed, got: ${bg}`).toBe('none');
    });
}

checkLight(HOME, 'mainpage keeps its scoped glass --card-bg after token scoping', async (page) => {
    const cardBg = (await bodyVar(page, '--card-bg')).replace(/\b0(\.\d)/g, '$1');
    expect(cardBg).toContain('255, 255, 255, .6');
    expect(await bodyBgImage(page)).toContain('gradient'); // its own 3-stop gradient
});

check(pathFor('equip-viewer'), 'a filter chip uses the site font, not the button default', async (page) => {
    const [chip, body] = await page.evaluate(() => ['button.chip', 'body'].map((q) => getComputedStyle(document.querySelector(q)).fontFamily));
    expect(chip).toBe(body);
});

// Amber text on the light theme: page, class, element inside it.
const AMBER_TEXT = [
    ['event-timeline', 'warning-box', 'strong'], ['map-viewer', 'text-warning'], ['research-tracker', 'rt-row-location-archive', 'rt-row-location-icon'],
    ['fleet-sim', 'bd-buff'], ['fleet-sim', 'stat-best-marker'], ['fleet-sim', 'equip-code-notices'],
];
for (const [sub, className, child] of AMBER_TEXT) {
    checkLight(pathFor(sub), `amber text can be read: .${className} on ${sub}`, async (page) => {
        const ratio = await page.evaluate(([className, child]) => {
            const box = document.body.appendChild(Object.assign(document.createElement('div'), { className }));
            const el = child ? box.appendChild(document.createElement(child === 'strong' ? 'strong' : 'i')) : box;
            if (child) el.className = child;
            const rgb = (c) => c.match(/[\d.]+/g).map(Number);
            const [r, g, b, alpha = 1] = rgb(getComputedStyle(box).backgroundColor);
            const text = rgb(getComputedStyle(el).color);
            box.remove();
            const light = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
                .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
            const paper = [r, g, b].map((v) => v * alpha + 248 * (1 - alpha));   // #f8f8f8, the darkest light surface
            return (light(paper) + 0.05) / (light(text) + 0.05);
        }, [className, child]);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
}

// The probe proves whether a CSS RULE is delivered to a page's bundle, whether or not the page renders such
// an element.
const probeStyle = (page, className, prop) =>
    page.evaluate(({ className, prop }) => {
        const el = document.createElement('div');
        el.className = className;
        document.body.appendChild(el);
        const value = getComputedStyle(el)[prop];
        el.remove();
        return value;
    }, { className, prop });

const resolveColor = (page, expr) =>
    page.evaluate((e) => {
        const el = document.createElement('div');
        el.style.backgroundColor = e;
        document.body.appendChild(el);
        const v = getComputedStyle(el).backgroundColor;
        el.remove();
        return v;
    }, expr);

// .filter-container { display: flex } comes from skin.common.css, which sim-weapon must not import.
check(pathFor('sim-weapon'), 'A7: sim-weapon no longer receives the skin-only .filter-container rule', async (page) => {
    expect(await probeStyle(page, 'filter-container', 'display')).toBe('block');
});

// .main-container is defined only by common.css among sim-weapon's imports.
check(pathFor('sim-weapon'), 'A7: sim-weapon still receives the shared base layer (common.css)', async (page) => {
    expect(await probeStyle(page, 'main-container', 'maxWidth')).toBe('1200px'); // 75rem
});

// skin-detail does NOT import the sim.common.*.css sheets, so common.css's gradient .card wins.
check(pathFor('skin-detail-viewer'), 'A7: skin-detail-viewer keeps the shared .card (now in common.css)', async (page) => {
    expect(await probeStyle(page, 'card', 'backgroundImage')).toContain('gradient');
});

check(pathFor('shipgirl-stats'), 'spinner: canonical .spinner reaches a default-theme page (shipgirl-stats)', async (page) => {
    expect(await probeStyle(page, 'spinner', 'animationName')).toBe('spin');
    expect(await probeStyle(page, 'spinner', 'animationDuration')).toBe('0.8s');
});

check(pathFor('expression-viewer'), 'spinner: canonical .spinner reaches an accent-theme page (expression-viewer)', async (page) => {
    expect(await probeStyle(page, 'spinner', 'animationName')).toBe('spin');
    expect(await probeStyle(page, 'spinner', 'animationDuration')).toBe('0.8s');
});

check(pathFor('island/'), 'spinner: canonical .spin icon-utility reaches island', async (page) => {
    expect(await probeStyle(page, 'spin', 'animationName')).toBe('spin');
});

check(HOME, 'status: canonical .page-status is delivered globally (homepage)', async (page) => {
    expect(await probeStyle(page, 'page-status', 'display')).toBe('flex');
    expect(await probeStyle(page, 'page-status', 'flexDirection')).toBe('column');
});

check(pathFor('map-viewer'), 'status: a migrated page dropped its old local loading rule (map-viewer)', async (page) => {
    // No rule of its own (→ canonical .page-status): an injected element gets the default block display.
    expect(await probeStyle(page, 'map-loading', 'display')).toBe('block');
});

const probeFocusRing = (page) =>
    page.evaluate(() => {
        const el = document.createElement('div');
        el.style.boxShadow = 'var(--focus-ring)';
        document.body.appendChild(el);
        const value = getComputedStyle(el).boxShadow;
        el.remove();
        return value;
    });

checkLight(pathFor('shipgirl-stats'), 'focus-ring: canonical blue ring resolves in light mode (shipgirl-stats)', async (page) => {
    const ring = await probeFocusRing(page);
    expect(ring, `expected light blue ring, got: ${ring}`).toContain('0, 113, 235'); // accent-blue light
    expect(ring).toContain('3px');
});

check(pathFor('shipgirl-stats'), 'focus-ring: auto-adapts to dark mode (shipgirl-stats, default dark)', async (page) => {
    const ring = await probeFocusRing(page);
    expect(ring, `expected dark blurple ring, got: ${ring}`).toContain('114, 137, 218'); // accent-blue dark
    expect(ring).toContain('3px');
});

checkLight(pathFor('expression-viewer'), 'focus-ring: identical on an accent-theme page (expression-viewer, light)', async (page) => {
    const ring = await probeFocusRing(page);
    // Accent theme does NOT override --primary-alpha-*, so the ring is the same blue.
    expect(ring, `expected same blue ring on accent page, got: ${ring}`).toContain('0, 113, 235');
    expect(ring).toContain('3px');
});

check(HOME, 'badge: canonical rectangular .badge is delivered globally (homepage)', async (page) => {
    expect(await probeStyle(page, 'badge', 'display')).toBe('inline-flex');
    // --radius-sm = 0.25rem = 4px
    expect(await probeStyle(page, 'badge', 'borderRadius')).toBe('4px');
});

check(pathFor('event-timeline'), 'badge: a previously-oval page now resolves the rectangular canonical (event-timeline)', async (page) => {
    expect(await probeStyle(page, 'badge', 'borderRadius')).toBe('4px');
});

checkLight(HOME, 'badge: --count bubble is accent-blue, not a red alert (homepage, light)', async (page) => {
    const bg = await probeStyle(page, 'badge badge--count', 'backgroundColor');
    expect(bg, `expected accent-blue count, got: ${bg}`).toBe('rgb(0, 113, 235)');
});

check(HOME, 'badge: the hidden attribute still hides a badge (homepage)', async (page) => {
    // The author `display:inline-flex` on .badge beats the UA [hidden] rule, so .badge[hidden] has to restore
    // it. probeStyle can't set attributes, so inline the element.
    const display = await page.evaluate(() => {
        const el = document.createElement('span');
        el.className = 'badge badge--count';
        el.hidden = true;
        document.body.appendChild(el);
        const v = getComputedStyle(el).display;
        el.remove();
        return v;
    });
    expect(display, `a hidden badge must not render, got: ${display}`).toBe('none');
});

check(HOME, 'card-hover: --card-lift token is delivered globally (homepage)', async (page) => {
    expect(await bodyVar(page, '--card-lift')).toBe('-2px');
});

// transition:none avoids reading a mid-animation frame. translateY(-2px) computes to matrix(1, 0, 0, 1, 0,
// -2).
const probeCardHoverLift = async (page) => {
    await page.evaluate(() => {
        const el = document.createElement('div');
        el.id = '__card_hover_probe__';
        el.className = 'card-hover';
        el.style.cssText =
            'position:fixed;top:0;left:0;width:60px;height:60px;z-index:99999;transition:none;';
        document.body.appendChild(el);
    });
    await page.hover('#__card_hover_probe__');
    return page.evaluate(() => {
        const el = document.getElementById('__card_hover_probe__');
        const t = getComputedStyle(el).transform;
        el.remove();
        return t;
    });
};

test('card-hover: canonical lift applies on hover (shipgirl-stats, default theme)', async ({ page }) => {
    await page.goto(pathFor('shipgirl-stats'), { waitUntil: 'load' });
    expect(await probeCardHoverLift(page)).toBe('matrix(1, 0, 0, 1, 0, -2)');
});

test('card-hover: canonical lift is identical on an accent-theme page (expression-viewer)', async ({ page }) => {
    await page.goto(pathFor('expression-viewer'), { waitUntil: 'load' });
    expect(await probeCardHoverLift(page)).toBe('matrix(1, 0, 0, 1, 0, -2)');
});

check(HOME, 'button: canonical .btn is delivered globally (homepage)', async (page) => {
    expect(await probeStyle(page, 'btn', 'display')).toBe('inline-flex');
});

checkLight(pathFor('shipgirl-stats'), 'button: .btn-primary fills accent-blue on a default-theme page (shipgirl-stats, light)', async (page) => {
    const bg = await probeStyle(page, 'btn btn-primary', 'backgroundColor');
    // accent-blue light = #0071eb
    expect(bg, `expected accent-blue primary, got: ${bg}`).toBe('rgb(0, 113, 235)');
});

check(pathFor('shipgirl-stats'), 'button: .btn-primary auto-adapts to dark (shipgirl-stats, default dark)', async (page) => {
    const bg = await probeStyle(page, 'btn btn-primary', 'backgroundColor');
    expect(bg, `expected dark accent-blue-fill, got: ${bg}`).toBe('rgb(87, 104, 166)'); // #5768a6
});

checkLight(pathFor('expression-viewer'), 'button: segmented .btn.is-active fills accent-blue on an accent page (expression-viewer, light)', async (page) => {
    const bg = await probeStyle(page, 'btn is-active', 'backgroundColor');
    expect(bg, `expected accent-blue active, got: ${bg}`).toBe('rgb(0, 113, 235)');
});

check(HOME, 'button: .btn-close is borderless (homepage)', async (page) => {
    // The transparent border is what distinguishes .btn-close from the bordered .btn-icon.
    expect(await probeStyle(page, 'btn btn-close', 'borderTopColor')).toBe('rgba(0, 0, 0, 0)');
});

checkLight(pathFor('sim-weapon'), 'button: a segmented .btn-secondary carries a visible fill (sim-weapon, light)', async (page) => {
    // A bare .btn is transparent, so an unselected segment is invisible without .btn-secondary's surface
    // (--bg-elevated).
    const bg = await probeStyle(page, 'btn btn-secondary', 'backgroundColor');
    expect(bg, `expected a visible segment surface, got: ${bg}`).not.toBe('rgba(0, 0, 0, 0)');
});

check(HOME, 'grid: canonical .card-grid is delivered globally (homepage)', async (page) => {
    expect(await probeStyle(page, 'card-grid', 'display')).toBe('grid');
    // Default --grid-gap is var(--spacing-md) = 1rem = 16px (theme-stable on default pages).
    expect(await probeStyle(page, 'card-grid', 'rowGap')).toBe('16px');
});

check(pathFor('shipgirl-info'), 'grid: a real consumer resolves the canonical var-hook (shipgirl-info)', async (page) => {
    const probe = await page.evaluate(() => {
        const el = document.querySelector('.shipgirl-grid');
        if (!el) return null;
        const cs = getComputedStyle(el);
        return {
            hasClass: el.classList.contains('card-grid'),
            display: cs.display,
            gridMin: cs.getPropertyValue('--grid-min').trim(),
        };
    });
    expect(probe, 'no .shipgirl-grid container found').not.toBeNull();
    expect(probe.hasClass, 'container must carry the canonical card-grid class').toBe(true);
    expect(probe.display).toBe('grid');
    // Responsive value, so assert it's a real length rather than an exact rem.
    expect(probe.gridMin, `expected a --grid-min length, got: "${probe.gridMin}"`).toMatch(/\d/);
});

check(pathFor('shipgirl-build-sim'), 'grid: a --fit consumer carries the auto-fit modifier (shipgirl-build-sim)', async (page) => {
    const probe = await page.evaluate(() => {
        const el = document.querySelector('.stats-grid');
        if (!el) return null;
        return { hasFit: el.classList.contains('card-grid--fit'), display: getComputedStyle(el).display };
    });
    expect(probe, 'no .stats-grid container found').not.toBeNull();
    expect(probe.hasFit, 'sparse grid must carry card-grid--fit').toBe(true);
    expect(probe.display).toBe('grid');
});

check(HOME, 'section-title: canonical base is delivered globally (homepage)', async (page) => {
    expect(await probeStyle(page, 'section-title', 'display')).toBe('flex');
    expect(await probeStyle(page, 'section-title', 'borderBottomWidth')).toBe('2px');
    expect(await probeStyle(page, 'section-title', 'borderBottomStyle')).toBe('solid');
});

check(HOME, 'section-title: the --sm variant drops the underline (homepage)', async (page) => {
    expect(await probeStyle(page, 'section-title section-title--sm', 'display')).toBe('flex');
    expect(await probeStyle(page, 'section-title section-title--sm', 'borderBottomStyle')).toBe('none');
    expect(await probeStyle(page, 'section-title section-title--sm', 'fontWeight')).toBe('600');
});

check(pathFor('equip-viewer'), 'section-title: a real consumer adopts the canonical class (equip-viewer)', async (page) => {
    await page.waitForSelector('.type-section-header', { timeout: 15_000 });
    const probe = await page.evaluate(() => {
        const el = document.querySelector('.type-section-header');
        if (!el) return null;
        const cs = getComputedStyle(el);
        return {
            hasClass: el.classList.contains('section-title'),
            display: cs.display,
            borderBottomWidth: cs.borderBottomWidth,
        };
    });
    expect(probe, 'no .type-section-header found on equip-viewer').not.toBeNull();
    expect(probe.hasClass, 'type header must carry the canonical section-title class').toBe(true);
    expect(probe.display).toBe('flex');
    expect(probe.borderBottomWidth).toBe('2px');
});

check(HOME, 'page-header: canonical title row is delivered globally (homepage)', async (page) => {
    expect(await probeStyle(page, 'page-header-title', 'display')).toBe('flex');
    expect(await probeStyle(page, 'page-header-title', 'alignItems')).toBe('center');
});

checkLight(HOME, 'page-header: --boxed modifier carries the card surface (homepage, light)', async (page) => {
    const bg = await probeStyle(page, 'page-header page-header--boxed', 'backgroundColor');
    expect(bg, `expected a card surface, got: ${bg}`).not.toBe('rgba(0, 0, 0, 0)');
});

check(pathFor('equip-viewer'), 'page-header: a real consumer adopts the canonical row class (equip-viewer)', async (page) => {
    await page.waitForSelector('.header-title-container', { timeout: 15_000 });
    const probe = await page.evaluate(() => {
        const el = document.querySelector('.header-title-container');
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { hasClass: el.classList.contains('page-header-title'), display: cs.display };
    });
    expect(probe, 'no .header-title-container on equip-viewer').not.toBeNull();
    expect(probe.hasClass, 'equip header row must carry the canonical page-header-title class').toBe(true);
    expect(probe.display).toBe('flex');
});

// .page-header-title must sit on a WRAPPER div, not the bare <h1>, or every sibling button drops to a 2nd
// line. The row also needs a non-zero margin-bottom, or the search section butts against the title.
for (const { key, btnId } of [
    { key: 'expression-viewer', btnId: 'info-button' },
]) {
    check(pathFor(key), `page-header: ${key} title + action button share one row (no wrap)`, async (page) => {
        const probe = await page.evaluate((id) => {
            const btn = document.getElementById(id);
            const h1 = document.querySelector('.controls-header h1');
            if (!btn || !h1) return null;
            const row = btn.closest('.page-header-title');
            return {
                inRow: !!row && row.contains(h1),
                display: row ? getComputedStyle(row).display : null,
                marginBottom: row ? parseFloat(getComputedStyle(row).marginBottom) : 0,
                // On one line (align-items:center) the button overlaps the h1 vertically:
                // its top sits above the h1's bottom. A wrap pushes it strictly below.
                sameLine: btn.getBoundingClientRect().top < h1.getBoundingClientRect().bottom,
            };
        }, btnId);
        expect(probe, `${key} header elements missing`).not.toBeNull();
        expect(probe.inRow, 'action button must live inside the same .page-header-title row as the <h1>').toBe(true);
        expect(probe.display).toBe('flex');
        expect(probe.sameLine, 'action button must sit on the title line, not wrap to a 2nd row').toBe(true);
        expect(probe.marginBottom, 'title row must keep a gap above the search section below it').toBeGreaterThan(0);
    });
}

// Nothing but the navbar may sit above the art: the stage starts within a navbar's height of the viewport
// top, and the page's three controls live in the rail's head.
check(pathFor('skin-detail-viewer'), 'skin-detail-viewer: nothing but the navbar sits above the art', async (page) => {
    const probe = await page.evaluate(() => {
        const ids = ['info-button', 'character-search-input', 'skin-browse-btn'];
        const head = document.querySelector('.sdv-rail-head');
        const stage = document.querySelector('.sdv-stage');
        if (!head || !stage) return null;
        const headRect = head.getBoundingClientRect();
        const members = ids.map((id) => {
            const el = document.getElementById(id);
            return { id, inHead: !!el && head.contains(el) };
        });
        return {
            missing: members.filter((m) => !document.getElementById(m.id)).map((m) => m.id),
            strayed: members.filter((m) => !m.inHead).map((m) => m.id),
            topbars: document.querySelectorAll('.sdv-topbar').length,
            stageTop: stage.getBoundingClientRect().top,
            headTop: headRect.top,
        };
    });
    expect(probe, 'skin-detail-viewer console missing').not.toBeNull();
    expect(probe.missing, 'the rail head lost one of the controls the top bar used to hold').toEqual([]);
    expect(probe.strayed, 'every 함순이 control belongs inside .sdv-rail-head').toEqual([]);
    expect(probe.topbars, 'the page-level top bar was deleted — do not bring the band back').toBe(0);
    // Both panes start at the same y, right under the sticky navbar (measured 64px).
    expect(probe.stageTop, 'a band crept in above the art').toBeLessThanOrEqual(72);
    expect(Math.abs(probe.stageTop - probe.headTop), 'rail and stage must start on the same line').toBeLessThan(2);
});

// .sdv-voice is position: sticky, which ALWAYS forms a stacking context, so the collapse handle's z-index
// cannot lift it above the stage: hit-test it.
// A skin must be on the stage, or the element that buries the handle never renders and this cannot fail.
// Laptop height on purpose: the handle and the 일러 column can only collide below ~1020px.
const skinDeepLink = (() => {
    const index = JSON.parse(readFileSync(
        new URL('../../public/data/skin/skin_voiceline_index.json', import.meta.url), 'utf8'));
    for (const [character, entry] of Object.entries(index.characters || {})) {
        const skin = entry?.skins?.[0]?.name;
        if (!skin || /[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]/.test(character)) continue;
        return `${pathFor('skin-detail-viewer')}?${new URLSearchParams({ character, skin })}`;
    }
    throw new Error('css-invariants: no skin fixture available');
})();

test('skin-detail-viewer: the drawer handle is hittable and clear of the 일러 column', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(skinDeepLink, { waitUntil: 'load' });
    // The burial only exists once the art is really on the stage.
    await expect(page.locator('#loading-skeleton')).toBeHidden();
    await expect(page.locator('.sdv-art-view')).toBeVisible();

    const probe = await page.evaluate(() => {
        const toggle = document.querySelector('.sdv-voice-toggle');
        const assets = document.querySelector('.sdv-assets');
        if (!toggle || !assets) return null;
        const t = toggle.getBoundingClientRect();
        const a = assets.getBoundingClientRect();
        const at = document.elementFromPoint(t.x + t.width / 2, t.y + t.height / 2);
        return {
            // `contains` because the hit lands on the chevron <i>, not the button.
            hitsToggle: !!at && toggle.contains(at),
            hitTag: at ? `${at.tagName}.${at.className}` : null,
            assetsShown: a.height > 0,
            gap: Math.round(t.top - a.bottom),
        };
    });
    expect(probe, 'skin-detail-viewer console missing').not.toBeNull();
    expect(probe.hitsToggle,
        `the 대사 collapse handle is buried under ${probe.hitTag} — check stacking contexts, not rects`).toBe(true);
    expect(probe.assetsShown, 'no 일러 column on the stage — the fixture selected no skin, so this test proves nothing').toBe(true);
    expect(probe.gap, 'the 일러 column and the drawer handle are touching again').toBeGreaterThanOrEqual(8);
});

checkLight(HOME, 'chip canonical: rectangular + accent-blue active fill', async (page) => {
    const radius = await probeStyle(page, 'chip', 'border-radius');
    expect(radius, `chip must be rectangular, got: ${radius}`).not.toMatch(/9999?px|1\.25rem|50%/);
    const activeBg = await probeStyle(page, 'chip active', 'background-color');
    const accentBlue = await page.evaluate(() => {
        const el = document.createElement('div');
        el.style.backgroundColor = 'var(--accent-blue)';
        document.body.appendChild(el);
        const value = getComputedStyle(el).backgroundColor;
        el.remove();
        return value;
    });
    expect(activeBg, `chip.active must fill accent-blue, got: ${activeBg}`).toBe(accentBlue);
});

check(HOME, 'filter-bar canonical: flex row that wraps', async (page) => {
    expect(await probeStyle(page, 'filter-bar', 'display')).toBe('flex');
    expect(await probeStyle(page, 'filter-bar', 'flex-wrap')).toBe('wrap');
});

test('chip rarity bridge: a real UR chip fills with the tier colour (shipgirl-stats)', async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem('theme', 'light'); });
    await page.goto(pathFor('shipgirl-stats'), { waitUntil: 'load' });
    await page.waitForSelector('.chip.chip--rarity.rarity-UR', { timeout: 15_000 });
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
    const chipBg = await page.evaluate(() => {
        const el = document.querySelector('.chip.chip--rarity.rarity-UR');
        if (!el) return null;
        el.classList.add('active');
        const v = getComputedStyle(el).backgroundColor;
        el.classList.remove('active');
        return v;
    });
    expect(chipBg, 'no .chip.chip--rarity.rarity-UR on shipgirl-stats').not.toBeNull();
    const urToken = await resolveColor(page, 'var(--rarity-ur)');
    expect(chipBg, `UR chip.active must fill --rarity-ur, got: ${chipBg}`).toBe(urToken);
});

checkLight(pathFor('secretary-story'), 'chip rarity bridge: delivered to secretary-story (newly opted into rarity.css)', async (page) => {
    const ssrBg = await probeStyle(page, 'chip chip--rarity rarity-SSR active', 'background-color');
    const ssrToken = await resolveColor(page, 'var(--rarity-ssr)');
    expect(ssrBg, `bridge must resolve --rarity-ssr on secretary-story, got: ${ssrBg}`).toBe(ssrToken);
});

checkLight(HOME, 'chip rarity bridge: stays opt-in — no rarity leak without rarity.css (homepage)', async (page) => {
    // homepage does not import rarity.css
    const leakedBg = await probeStyle(page, 'chip chip--rarity rarity-UR active', 'background-color');
    const accentBlue = await resolveColor(page, 'var(--accent-blue)');
    // --r is undefined here, so --chip-accent is invalid → .chip.active falls back to --accent-blue.
    expect(leakedBg, `no rarity.css → must fall back to accent-blue, got: ${leakedBg}`).toBe(accentBlue);
});

check(HOME, 'drawer: canonical .drawer shell is delivered globally (homepage)', async (page) => {
    expect(await probeStyle(page, 'drawer', 'position')).toBe('fixed');
    expect(await probeStyle(page, 'drawer', 'zIndex')).toBe('998');
    expect(await probeStyle(page, 'drawer-backdrop', 'zIndex')).toBe('997');
});

check(HOME, 'drawer: --z-drawer token resolves on the page (homepage)', async (page) => {
    expect((await bodyVar(page, '--z-drawer'))).toBe('998');
    expect((await bodyVar(page, '--z-drawer-backdrop'))).toBe('997');
});

check(pathFor('equip-viewer'), 'drawer: a real consumer adopts the canonical class (equip-viewer)', async (page) => {
    await page.waitForSelector('#detailPanel', { timeout: 15_000 });
    const probe = await page.evaluate(() => {
        const el = document.getElementById('detailPanel');
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { hasClass: el.classList.contains('drawer'), position: cs.position, zIndex: cs.zIndex };
    });
    expect(probe, 'no #detailPanel on equip-viewer').not.toBeNull();
    expect(probe.hasClass, 'panel must carry the canonical drawer class').toBe(true);
    expect(probe.position).toBe('fixed');
    expect(probe.zIndex).toBe('998');
});

check(pathFor('shipgirl-tracker'), 'drawer: tracker detail panel uses the canonical drawer', async (page) => {
    await page.waitForSelector('#tk-panel', { timeout: 15_000 });
    const probe = await page.evaluate(() => {
        const el = document.getElementById('tk-panel');
        const cs = getComputedStyle(el);
        return { hasClass: el.classList.contains('drawer'), zIndex: cs.zIndex };
    });
    expect(probe.hasClass, 'tracker panel must carry the canonical class').toBe(true);
    expect(probe.zIndex).toBe('998');
});

check(pathFor('equip-upgrade'), 'modal: equip-upgrade matModal sits on the --z-modal token (was hardcoded 1100)', async (page) => {
    expect(await probeStyle(page, 'mat-modal-overlay', 'zIndex')).toBe('2000');
});

check(pathFor('shipgirl-info'), 'tabs fold: shipgirl-info view-toggle adopts the canonical .btn segmented control', async (page) => {
    await page.waitForSelector('#gridViewBtn', { timeout: 15_000 });
    const probe = await page.evaluate(() => {
        const grid = document.getElementById('gridViewBtn');
        const list = document.getElementById('listViewBtn');
        const wrap = document.querySelector('.view-toggle');
        return {
            btn: grid.classList.contains('btn'),
            listBtn: list.classList.contains('btn'),
            group: wrap.classList.contains('btn-group'),
            active: document.querySelectorAll('.view-toggle .is-active').length,
        };
    });
    expect(probe.btn, 'view-toggle button must carry .btn').toBe(true);
    expect(probe.listBtn, 'list view-toggle button must carry .btn').toBe(true);
    expect(probe.group, 'wrapper must carry .btn-group').toBe(true);
    expect(probe.active).toBe(1);
});

// The values are theme-invariant, so this holds in the default (dark) theme too.
check(pathFor('shipgirl-info'), '4a: overlay ladder tokens resolve to their literal on shipgirl-info', async (page) => {
    const v = async (expr) => (await resolveColor(page, expr)).replace(/\b0(\.\d)/g, '$1');
    expect(await v('var(--overlay-40)')).toBe('rgba(0, 0, 0, .4)');
    expect(await v('var(--overlay-60)')).toBe('rgba(0, 0, 0, .6)');
    expect(await v('var(--overlay-06)')).toBe('rgba(0, 0, 0, .06)');
    expect(await v('var(--overlay-intense)')).toBe('rgba(0, 0, 0, .7)');
});

for (const sub of ['island/', 'expression-viewer', 'sim-weapon']) {
    check(pathFor(sub), `4a: overlay/highlight ladder resolves cleanly on ${sub}`, async (page) => {
        const v = async (e) => (await resolveColor(page, e)).replace(/\b0(\.\d)/g, '$1');
        expect(await v('var(--overlay-40)')).toBe('rgba(0, 0, 0, .4)');
        expect(await v('var(--highlight-85)')).toBe('rgba(255, 255, 255, .85)');
    });
}

for (const [theme, rgb] of [['light', '0, 113, 235'], ['dark', '114, 137, 218']]) {
    check(HOME, `4b: --primary-alpha-25/40/50 resolve ${rgb} in ${theme}`, async (page) => {
        for (const stop of ['--primary-alpha-25', '--primary-alpha-40', '--primary-alpha-50']) {
            expect(await bodyVar(page, stop), stop).toContain(rgb);
        }
    }, theme);
}

check(HOME, '4b #3: .nav-links.active glow is blurple in dark', async (page) => {
    expect(await probeStyle(page, 'nav-links active', 'boxShadow')).toContain('114, 137, 218');
}, 'dark');

// Must match its sibling .global-search-item.active (var(--primary-alpha-30)).
checkLight(pathFor('shipgirl-stats'), '4b #9: .global-search-ship.active outline is electric-blue in light', async (page) => {
    expect(await probeStyle(page, 'global-search-ship active', 'outlineColor')).toContain('0, 113, 235');
});

check(pathFor('tb-story'), '4b #11: #back-to-tabs background is dark-glass in dark', async (page) => {
    const bg = await page.evaluate(() => {
        const el = document.createElement('div');
        el.id = 'back-to-tabs';
        document.body.appendChild(el);
        const v = getComputedStyle(el).backgroundColor;
        el.remove();
        return v;
    });
    expect(bg).toContain('0, 0, 0'); // rgba(0, 0, 0, 0.95)
}, 'dark');

for (const [theme, rgb] of [['light', '255, 255, 255'], ['dark', '0, 0, 0']]) {
    check(pathFor('expression-viewer'), `4b #12: .lightbox-modal background unchanged in ${theme}`, async (page) => {
        expect(await probeStyle(page, 'lightbox-modal', 'backgroundColor')).toContain(rgb);
    }, theme);
}

const readableColor = (page, selector) => page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    return {
        color: getComputedStyle(el).color,
        expected: getComputedStyle(document.body).getPropertyValue('--text-primary').trim(),
    };
}, selector);

for (const [label, selector] of [
    ['page title', '.page-header-title'],
    ['card name', '.boss-card-name'],
    ['drawer title', '#bossDetailTitle'],
    ['drawer stat value', '.boss-row-stats dd'],
]) {
    check(`${pathFor('boss-viewer')}?boss=wuzang`, `boss-viewer ${label} resolves --text-primary, not the UA default`, async (page) => {
        await page.waitForSelector('#bossDetailPanel.open');
        const got = await readableColor(page, selector);
        expect(got, `${selector} is missing`).not.toBeNull();
        expect(got.color, `${selector} fell back to the UA default`).not.toBe('rgb(0, 0, 0)');
        expect(got.expected, '--text-primary is unset on body').not.toBe('');
    });
}

// Each log line self-removes after 5s, so #visual-log is mostly empty, and `:empty` collapses its padding.
// Assert both directions, or hiding the log outright would pass.
test('visual-log: an empty log collapses, a filled one still renders (sim-weapon)', async ({ page }) => {
    await page.goto(pathFor('sim-weapon'), { waitUntil: 'load' });
    const probe = await page.evaluate(() => {
        const el = document.getElementById('visual-log');
        if (!el) return null;
        el.replaceChildren(); // drain the boot log line
        const empty = el.getBoundingClientRect();
        el.append(Object.assign(document.createElement('p'), { textContent: 'x' }));
        const filled = el.getBoundingClientRect();
        el.replaceChildren();
        return { emptyW: empty.width, emptyH: empty.height, filledW: filled.width, filledH: filled.height };
    });
    expect(probe, 'no #visual-log on sim-weapon').not.toBeNull();
    expect(probe.emptyH, 'an empty #visual-log must not paint a box').toBe(0);
    expect(probe.emptyW).toBe(0);
    expect(probe.filledH, 'a real log line must still render').toBeGreaterThan(0);
    expect(probe.filledW).toBeGreaterThan(0);
});

// One load per page and theme; every check above is still its own test. After a failure
// Playwright starts a fresh worker, so the rest of the group gets a newly loaded page.
for (const [name, { path, theme, checks }] of groups) {
    test.describe(name, () => {
        test.describe.configure({ mode: 'default' }); // keep the group in one worker
        let page;
        test.beforeAll(async ({ browser }) => {
            page = await browser.newPage();
            if (theme) await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
            await page.goto(path, { waitUntil: 'load' });
        });
        test.afterAll(() => page?.close());
        for (const { title, read } of checks) test(title, () => read(page));
    });
}
