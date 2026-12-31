import { fetchJSONWithCache, purgeOldCache } from './cache.db.js';
import { syncedStorage } from './synced-storage.js';

const DATA_VERSION = '2.0.8';

/** Progress only: UI preferences and buildSimulatorStats are left out on purpose. */
const SYNCED_KEYS = new Set([
    'shipgirlTrackerProgress',
    'shipgirlTrackerSelectedGoal',
    'researchTrackerPinned',
    'shipgirlInvestment',
    'shipgirlTrackerLists',

    'secretaryStoryCompletion',

    'storyReadLog',

    'skinCollection',

    'island-restaurant-rank',
    'island-restaurant-events',
    'island-restaurant-shipgirl1',
    'island-restaurant-shipgirl2',

    'island-restaurant-planner-plan-v2',
    'island-restaurant-planner-presets-v2',

    'island-season-quantities',
    'island-season-owned-points',

    'island-tech-completion',

    'fleetSimSaves',

    'bgm-misc-player',

    'recapPicks',
]);

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

/** Runs `delay` ms after the first call, with that call's arguments; calls in between are dropped. */
function throttle(func, delay) {
    let timeout = null;
    return function(...args) {
        if (timeout) return;
        timeout = setTimeout(() => {
            func.apply(this, args);
            timeout = null;
        }, delay);
    };
}

function getBasePath() {
    const path = window.location.pathname;
    if (path.startsWith('/altoy')) {
        return '/altoy';
    }
    return '';
}

function resolveUrl(url) {
    if (!url.startsWith('http') && !url.startsWith('/')) {
        return `${getBasePath()}/${url}`;
    }
    return url;
}

function shipgirlInfoUrl(name, gid) {
    return resolveUrl(`shipgirl/shipgirl-info/?ship=${encodeURIComponent(name)}${gid != null ? `&gid=${encodeURIComponent(gid)}` : ''}`);
}

async function fetchJSON(url) {
    let finalUrl = url;
    if (!url.startsWith('http') && !url.startsWith('/')) {
        finalUrl = `${getBasePath()}/${url}`;
    }
    const response = await fetch(finalUrl);
    if (!response.ok) {
        throw new Error(`Failed to fetch ${finalUrl}: ${response.statusText}`);
    }
    return response.json();
}

function formatTime(deciseconds) {
    if (!deciseconds) return '0s';

    const totalSeconds = deciseconds / 10;
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = Math.floor(totalSeconds % 60);

    const parts = [];
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);

    return parts.join(' ');
}

function setupScrollToTop(buttonId = 'scroll-to-top') {
    const scrollToTopBtn = document.getElementById(buttonId);
    if (!scrollToTopBtn) return;

    const toggleButton = () => {
        if (window.scrollY > 300) {
            showElement(scrollToTopBtn, true);
        } else {
            hideElement(scrollToTopBtn, true);
        }
    };

    const scrollToTop = () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handler = (typeof throttle === 'function')
        ? throttle(toggleButton, 100)
        : toggleButton;

    window.addEventListener('scroll', handler, { passive: true });
    scrollToTopBtn.addEventListener('click', scrollToTop);
    toggleButton();
}

const IMG_FALLBACKS = {
    DEFAULT: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27100%27 height=%27100%27%3E%3Crect fill=%27%23ddd%27 width=%27100%27 height=%27100%27/%3E%3Ctext x=%2750%25%27 y=%2750%25%27 text-anchor=%27middle%27 dy=%27.3em%27 fill=%27%23999%27%3E?%3C/text%3E%3C/svg%3E",
    CARD: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27250%27 height=%27200%27%3E%3Crect fill=%27%23ddd%27 width=%27250%27 height=%27200%27/%3E%3Ctext x=%2750%25%27 y=%2750%25%27 text-anchor=%27middle%27 dy=%27.3em%27 fill=%27%23999%27%3E이미지 없음%3C/text%3E%3C/svg%3E",
    DETAIL: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27400%27 height=%27300%27%3E%3Crect fill=%27%23ddd%27 width=%27400%27 height=%27300%27/%3E%3Ctext x=%2750%25%27 y=%2750%25%27 text-anchor=%27middle%27 dy=%27.3em%27 fill=%27%23999%27%3E이미지 없음%3C/text%3E%3C/svg%3E"
};

/**
 * The CSP forbids inline `onerror=`: set `data-onfail` to one of these names, or `data-fallback` to a URL
 * (tried first).
 */
const IMG_ONFAIL_ACTIONS = {
    hide:          (img) => { img.style.display = 'none'; },
    'hide-parent': (img) => { if (img.parentElement) img.parentElement.style.display = 'none'; },
    dim:           (img) => { img.style.opacity = '0.3'; },
    invisible:     (img) => { img.style.visibility = 'hidden'; },
    'swap-fallback': (img) => {
        img.style.display = 'none';
        if (img.nextElementSibling) img.nextElementSibling.style.display = 'flex';
    },
};

function handleImgError(e) {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;

    const fallback = img.getAttribute('data-fallback');
    if (fallback) {
        img.removeAttribute('data-fallback');
        img.src = fallback;
        return;
    }

    const action = img.getAttribute('data-onfail');
    if (action && IMG_ONFAIL_ACTIONS[action]) {
        img.removeAttribute('data-onfail');
        IMG_ONFAIL_ACTIONS[action](img);
    }
}

function escapeHtmlAttr(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;');
}

/**
 * Options: className, title, eager (default lazy), fallback (URL), onFail ('hide' | 'hide-parent' | 'dim' |
 * 'invisible' | 'swap-fallback'; ignored when fallback is set).
 */
function createImg(src, alt = '', options = {}) {
    const { className = '', onFail = '', fallback = '', title = '', eager = false } = options;
    const loading = eager ? 'eager' : 'lazy';
    const classAttr = className ? ` class="${escapeHtmlAttr(className)}"` : '';
    const titleAttr = title ? ` title="${escapeHtmlAttr(title)}"` : '';

    let errorAttr = '';
    if (fallback) {
        errorAttr = ` data-fallback="${escapeHtmlAttr(fallback)}"`;
    } else if (onFail) {
        errorAttr = ` data-onfail="${escapeHtmlAttr(onFail)}"`;
    }

    return `<img src="${escapeHtmlAttr(src)}" alt="${escapeHtmlAttr(alt)}" loading="${loading}"${classAttr}${titleAttr}${errorAttr}>`;
}

/** Options: className, eager (default lazy), fallback (URL), onError (replaces fallback). */
function createImgElement(src, alt = '', options = {}) {
    const { className = '', eager = false, onError = null, fallback = '' } = options;
    const img = new Image();
    img.src = src;
    img.alt = alt;
    img.loading = eager ? 'eager' : 'lazy';
    if (className) img.className = className;
    if (onError) {
        img.onerror = onError;
    } else if (fallback) {
        // Detach first, or a fallback that also fails loops. Comparing `img.src` with the fallback does not
        // work: it returns the resolved absolute URL.
        img.onerror = () => {
            img.onerror = null;
            img.src = fallback;
        };
    }
    return img;
}

function createIcon(className, { ariaHidden = true } = {}) {
    const icon = document.createElement('i');
    icon.className = className;
    if (ariaHidden) icon.setAttribute('aria-hidden', 'true');
    return icon;
}

function createMaterialIcon(name, { ariaHidden = true, className = '' } = {}) {
    const span = document.createElement('span');
    span.className = className
        ? `material-symbols-outlined ${className}`
        : 'material-symbols-outlined';
    if (ariaHidden) span.setAttribute('aria-hidden', 'true');
    span.textContent = name;
    return span;
}

function createGemIconImg() {
    const img = document.createElement('img');
    img.src = resolveUrl('assets/icon/60px-Ruby.webp');
    img.className = 'gem-icon';
    img.alt = 'Gem';
    return img;
}

export const DATA_FOR_TOY_BASE = 'https://raw.githubusercontent.com/JforPlay/data_for_toy/main';

export const DATA_FOR_TOY_MISC_BASE = 'https://raw.githubusercontent.com/JforPlay/data_for_toy_misc/main';

export function dataForToyUrl(path) {
    return `${DATA_FOR_TOY_BASE}/${String(path).replace(/^\/+/, '')}`;
}

export function shipIconUrl(shipyardUrl) {
    return (shipyardUrl || '').replace('/skin_shipyard/', '/skin_icon/');
}

/**
 * ref: a bare item id (18002, folder from `domain`: 'props' | 'equips' | 'islandprops') or a config icon path
 * (`Props/18002`, `Equips/85120`). Returns '' for an empty ref.
 */
function getItemIconUrl(ref, domain = 'props') {
    if (ref === null || ref === undefined || ref === '') return '';
    const s = String(ref);
    const m = s.match(/^([A-Za-z]+)\/(.+)$/);
    if (m) {
        return `${DATA_FOR_TOY_BASE}/${m[1].toLowerCase()}/${m[2]}.webp`;
    }
    return `${DATA_FOR_TOY_BASE}/${domain}/${s}.webp`;
}

export const RARITY_ORDER = { UR: 0, SSR: 1, SR: 2, R: 3, N: 4 };

export const RARITY_TIERS_DESC = ['UR', 'SSR', 'SR', 'R', 'N'];

/**
 * Derived from the data on purpose, so a new KR theme shows up on its own. Base skins carry no theme: callers
 * add their own '기본' entry.
 */
export function getSkinThemes(skins) {
    const themes = new Set();
    for (const skin of skins) {
        const theme = skin['스킨 타입 - 한글'];
        if (theme) themes.add(theme);
    }
    return [...themes].sort((a, b) => a.localeCompare(b, 'ko'));
}

export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[char]));
}

export function sanitizeClassToken(value) {
    return String(value ?? '').replace(/[^a-z0-9_-]/gi, '');
}

function getStorageItem(key, defaultValue) {
    try {
        return localStorage.getItem(key) || defaultValue;
    } catch (e) {
        console.warn('localStorage unavailable:', e);
        return defaultValue;
    }
}

function setStorageItem(key, value) {
    try {
        localStorage.setItem(key, value);
        if (SYNCED_KEYS.has(key)) {
            // Repeats STORAGE_KEYS in drive-sync.config.js: the sync module imports this one, so it cannot be
            // imported here.
            localStorage.setItem('altoy:sync:localDirty', '1');
            localStorage.setItem('altoy:sync:localDirtyAt', String(Date.now()));
        }
    } catch (e) {
        console.warn('localStorage unavailable:', e);
    }
}

/**
 * Order matters: longer patterns first. A lone `I` is left alone, and any V or X in a Latin name changes too,
 * so normalize both sides.
 */
function normalizeRomanNumerals(str) {
    if (!str) return str;
    return str
        .replace(/VIII/g, 'Ⅷ')
        .replace(/VII/g, 'Ⅶ')
        .replace(/VI/g, 'Ⅵ')
        .replace(/III/g, 'Ⅲ')
        .replace(/II/g, 'Ⅱ')
        .replace(/IV/g, 'Ⅳ')
        .replace(/IX/g, 'Ⅸ')
        .replace(/X/g, 'Ⅹ')
        .replace(/V/g, 'Ⅴ')
        .trim();
}

function getUrlParam(key, defaultValue = null) {
    const params = new URLSearchParams(window.location.search);
    return params.get(key) ?? defaultValue;
}

/**
 * An empty value (null / undefined / '') removes the key. Options: replace (default true; false pushes a
 * history entry), clear (start from no params). Drops the #hash.
 */
function setUrlParams(params, options = true) {
    const opts = typeof options === 'boolean' ? { replace: options } : options;
    const { replace = true, clear = false } = opts;
    const urlParams = clear ? new URLSearchParams() : new URLSearchParams(window.location.search);
    Object.entries(params).forEach(([key, value]) => {
        if (value === null || value === undefined || value === '') {
            urlParams.delete(key);
        } else {
            urlParams.set(key, value);
        }
    });
    const newUrl = `${window.location.pathname}${urlParams.toString() ? '?' + urlParams.toString() : ''}`;
    if (replace) {
        history.replaceState(null, '', newUrl);
    } else {
        history.pushState(null, '', newUrl);
    }
}

function showElement(element, addVisible = false) {
    const el = typeof element === 'string' ? document.getElementById(element) : element;
    if (!el) return;
    el.classList.remove('hidden');
    if (addVisible) el.classList.add('visible');
}

function hideElement(element, removeVisible = false) {
    const el = typeof element === 'string' ? document.getElementById(element) : element;
    if (!el) return;
    el.classList.add('hidden');
    if (removeVisible) el.classList.remove('visible');
}

function toggleElement(element, show) {
    const el = typeof element === 'string' ? document.getElementById(element) : element;
    if (!el) return;
    if (show === undefined) {
        el.classList.toggle('hidden');
    } else if (show) {
        el.classList.remove('hidden');
    } else {
        el.classList.add('hidden');
    }
}

// Ref-counted: stacked modals release the scroll lock only when ALL have closed. `activeModalIds` keeps a
// repeated open or close from being counted twice.
const _modalState = {
    lockCount: 0,
    bodyOverflowSnapshot: null,
    previousFocus: new Map(),
    activeModalIds: new Set(),
};

/** Exported so panels outside openModal (e.g. the equip detail aside) share the same lock count. */
function lockBodyScroll() {
    if (_modalState.lockCount === 0) {
        _modalState.bodyOverflowSnapshot = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
    }
    _modalState.lockCount++;
}

function unlockBodyScroll() {
    if (_modalState.lockCount === 0) return;
    _modalState.lockCount--;
    if (_modalState.lockCount === 0) {
        document.body.style.overflow = _modalState.bodyOverflowSnapshot ?? '';
        _modalState.bodyOverflowSnapshot = null;
    }
}

/**
 * Options: lockBody (true), setAriaHidden (true), focusFirst (false; focuses the first focusable element),
 * onOpen(modal).
 */
function openModal(modalId, options = {}) {
    const {
        lockBody = true,
        setAriaHidden = true,
        focusFirst = false,
        onOpen = null,
    } = options;
    const modal = document.getElementById(modalId);
    if (!modal) return;

    if (_modalState.activeModalIds.has(modalId)) {
        if (onOpen) onOpen(modal);
        return;
    }
    _modalState.activeModalIds.add(modalId);

    _modalState.previousFocus.set(modalId, document.activeElement);

    modal.style.display = 'flex';
    modal.classList.add('active');
    modal.classList.remove('hidden');
    if (setAriaHidden) modal.setAttribute('aria-hidden', 'false');

    if (lockBody) lockBodyScroll();

    if (focusFirst) {
        const focusable = modal.querySelector(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable) {
            // Defer until the modal is actually visible; some browsers no-op focus on display:none.
            requestAnimationFrame(() => focusable.focus());
        }
    }

    if (onOpen) onOpen(modal);
}

/**
 * Options: unlockBody (true), setAriaHidden (true), restoreFocus (false; back to the element focused at
 * open), onClose(modal; also runs when it was not open).
 */
function closeModal(modalId, options = {}) {
    const {
        unlockBody = true,
        setAriaHidden = true,
        restoreFocus = false,
        onClose = null,
    } = options;
    const modal = document.getElementById(modalId);
    if (!modal) return;

    if (!_modalState.activeModalIds.has(modalId)) {
        if (onClose) onClose(modal);
        return;
    }
    _modalState.activeModalIds.delete(modalId);

    // Move focus out BEFORE aria-hidden: browsers block aria-hidden on an ancestor of the focused element.
    const previous = _modalState.previousFocus.get(modalId);
    _modalState.previousFocus.delete(modalId);
    if (restoreFocus && previous?.isConnected) previous.focus();
    // Still inside when there was no opener to go back to (or it can't take focus, e.g. <body>).
    if (modal.contains(document.activeElement)) document.activeElement.blur();

    modal.style.display = 'none';
    modal.classList.remove('active');
    modal.classList.add('hidden');
    if (setAriaHidden) modal.setAttribute('aria-hidden', 'true');

    if (unlockBody) unlockBodyScroll();

    if (onClose) onClose(modal);
}

/**
 * setupModal options: closeButtonSelector ('.close-button, .modal-close'), closeOnBackdrop (true),
 * closeOnEscape (true); setAriaHidden, restoreFocus and onClose go to closeModal.
 */
/**
 * Repeat calls on one element are no-ops, or each would stack another Escape listener. Keyed on the element,
 * not the id, so a re-rendered modal is wired again.
 */
const setupModalRegistry = new WeakSet();

function setupModal(modalId, options = {}) {
    const {
        closeButtonSelector = '.close-button, .modal-close',
        closeOnBackdrop = true,
        closeOnEscape = true,
        setAriaHidden = true,
        restoreFocus = false,
        onClose = null,
    } = options;

    const modal = document.getElementById(modalId);
    if (!modal) return;
    if (setupModalRegistry.has(modal)) return;
    setupModalRegistry.add(modal);

    const doClose = () => closeModal(modalId, { setAriaHidden, restoreFocus, onClose });

    const closeButtons = modal.querySelectorAll(closeButtonSelector);
    closeButtons.forEach(btn => {
        btn.addEventListener('click', doClose);
    });

    if (closeOnBackdrop) {
        // Press AND release must land on the backdrop: a text-selection drag that ends on the dim area fires
        // `click` on the overlay and would close the modal.
        const isBackdrop = (node) =>
            node === modal || (node instanceof Element && node.classList.contains('modal-backdrop'));
        let pressedOnBackdrop = false;
        modal.addEventListener('mousedown', (e) => {
            pressedOnBackdrop = isBackdrop(e.target);
        });
        modal.addEventListener('mouseup', (e) => {
            if (pressedOnBackdrop && isBackdrop(e.target)) doClose();
            pressedOnBackdrop = false;
        });
    }

    if (closeOnEscape) {
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal.classList.contains('active')) {
                doClose();
            }
        });
    }
}

/**
 * items: replace later with the returned setItems
 * getLabel(item): default item.name
 * renderItem(item): returns the option element; if its class is not `.dropdown-option`, set optionSelector
 * filterItems(query, items): replaces the substring filter entirely
 * onSelect(item), onInputChange(query), emptyMessage ('결과 없음'), maxResults (50)
 * Enter picks the top match. Returns { setItems, open, close, dispose }, or null without input, dropdown or
 * onSelect.
 */
function setupDropdown(config) {
    const {
        input,
        dropdown,
        items = [],
        getLabel = (item) => item?.name ?? String(item ?? ''),
        renderItem,
        onSelect,
        onInputChange,
        emptyMessage = '결과 없음',
        optionSelector = '.dropdown-option',
        maxResults = 50,
        filterItems,
    } = config || {};

    if (!input || !dropdown || typeof onSelect !== 'function') return null;

    let currentItems = Array.isArray(items) ? items : [];

    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    if (dropdown.id) input.setAttribute('aria-controls', dropdown.id);
    input.setAttribute('aria-expanded', 'false');

    function defaultRenderItem(item) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dropdown-option';
        button.setAttribute('role', 'option');
        button.textContent = getLabel(item);
        return button;
    }

    const renderFn = typeof renderItem === 'function' ? renderItem : defaultRenderItem;

    function filter(query) {
        if (typeof filterItems === 'function') return filterItems(query, currentItems);
        const trimmed = String(query || '').trim().toLowerCase();
        if (!trimmed) return currentItems;
        return currentItems.filter(item => {
            const label = getLabel(item);
            return typeof label === 'string' && label.toLowerCase().includes(trimmed);
        });
    }

    function getOptions() {
        return [...dropdown.querySelectorAll(optionSelector)];
    }

    function render(filtered) {
        dropdown.replaceChildren();
        if (filtered.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'dropdown-empty';
            empty.textContent = emptyMessage;
            dropdown.appendChild(empty);
            return;
        }
        const fragment = document.createDocumentFragment();
        filtered.slice(0, maxResults).forEach((item) => {
            const el = renderFn(item);
            if (!(el instanceof HTMLElement)) return;
            el.addEventListener('click', () => {
                onSelect(item);
                close();
            });
            fragment.appendChild(el);
        });
        dropdown.appendChild(fragment);
    }

    function open() {
        dropdown.classList.add('open');
        input.setAttribute('aria-expanded', 'true');
    }

    function close() {
        dropdown.classList.remove('open');
        input.setAttribute('aria-expanded', 'false');
    }

    function onInput() {
        render(filter(input.value));
        open();
        if (typeof onInputChange === 'function') onInputChange(input.value);
    }

    /**
     * Render all current items before opening: a `setItems` that ran while the input still held the previous
     * selection filtered the new items down to nothing.
     */
    function onFocus() {
        render(currentItems);
        open();
    }

    function onInputKeydown(event) {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            open();
            getOptions()[0]?.focus();
        } else if (event.key === 'Enter') {
            const first = getOptions()[0];
            if (first) {
                event.preventDefault();
                first.click();
            }
        } else if (event.key === 'Escape') {
            close();
        }
    }

    function onDropdownKeydown(event) {
        const options = getOptions();
        const index = options.indexOf(document.activeElement);
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            options[Math.min(index + 1, options.length - 1)]?.focus();
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (index <= 0) input.focus();
            else options[index - 1]?.focus();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            close();
            input.focus();
        }
    }

    function onOutsideClick(event) {
        if (input.contains(event.target) || dropdown.contains(event.target)) return;
        close();
    }

    input.addEventListener('focus', onFocus);
    input.addEventListener('input', onInput);
    input.addEventListener('keydown', onInputKeydown);
    dropdown.addEventListener('keydown', onDropdownKeydown);
    document.addEventListener('click', onOutsideClick);

    render(currentItems);

    return {
        setItems(next) {
            currentItems = Array.isArray(next) ? next : [];
            render(filter(input.value));
        },
        open,
        close,
        dispose() {
            input.removeEventListener('focus', onFocus);
            input.removeEventListener('input', onInput);
            input.removeEventListener('keydown', onInputKeydown);
            dropdown.removeEventListener('keydown', onDropdownKeydown);
            document.removeEventListener('click', onOutsideClick);
        },
    };
}

/**
 * For clickable <div> cards, not real buttons or links. Options: role ('button'; null leaves it alone),
 * preventDefault (true; stops Space from scrolling the page).
 */
function makeKeyboardActivatable(element, onActivate, options = {}) {
    const { role = 'button', preventDefault = true } = options;
    if (!element) return;

    if (role) element.setAttribute('role', role);
    if (!element.hasAttribute('tabindex')) element.tabIndex = 0;

    const activate = (event) => {
        if (preventDefault) event.preventDefault();
        onActivate(event);
    };
    element.addEventListener('click', activate);
    element.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') activate(event);
    });
}

// 7.2.0 is the last release that ships this browser build; a newer one needs the .mjs file.
const FUSE_CDN_URL = 'https://cdn.jsdelivr.net/npm/fuse.js@7.2.0/dist/fuse.min.js';
const FUSE_INTEGRITY = 'sha384-fjX7DeaZ/XFhVUVbuJ4tJCCRWoC6LtyhHqvsNRsJBcfs1VksovPjnUUGM3+Ii9st';
let _fuseLoadPromise = null;

/** Resolves to the `Fuse` constructor, or null when the CDN load fails. */
function ensureFuse() {
    if (typeof Fuse !== 'undefined') return Promise.resolve(Fuse);
    if (_fuseLoadPromise) return _fuseLoadPromise;

    _fuseLoadPromise = new Promise((resolve) => {
        const finish = () => resolve(typeof Fuse !== 'undefined' ? Fuse : null);

        const script = document.createElement('script');
        script.src = FUSE_CDN_URL;
        script.integrity = FUSE_INTEGRITY;
        script.crossOrigin = 'anonymous';
        script.async = true;
        script.addEventListener('load', finish, { once: true });
        script.addEventListener('error', () => resolve(null), { once: true });
        document.head.appendChild(script);
    });

    return _fuseLoadPromise;
}

/**
 * Returns null until Fuse is loaded: `await ensureFuse()` first. `options` are Fuse options; `keys` is
 * required.
 */
function createSearchIndex(data, options = {}) {
    if (typeof Fuse === 'undefined') return null;

    const defaultOptions = {
        threshold: 0.3,
        includeScore: true,
        includeMatches: true,
        ignoreLocation: true,
        ...options
    };

    return new Fuse(data, defaultOptions);
}

/** type: 'info' | 'success' | 'error'. duration in ms; 0 keeps the toast until you remove the returned element. */
function showToast(message, type = 'info', duration = 3000) {
    let toastContainer = document.getElementById('global-toast-container');
    if (!toastContainer) {
        toastContainer = document.createElement('div');
        toastContainer.id = 'global-toast-container';
        toastContainer.className = 'global-toast-container';
        document.body.appendChild(toastContainer);
    }

    const toast = document.createElement('div');
    toast.className = `global-toast toast-${type}`;
    toast.textContent = message;

    const icon = document.createElement('i');
    icon.className = 'fas';
    if (type === 'success') icon.classList.add('fa-check-circle');
    else if (type === 'error') icon.classList.add('fa-exclamation-circle');
    else icon.classList.add('fa-info-circle');
    
    toast.prepend(icon);

    toastContainer.appendChild(toast);

    requestAnimationFrame(() => {
        toast.classList.add('show');
    });

    if (duration > 0) setTimeout(() => {
        toast.classList.remove('show');
        toast.addEventListener('transitionend', () => {
            toast.remove();
        });
    }, duration);
    return toast;
}

function setupFpsDisplay(fpsDisplay) {
    if (!fpsDisplay) return () => {};

    let lastTime = performance.now();
    let frameCount = 0;
    let fpsAnimId = null;

    const updateFPS = () => {
        const now = performance.now();
        frameCount++;
        if (now >= lastTime + 1000) {
            fpsDisplay.textContent = `FPS: ${Math.round((frameCount * 1000) / (now - lastTime))}`;
            frameCount = 0;
            lastTime = now;
        }
        fpsAnimId = requestAnimationFrame(updateFPS);
    };

    const start = () => {
        if (fpsAnimId) return;
        lastTime = performance.now();
        frameCount = 0;
        fpsAnimId = requestAnimationFrame(updateFPS);
    };

    const stop = () => {
        if (!fpsAnimId) return;
        cancelAnimationFrame(fpsAnimId);
        fpsAnimId = null;
    };

    const onVisibility = () => {
        if (document.hidden) stop();
        else start();
    };

    document.addEventListener('visibilitychange', onVisibility);

    start();
    return stop;
}

function sanitizeFilename(name, fallback = 'image') {
    if (!name) return fallback;
    const cleaned = String(name)
        .replace(/[\\/:*?"<>|]+/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100);
    return cleaned || fallback;
}

/** The CSP connect-src has no `data:`, so fetch() on a data URL is blocked. */
function dataUrlToBlob(dataUrl) {
    const [header, b64] = dataUrl.split(',');
    const mime = header.match(/data:([^;]+)/)?.[1] || 'application/octet-stream';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
}

/**
 * Large canvas `data:` URLs often show no long-press "Save Image" menu on mobile, so images are saved through
 * a Blob download. Takes blob:, data: and http(s) URLs; resolves false on failure.
 */
async function downloadImage(src, filename = 'image.png') {
    if (!src) return false;
    try {
        // The CSP blocks fetch() on a blob: URL, and its creator owns revocation.
        const isObjectUrl = src.startsWith('blob:');
        const url = isObjectUrl
            ? src
            : URL.createObjectURL(src.startsWith('data:') ? dataUrlToBlob(src) : await (await fetch(src)).blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Revoke later, so the browser has started the download.
        if (!isObjectUrl) setTimeout(() => URL.revokeObjectURL(url), 1000);
        return true;
    } catch (e) {
        console.warn('Image download failed', e);
        return false;
    }
}

/**
 * Pass shorthand (`{ gallery, lightbox }`): the keys name the missing elements in the console. Returns false
 * when any is missing.
 */
function requireElements(elements, contextLabel = 'Page') {
    const missing = Object.entries(elements)
        .filter(([, el]) => !el)
        .map(([key]) => key);
    if (missing.length === 0) return true;
    console.error(`${contextLabel}: missing required DOM elements (${missing.join(', ')}). Initialization aborted.`);
    return false;
}

const STATUS_ICONS = { empty: 'inbox', error: 'error', success: 'check_circle' };

/**
 * type: 'info' | 'success' | 'error' | 'empty' | 'loading'. An empty message clears the container.
 * Options: icon (Material glyph; '' for none), compact (false), className ('page-status'). Returns the
 * element, or null.
 */
function renderStatus(container, message, type = 'info', options = {}) {
    const { className = 'page-status', icon, compact = false } = options;
    if (!container) return null;
    if (!message) {
        container.replaceChildren();
        return null;
    }
    const status = document.createElement('div');
    status.className = type ? `${className} ${className}-${type}` : className;
    if (compact) status.classList.add(`${className}--compact`);
    status.setAttribute('role', 'status');

    if (type === 'loading') {
        const spinner = document.createElement('div');
        spinner.className = 'spinner';
        status.appendChild(spinner);
    } else {
        const glyph = icon !== undefined ? icon : STATUS_ICONS[type];
        if (glyph) {
            const iconEl = document.createElement('span');
            iconEl.className = 'material-symbols-outlined page-status-icon';
            iconEl.textContent = glyph;
            iconEl.setAttribute('aria-hidden', 'true');
            status.appendChild(iconEl);
        }
    }

    const msg = document.createElement('p');
    msg.className = `${className}-msg`;
    msg.textContent = message;
    status.appendChild(msg);

    container.replaceChildren(status);
    return status;
}

/**
 * On success the container is emptied: render into it right after. Resolves null only when there is no
 * container to hold the retry button.
 * Options: loadingMessage, errorMessage, retryLabel, contextLabel (console prefix), onError(err) on each
 * failed attempt.
 */
function loadPageData(load, container, options = {}) {
    const {
        loadingMessage = '데이터를 불러오는 중...',
        errorMessage = '데이터를 불러오지 못했습니다.',
        retryLabel = '다시 시도',
        contextLabel = 'Page',
        onError,
    } = options;

    return new Promise((resolve) => {
        const attempt = async () => {
            renderStatus(container, loadingMessage, 'loading');
            try {
                const data = await load();
                renderStatus(container, '');
                resolve(data);
            } catch (err) {
                console.error(`${contextLabel}: data load failed`, err);
                if (typeof onError === 'function') onError(err);
                const status = renderStatus(container, errorMessage, 'error');
                if (!status) { resolve(null); return; }
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.className = 'page-status-retry';
                retry.textContent = retryLabel;
                retry.addEventListener('click', attempt, { once: true });
                status.appendChild(retry);
            }
        };
        attempt();
    });
}

/**
 * Loads `<img class="lazy" data-src>` inside `root`. Disconnect the returned observer before re-rendering the
 * gallery, but not on `pagehide`: a page restored by Back would never load the rest.
 * Options: rootMargin ('200px'), threshold (0.01), useViewportRoot (false: observes against `root`),
 * addLoadedClass (true).
 */
function observeLazyImages(root, options = {}) {
    const { rootMargin = '200px', threshold = 0.01, useViewportRoot = false, addLoadedClass = true } = options;
    if (!root) return null;
    const lazyImages = root.querySelectorAll('img.lazy');
    if (lazyImages.length === 0) return null;

    const swap = (img) => {
        if (img.dataset.src) {
            img.src = img.dataset.src;
            delete img.dataset.src;
        }
        img.classList.remove('lazy');
        if (addLoadedClass) img.classList.add('loaded');
    };

    if (!('IntersectionObserver' in window)) {
        lazyImages.forEach(swap);
        return null;
    }

    const observer = new IntersectionObserver((entries, obs) => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            swap(entry.target);
            obs.unobserve(entry.target);
        });
    }, {
        root: useViewportRoot ? null : root,
        rootMargin,
        threshold,
    });

    lazyImages.forEach(img => observer.observe(img));
    return observer;
}

/**
 * Fills `container` with `items` a batch at a time as the reader nears the end, so a long list costs one
 * screen at boot and after every filter. `add(item)` appends one item to the container. `root` is the scroll
 * box when the page itself does not scroll.
 */
function renderInBatches(container, items, add, { batch = 60, root = null } = {}) {
    container._batches?.disconnect();
    container.replaceChildren();
    let next = 0;
    const sentinel = document.createElement('div');
    const observer = new IntersectionObserver((entries) => {
        if (sentinel.isConnected && entries.some((entry) => entry.isIntersecting)) more();
    }, { root, rootMargin: '800px' });
    function more() {
        observer.unobserve(sentinel);
        sentinel.remove();
        for (const end = Math.min(next + batch, items.length); next < end; next++) add(items[next]);
        if (next >= items.length) return;
        container.append(sentinel);
        // Observed afresh each time: on a screen taller than one batch the sentinel never leaves the margin,
        // and an observer stays silent about an element whose state did not change.
        observer.observe(sentinel);
    }
    container._batches = observer;
    more();
}

let _themeObserver = null;
let _themeIsDark = null;
const _themeListeners = new Set();

/** callback(isDark) runs only when `dark-mode` flips, not on subscribing. Returns an unsubscribe function. */
function onThemeChange(callback) {
    _themeListeners.add(callback);
    if (!_themeObserver && typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
        _themeIsDark = document.body.classList.contains('dark-mode');
        _themeObserver = new MutationObserver(() => {
            const isDark = document.body.classList.contains('dark-mode');
            if (isDark === _themeIsDark) return;
            _themeIsDark = isDark;
            _themeListeners.forEach(listener => {
                try {
                    listener(isDark);
                } catch (err) {
                    console.error('onThemeChange listener failed:', err);
                }
            });
        });
        _themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    return () => _themeListeners.delete(callback);
}

const _ric = typeof requestIdleCallback === 'function'
    ? requestIdleCallback
    : (cb) => setTimeout(cb, 100);

let _initialized = false;
function initUtils() {
    if (_initialized) return;
    _initialized = true;

    // `error` does not bubble, so listen in the capture phase.
    if (typeof document !== 'undefined') {
        document.addEventListener('error', handleImgError, true);
    }

    if (typeof indexedDB !== 'undefined') {
        _ric(() => purgeOldCache(), { timeout: 5000 });
        setInterval(() => _ric(() => purgeOldCache(), { timeout: 5000 }), 6 * 60 * 60 * 1000);
    }
}

export {
    DATA_VERSION,

    initUtils,

    debounce,
    throttle,
    getBasePath,
    resolveUrl,
    shipgirlInfoUrl,
    fetchJSON,
    formatTime,
    setupScrollToTop,

    IMG_FALLBACKS,
    createImg,
    createImgElement,
    createIcon,
    createMaterialIcon,
    createGemIconImg,
    getItemIconUrl,

    fetchJSONWithCache,

    getUrlParam,
    setUrlParams,

    showElement,
    hideElement,
    toggleElement,

    openModal,
    closeModal,
    setupModal,
    lockBodyScroll,
    unlockBodyScroll,

    makeKeyboardActivatable,
    setupDropdown,

    getStorageItem,
    setStorageItem,
    SYNCED_KEYS,
    syncedStorage,

    normalizeRomanNumerals,

    createSearchIndex,
    ensureFuse,

    showToast,

    downloadImage,
    sanitizeFilename,

    setupFpsDisplay,

    requireElements,
    renderStatus,
    loadPageData,
    observeLazyImages,
    renderInBatches,

    onThemeChange
};
