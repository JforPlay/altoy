import {
    throttle,
    setupScrollToTop,
    getStorageItem,
    setStorageItem,
    getUrlParam,
    lockBodyScroll,
    unlockBodyScroll,
    showToast,
} from './utils.js';

// altoy:sync:beta: '' / unset = default (on), 'off' = this device opted out with ?sync=off, 'on' = ?sync=on.
const DEFAULT_SYNC_ENABLED = true;

const syncParam = getUrlParam('sync');
if (syncParam === '1' || syncParam === 'on') setStorageItem('altoy:sync:beta', 'on');
if (syncParam === '0' || syncParam === 'off') setStorageItem('altoy:sync:beta', 'off');

const syncPref = getStorageItem('altoy:sync:beta', '');
const SYNC_UI_ENABLED =
    syncPref === 'on' ? true :
    syncPref === 'off' ? false :
    DEFAULT_SYNC_ENABLED;

let syncUiPromise = null;
let syncImportFailures = 0;

// Key strings repeat STORAGE_KEYS in sync/drive-sync.config.js on purpose: importing that module would put a
// sync request in every route's boot. drive-sync.ui.js#setIconState owns the icon once mounted.
function idleSyncGlyph() {
    if (getStorageItem('altoy:sync:everSignedIn', '') !== '1') return 'cloud';
    return getStorageItem('altoy:sync:localDirty', '') === '1' ? 'cloud_upload' : 'cloud_done';
}

function setSyncLauncherState(trigger, state) {
    const glyph = trigger.querySelector('.material-symbols-outlined');
    trigger.classList.toggle('syncing', state === 'loading');
    trigger.disabled = state === 'loading';

    if (state === 'loading') {
        trigger.setAttribute('aria-busy', 'true');
        trigger.setAttribute('aria-label', 'Google Drive 동기화 불러오는 중');
        if (glyph) glyph.textContent = 'sync';
        return;
    }

    trigger.removeAttribute('aria-busy');
    if (state === 'error') {
        trigger.setAttribute('aria-label', 'Google Drive 동기화 로드 실패, 다시 시도');
        if (glyph) glyph.textContent = 'cloud_off';
        return;
    }

    trigger.setAttribute('aria-label', 'Google Drive 동기화');
    if (glyph) glyph.textContent = idleSyncGlyph();
}

function loadSyncUI() {
    if (!syncUiPromise) {
        const importPromise = syncImportFailures > 0
            ? import(`./sync/drive-sync.ui.js?retry=${syncImportFailures}`)
            : import('./sync/drive-sync.ui.js');
        syncUiPromise = importPromise.catch((error) => {
            syncUiPromise = null;
            syncImportFailures += 1;
            throw error;
        });
    }
    return syncUiPromise;
}

function setupDriveSyncLauncher() {
    const trigger = document.getElementById('sync-nav-icon');
    if (!trigger) return;
    if (!SYNC_UI_ENABLED) {
        trigger.remove();
        return;
    }

    setSyncLauncherState(trigger, 'idle');

    let activating = false;
    const activate = async () => {
        if (activating) return;
        activating = true;
        setSyncLauncherState(trigger, 'loading');
        try {
            const syncUI = await loadSyncUI();
            setSyncLauncherState(trigger, 'idle');
            if (!syncUI.mountSyncUI({ openOnMount: true })) {
                throw new Error('Drive sync trigger is unavailable.');
            }
            trigger.removeEventListener('click', activate);
        } catch (error) {
            setSyncLauncherState(trigger, 'error');
            showToast('Google Drive 동기화 기능을 불러오지 못했습니다. 다시 시도해 주세요.', 'error');
            console.warn('Drive sync UI failed to load:', error);
        } finally {
            activating = false;
        }
    };
    trigger.addEventListener('click', activate);
}

import { PAGE_CATALOG } from './pages.catalog.js';

const EXTERNAL_LINKS = {
    EXTERNAL_EQUIPMENT: 'https://gateisbug.github.io/alit/#/item',
    EXTERNAL_ARCA_AZUR: 'https://arca.live/b/azurlane',
    EXTERNAL_ARCA_MANJUU: 'https://arca.live/b/manjuugame',
    EXTERNAL_BUG_REPORT: 'https://arca.live/b/azurlane/148734027',
    EXTERNAL_GODROOKLYN: 'https://godrooklyn.tistory.com/',
    EXTERNAL_GITHUB: 'https://github.com/JforPlay/altoy',
};

const LINKS = {
    HOME: '',
    ...Object.fromEntries(PAGE_CATALOG.map(page => [page.key, page.path])),
    ...EXTERNAL_LINKS,
};

document.addEventListener('DOMContentLoaded', function () {
    setupDriveSyncLauncher();

    const savedTheme = getStorageItem('theme', 'dark');
    applyTheme(savedTheme);

    setupMobileMenu();
    setupThemeToggles();
    setupMegaMenuToggles();
    updateNavbarHeight();
    // Before the icon font loads, nav icons render as words and can wrap the bar taller, so measure
    // --navbar-height again once fonts settle.
    if (document.fonts?.ready) document.fonts.ready.then(updateNavbarHeight);

    const navbar = document.querySelector('.navbar');
    if (navbar) {
        const handleNavbarScroll = throttle(() => {
            navbar.classList.toggle('scrolled', window.scrollY > 50);
        }, 100);
        window.addEventListener('scroll', handleNavbarScroll, { passive: true });
    }

    setupScrollToTop();
    setupInfoPopups();
    setupTooltipToggles();
});

function applyTheme(theme) {
    document.body.classList.toggle('dark-mode', theme === 'dark');

    const navbar = document.querySelector('.navbar');
    if (navbar) {
        navbar.classList.toggle('navbar-light', theme !== 'dark');
    }

    document.querySelectorAll('.theme-toggle').forEach(toggle => {
        const sunIcon = toggle.querySelector('.theme-icon-sun');
        const moonIcon = toggle.querySelector('.theme-icon-moon');

        if (sunIcon) sunIcon.classList.toggle('theme-icon-hidden', theme !== 'dark');
        if (moonIcon) moonIcon.classList.toggle('theme-icon-hidden', theme === 'dark');
    });
}

function setupThemeToggles() {
    document.querySelectorAll('.theme-toggle').forEach(toggle => {
        toggle.addEventListener('click', () => {
            const newTheme = document.body.classList.contains('dark-mode') ? 'light' : 'dark';
            setStorageItem('theme', newTheme);
            applyTheme(newTheme);
        });
    });
}

function setupMegaMenuToggles() {
    const megaDropdowns = document.querySelectorAll('.mega-dropdown');
    const menuIcon = document.querySelector('.menu-icon');
    // The stylesheet decides when the menu folds.
    const isFolded = () => !!menuIcon && getComputedStyle(menuIcon).display !== 'none';

    megaDropdowns.forEach(dropdown => {
        const toggleLink = dropdown.querySelector('.nav-links');

        toggleLink?.addEventListener('click', (event) => {
            if (isFolded()) {
                event.preventDefault();

                const isActive = dropdown.classList.contains('active');

                megaDropdowns.forEach(d => d.classList.remove('active'));

                if (!isActive) {
                    dropdown.classList.add('active');
                }
            }
        });
    });

    document.addEventListener('click', (event) => {
        if (isFolded() && !event.target.closest('.nav-menu')) {
            megaDropdowns.forEach(d => d.classList.remove('active'));
        }
    });
}

function setupMobileMenu() {
    const menuIcon = document.querySelector('.menu-icon');
    const navMenu = document.querySelector('.nav-menu');
    if (menuIcon && navMenu) {
        menuIcon.addEventListener('click', () => {
            navMenu.classList.toggle('active');
            menuIcon.classList.toggle('active');
        });
    }
}

function updateNavbarHeight() {
    const navbar = document.querySelector('.navbar');
    if (navbar) {
        const navbarHeight = navbar.offsetHeight;
        document.documentElement.style.setProperty('--navbar-height', `${navbarHeight}px`);
    }
}

/** Info popups use `.visible` instead of `.active`, so they cannot go through `setupModal`. */
function setupInfoPopups() {
    const infoButtons = document.querySelectorAll('.info-button, #info-button');
    const infoPopups = document.querySelectorAll('.info-popup, #info-popup');
    if (!infoButtons.length || !infoPopups.length) return;

    const pairs = [];
    infoButtons.forEach((infoButton, index) => {
        const infoPopup = infoPopups[index] || infoPopups[0];
        if (infoPopup) pairs.push({ button: infoButton, popup: infoPopup });
    });
    if (!pairs.length) return;

    const openPopup = (popup) => {
        if (popup.classList.contains('visible')) return;
        popup.classList.add('visible');
        popup.setAttribute('aria-hidden', 'false');
        lockBodyScroll();
        popup.querySelector('.close-popup-btn')?.focus();
    };

    const closePopup = (popup) => {
        if (!popup.classList.contains('visible')) return;
        popup.classList.remove('visible');
        popup.setAttribute('aria-hidden', 'true');
        unlockBodyScroll();
    };

    pairs.forEach(({ button, popup }) => {
        button.addEventListener('click', () => openPopup(popup));
        popup.querySelector('.close-popup-btn')?.addEventListener('click', () => closePopup(popup));
        popup.addEventListener('click', (e) => {
            if (e.target === popup) closePopup(popup);
        });
    });

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const visible = pairs.find(p => p.popup.classList.contains('visible'));
        if (visible) closePopup(visible.popup);
    });
}

let tooltipGlobalListenersBound = false;

function closeVisibleTooltips() {
    document.querySelectorAll('.info-tooltip.visible').forEach(tooltip => {
        tooltip.classList.remove('visible');
    });
}

function setupTooltipToggles() {
    const tooltipButtons = document.querySelectorAll('.tooltip-toggle-button');

    tooltipButtons.forEach(button => {
        if (button.dataset.tooltipToggleBound === 'true') return;

        const targetId = button.getAttribute('data-tooltip-target');
        if (!targetId) return;

        const tooltip = document.getElementById(targetId);
        if (!tooltip) return;

        button.addEventListener('click', (e) => {
            e.stopPropagation();

            document.querySelectorAll('.info-tooltip.visible').forEach(otherTooltip => {
                if (otherTooltip !== tooltip) otherTooltip.classList.remove('visible');
            });

            tooltip.classList.toggle('visible');
        });

        button.dataset.tooltipToggleBound = 'true';
    });

    if (tooltipGlobalListenersBound) return;

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.tooltip-toggle-button') && !e.target.closest('.info-tooltip')) {
            closeVisibleTooltips();
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeVisibleTooltips();
        }
    });

    tooltipGlobalListenersBound = true;
}

let resizeTimer;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(updateNavbarHeight, 100);
});

export {
    getStorageItem,
    setStorageItem,
    LINKS,
    applyTheme,
    setupThemeToggles,
    setupMegaMenuToggles,
    setupMobileMenu,
    updateNavbarHeight,
    setupInfoPopups,
    setupTooltipToggles
};
