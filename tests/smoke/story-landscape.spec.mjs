import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { PAGE_CATALOG } from '../../public/js/pages.catalog.js';

test.setTimeout(60_000);

const pagePath = (fragment) => {
    const p = PAGE_CATALOG.find(({ path }) => path.includes(fragment))?.path;
    if (!p) throw new Error(`story-landscape: ${fragment} missing from PAGE_CATALOG`);
    return p;
};
const EVENT_STORY = pagePath('event-story');
const LORA_STORY = pagePath('lora-story');

/** The first inline event line `pick` accepts; `pick` gets the line, its index and the whole script. */
const EVENTS = Object.values(JSON.parse(readFileSync(
    new URL('../../public/data/story-viewer/event_story_data.json', import.meta.url), 'utf8')));
function findLine(pick) {
    for (const ev of EVENTS) {
        if (ev?.route !== 'inline') continue;
        for (const mem of ev.memory_id || []) {
            const scripts = Array.isArray(mem?.story?.scripts) ? mem.story.scripts : [];
            const index = scripts.findIndex((l, i) => l && l.optionFlag === undefined && pick(l, i, scripts));
            if (index >= 0) return { eventId: String(ev.id), memoryId: String(mem.id), index };
        }
    }
    throw new Error('story-landscape: no fixture line');
}
const textLength = (l) => String(l.say ?? '').replace(/<.*?>/g, '').length;
const LONG = findLine((l) => textLength(l) >= 78 && textLength(l) <= 90 && !l.portrait);
const CHOICES = findLine((l, i) => i > 0 && l.say && l.options?.length >= 3);
const PLAIN = findLine((l, i, all) => i > 1 && l.say && !l.options && all[i + 1]?.say && all[i - 1]?.say);

const PHONE = { hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } };
const SMALL_PHONE = { width: 667, height: 331 };

async function openLine(page, { eventId, memoryId, index }) {
    await page.addInitScript(() => localStorage.setItem('storyReaderSettings', JSON.stringify({ v: 1, d: { reveal: 'instant' } })));
    await page.goto(`${EVENT_STORY}?eventid=${eventId}&story=${memoryId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#story-viewer-view')).toBeVisible();
    await page.evaluate((i) => { window.StoryViewer.scriptIndex = i; window.StoryViewer.renderScriptLine(); }, index);
}
const lineIndex = (page) => page.evaluate(() => window.StoryViewer.scriptIndex);
const rect = (page, sel) => page.locator(sel).evaluate((n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; });
async function expectPlayerFillsScreen(page) {
    const { width, height } = page.viewportSize();
    await expect(page.locator('.navbar')).toBeHidden();
    await expect.poll(async () => { const r = await rect(page, '#story-viewer-view'); return [r.top, r.left, Math.round(r.width), Math.round(r.height)]; })
        .toEqual([0, 0, width, height]);
}

test.describe('phone held sideways', () => {
    test.use(PHONE);

    test('the open story fills the screen; the list and an upright phone keep the navbar', async ({ page }) => {
        await openLine(page, PLAIN);
        await expectPlayerFillsScreen(page);
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(page.locator('.navbar')).toBeVisible();
        await page.setViewportSize(PHONE.viewport);
        await expectPlayerFillsScreen(page);
        await page.locator('#back-to-memory-selection').click();
        await expect(page.locator('#memory-selection-view')).toBeVisible();
        await expect(page.locator('.navbar')).toBeVisible();
    });

    for (const size of [PHONE.viewport, SMALL_PHONE]) {
        test(`${size.width}x${size.height}: band, choices and end card leave room for the art`, async ({ page }) => {
            await page.setViewportSize(size);
            await openLine(page, LONG);
            expect((await rect(page, '#dialogue-box')).height).toBeLessThan(size.height * 0.5);
            const toolbar = (await rect(page, '#settings-btn')).bottom;

            await page.evaluate(() => { const v = window.StoryViewer; v.scriptIndex = v.currentStoryScript.length - 1; v.renderScriptLine(); });
            const card = await rect(page, '#up-next');
            expect(card.top).toBeGreaterThanOrEqual(toolbar);
            expect(card.bottom).toBeLessThanOrEqual(size.height);

            await openLine(page, CHOICES);
            // Six is the most any story offers.
            await page.evaluate(() => { const box = document.getElementById('options-box'); while (box.children.length < 6) box.append(box.firstElementChild.cloneNode(true)); });
            const box = await rect(page, '#options-box');
            expect(box.top).toBeGreaterThanOrEqual(toolbar);
            expect(box.bottom).toBeLessThanOrEqual((await rect(page, '#dialogue-text')).top);
        });
    }

    test('without the Fullscreen API (iPhone) the button is gone here and still hides the navbar upright', async ({ page }) => {
        await page.addInitScript(() => {
            delete Element.prototype.requestFullscreen;
            Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => undefined });
        });
        await openLine(page, PLAIN);
        await expect(page.locator('#fullscreen-btn')).toBeHidden();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('#fullscreen-btn').click();
        await expectPlayerFillsScreen(page);
        await page.locator('#fullscreen-btn').click();
        await expect(page.locator('.navbar')).toBeVisible();
    });
});

test('a short desktop window keeps its navbar', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 450 });
    await openLine(page, PLAIN);
    await expect(page.locator('.navbar')).toBeVisible();
});

test('full screen: keys and auto-play still work, the script opens on top, leaving ends it', async ({ page }) => {
    await openLine(page, PLAIN);
    await page.locator('#fullscreen-btn').click();
    await expectPlayerFillsScreen(page);
    await expect(page.locator('#fullscreen-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);

    await page.keyboard.press('ArrowRight');
    await expect.poll(() => lineIndex(page)).toBeGreaterThan(PLAIN.index);
    await page.keyboard.press('KeyA');
    await expect(page.locator('#dialogue-box')).toHaveClass(/is-counting/);
    await page.keyboard.press('KeyA');

    await page.locator('#view-script-btn').click();
    await expect(page.locator('#script-modal-overlay .modal-content')).toBeVisible();
    expect(await page.evaluate(() => {
        const r = document.querySelector('#script-modal-overlay .modal-content').getBoundingClientRect();
        return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('#script-modal-overlay');
    })).toBe(true);
    await page.locator('#close-modal-btn').click();

    await page.locator('#back-to-memory-selection').click();
    await expect(page.locator('.navbar')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBe(null);
});

test('F toggles full screen; leaving it from the browser resets the button', async ({ page }) => {
    await openLine(page, PLAIN);
    await page.keyboard.press('KeyF');
    await expectPlayerFillsScreen(page);
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.evaluate(() => document.exitFullscreen());
    await expect(page.locator('#fullscreen-btn')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.navbar')).toBeVisible();
});

test('a child page leaves full screen with its story', async ({ page }) => {
    await page.goto(LORA_STORY, { waitUntil: 'domcontentloaded' });
    await page.locator('.child-card:not(.polaroid-card)').first().click();
    await expect(page.locator('#dialogue-text')).not.toHaveText('');
    await page.locator('#fullscreen-btn').click();
    await expectPlayerFillsScreen(page);
    await page.locator('#back-to-tabs').click();
    await expect(page.locator('.navbar')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBe(null);
});

test('a 360 px phone fits every toolbar button', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openLine(page, PLAIN);
    await page.evaluate(() => { document.getElementById('audio-player-container').classList.remove('hidden'); document.getElementById('read-mark').classList.remove('hidden'); });
    expect((await rect(page, '#fullscreen-btn')).right).toBeLessThanOrEqual(360);
    expect((await rect(page, '#audio-player-container')).left).toBeGreaterThanOrEqual((await rect(page, '#read-mark')).right);
});

test('a tap on the left third finishes the line but never leaves an open choice', async ({ page }) => {
    await openLine(page, CHOICES);
    await page.evaluate(() => { const v = window.StoryViewer; v.applyReaderSettings({ ...v.settings, reveal: 'type', cps: 10 }); v.renderScriptLine(); });
    const box = await page.locator('#viewer-container').boundingBox();
    const tap = () => page.mouse.click(box.x + box.width * 0.05, box.y + box.height * 0.4);
    expect(await page.evaluate(() => window.StoryViewer.typewriter.isTyping())).toBe(true);
    await tap();
    expect(await page.evaluate(() => window.StoryViewer.typewriter.isTyping())).toBe(false);
    await tap();
    expect(await lineIndex(page)).toBe(CHOICES.index);
});

test('leaving while a story loads does not bring it back', async ({ page }) => {
    let release;
    const held = new Promise((r) => { release = r; });
    await page.route('**/data/skin/painting_frames.json', async (r) => { await held; await r.continue(); });
    await page.goto(`${EVENT_STORY}?eventid=${PLAIN.eventId}`, { waitUntil: 'domcontentloaded' });
    const asked = page.waitForRequest('**/data/skin/painting_frames.json');
    await page.locator(`#memory-grid .grid-card[data-id="${PLAIN.memoryId}"]`).click();
    await asked;
    await page.locator('#back-to-event-selection').click();
    await expect(page.locator('#event-selection-view')).toBeVisible();
    const loaded = page.waitForResponse('**/data/skin/painting_frames.json');
    release();
    await (await loaded).finished();
    await page.waitForTimeout(500);
    await expect(page.locator('#event-selection-view')).toBeVisible();
    await expect(page.locator('#story-viewer-view')).toBeHidden();
});
