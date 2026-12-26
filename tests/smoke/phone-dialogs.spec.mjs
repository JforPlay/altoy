import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 390, height: 600 } });

// Desktop Chromium has no toolbars, so this only sees a dialog, or a page that does not scroll, that is too tall by itself.
for (const [path, ready, button, dialog] of [
    ['shipgirl/shipgirl-info/', '.shipgirl-card', '#info-button', '.info-popup-content'],
    ['shipgirl/shipgirl-info/', '.shipgirl-card', '#mapBrowserBtn', '.map-browser-modal-content'],
    ['shipgirl/shipgirl-info/', '.shipgirl-card', '#skillSearchBtn', '.skill-search-modal-content'],
    ['shipgirl/shipgirl-info/', '.shipgirl-card', '#buildTimerBtn', '#buildTimerModal .c-modal-dialog'],
    ['skin/skin-detail-viewer/', '#skin-browse-btn', '#skin-browse-btn', '#skin-search-modal .c-modal-dialog'],
    ['shipgirl/shipgirl-birthday/', '.sidebar-toggle', '.sidebar-toggle', '#upcomingPanel'],
    ['simulators/fleet-sim/', '.ship-card-add', '.ship-card[data-slot="0"] .ship-card-add', '#shipPickerModal .c-modal-dialog'],
    ['story-viewer/world-file/', '.gallery-item', '.gallery-item', '#main-container'],
]) {
    test(`${dialog} fits a phone screen`, async ({ page }) => {
        await page.goto(path);
        await expect(page.locator(ready).first()).toBeVisible();
        await expect(async () => {
            // The button is there before its listener. Once the dialog is open it covers the button.
            if (!await page.locator(dialog).isVisible()) await page.locator(button).click({ timeout: 1000 });
            expect(await page.locator(dialog).isVisible()).toBe(true);
        }).toPass();
        await expect.poll(() => page.locator(dialog).evaluate((el) => {
            const { top, bottom } = el.getBoundingClientRect();
            return top >= 0 && bottom <= innerHeight;
        })).toBe(true);
    });
}

test('the ship picker can be scrolled to its ships on a phone on its side', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 340 });
    await page.goto('simulators/fleet-sim/');
    const ship = page.locator('#ship-picker-grid .picker-item').nth(20);
    await expect(async () => {
        if (!await ship.isVisible()) await page.locator('.ship-card[data-slot="0"] .ship-card-add').click({ timeout: 1000 });
        expect(await ship.isVisible()).toBe(true);
    }).toPass();
    await ship.scrollIntoViewIfNeeded();
    await expect.poll(() => ship.evaluate((el) => {
        const { top, bottom, left, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + width / 2, top + height / 2)) && top >= 0 && bottom <= innerHeight;
    })).toBe(true);
});
