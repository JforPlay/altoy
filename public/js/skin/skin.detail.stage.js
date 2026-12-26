import {
    createImgElement, createIcon, lockBodyScroll, unlockBodyScroll,
    downloadImage, sanitizeFilename, showElement, hideElement, toggleElement,
    getStorageItem, setStorageItem, debounce, observeLazyImages, DATA_FOR_TOY_BASE,
    DATA_FOR_TOY_MISC_BASE
} from '../utils.js';
import { pickFaceCandidates } from '../expression-face.js';
import { buildOverlayContainer, composeOverlay, expUrl } from './skin.expression.js';

/**
 * `suffix`/`baseName` are set only on the two that carry expressions: hole-punched paintings keyed `<id>` /
 * `<id>_n` in the expression manifest, which must be composited. `field` is the record's plain URL, also the
 * fallback when the manifest has no entry; with no manifest at all the two are left out, never shown with a hole.
 */
const ASSET_DEFS = [
    { key: '전체', label: '전체', field: '전체 일러', suffix: '', baseName: 'painting' },
    { key: '확대', label: '확대', field: '확대 일러', suffix: '_n', baseName: 'painting_n' },
    { key: '깔끔', label: '깔끔', field: '깔끔한 일러' },
    { key: 'SD', label: 'SD', field: 'sd 일러' },
    { key: '아이콘', label: '아이콘', field: '아이콘 일러' },
    { key: '쥬스타', label: '쥬스타', field: '쥬스타 아이콘 일러' }
];

const TILE_H = 74;
const EAGER_TILES = 12;
// Keep in step with .sdv-dock-group: its max-width band (calc(100% - 28px)) plus its own 8px side padding.
const DOCK_GROUP_INSET = 44;
const DOCK_PIN_KEY = 'sdvFaceDockPinned';
// Folding waits so a near-miss of the pointer does not flicker the card shut. Unfolding is immediate.
const DOCK_FOLD_DELAY = 420;
// How much of the viewport's bottom edge the dock covers: a ~100px card over an 18px offset.
const DOCK_CLEAR_PX = 120;

const state = {
    els: null,
    viewer: null,
    grid: null,
    assets: [],
    active: -1,
    faceId: null,
    skinName: '',
    skin: null,
    manifest: null,
    hx: null,
    censored: false,
    dockPinned: false,
    dockFoldTimer: 0,
    railObserver: null,
    gridObserver: null
};

function initStage() {
    const stage = document.getElementById('skin-stage');
    const assetRail = document.getElementById('asset-rail');
    const assets = document.getElementById('stage-assets');
    const dock = document.getElementById('stage-dock');
    const tools = document.getElementById('stage-tools');
    const label = document.getElementById('stage-art-label');
    if (!stage) return false;

    const art = el('div', 'sdv-art');

    const fullBtn = el('button', 'sdv-art-full sdv-glass');
    fullBtn.type = 'button';
    fullBtn.append(createIcon('fas fa-expand'), document.createTextNode('전체화면 · 저장'));
    fullBtn.addEventListener('click', openViewer);
    const hxBtn = el('button', 'sdv-art-hx sdv-glass');
    hxBtn.type = 'button';
    hxBtn.setAttribute('aria-pressed', 'false');
    hxBtn.title = '중국 서버에서 표시되는 일러스트';
    hxBtn.append(createIcon('fas fa-shirt'), document.createTextNode('검열판'));
    hxBtn.addEventListener('click', toggleCensored);
    hideElement(hxBtn);
    tools?.replaceChildren(hxBtn, fullBtn);

    const view = el('div', 'sdv-art-view');
    const fit = el('div', 'sdv-art-fit');
    view.appendChild(fit);

    art.appendChild(view);
    stage.replaceChildren(art);

    const shelf = buildShelf();
    dock?.appendChild(shelf.root);
    // Read before anything can move the dock: openViewer relocates the live element and closeViewer puts it
    // back here.
    const dockHome = dock?.parentNode || null;
    wireDockIntent(dock, shelf.root);
    wireDockVisibility(dock, art);

    state.els = { stage, assetRail, assets, dock, dockHome, tools, art, view, fit, label, fullBtn, hxBtn, shelf };
    state.viewer = buildViewer();
    state.grid = buildFaceGrid();
    // getStorageItem returns the raw STRING, so compare with '1', never `=== true`.
    setDockPin(getStorageItem(DOCK_PIN_KEY, '') === '1');

    document.addEventListener('keydown', onKeydown);
    showStage(false);
    return true;
}

function showStage(on) {
    toggleElement(state.els.art, on);
    toggleElement(state.els.assets, on);
    toggleElement(state.els.dock, on);
    toggleElement(state.els.tools, on);
    toggleElement(state.els.label, on);
}

/** Closes any open overlay first: both hold a live reference to the outgoing skin's art node. */
function renderStage(skin, manifest, skinName = '') {
    if (!state.els) return;
    closeViewer();
    closeFaceGrid();

    state.skinName = skinName;
    state.skin = skin || {};
    state.manifest = manifest;
    state.assets = buildAssets(state.skin, state.manifest);
    state.active = -1;
    state.faceId = null;
    toggleElement(state.els.hxBtn, state.assets.some(a => a.hasHx));

    renderAssetRail();
    if (state.assets.length === 0) {
        showStage(false);
        state.els.fit.replaceChildren();
        return;
    }
    showStage(true);
    selectAsset(0);
}

/** Usually arrives after the first art, and is kept for every later skin. */
function setHxManifest(hx) {
    if (!state.els || state.hx === hx) return;
    state.hx = hx;
    toggleElement(state.els.hxBtn, buildAssets(state.skin || {}, state.manifest).some(a => a.hasHx));
}

function clearStage() {
    if (!state.els) return;
    closeViewer();
    closeFaceGrid();
    state.assets = [];
    state.active = -1;
    state.faceId = null;
    state.skinName = '';
    state.railObserver?.disconnect();
    state.railObserver = null;
    state.els.fit.replaceChildren();
    state.els.assetRail?.replaceChildren();
    showStage(false);
}

function toggleCensored() {
    state.censored = !state.censored;
    state.els.hxBtn.setAttribute('aria-pressed', String(state.censored));
    const active = Math.max(0, state.active);
    state.assets = buildAssets(state.skin, state.manifest);
    renderAssetRail();
    selectAsset(active);
}

function buildAssets(skin, manifest) {
    const skinId = skin['클뜯 id'];
    const baseDir = skinId ? `${DATA_FOR_TOY_BASE}/output_expressions/${skinId}` : '';
    const hxDir = skinId ? `${DATA_FOR_TOY_MISC_BASE}/hx/${skinId}` : '';
    const out = [];

    for (const def of ASSET_DEFS) {
        if (def.baseName && !manifest) continue;
        const key = `${skinId}${def.suffix}`;
        const base = (skinId && def.baseName) ? manifest[key] : null;
        const hasHx = Boolean(base?.faces?.length && state.hx?.[key]);
        const hx = hasHx && state.censored ? state.hx[key] : null;
        const entry = hx?.faces?.length ? hx : base;
        // Sorted for DISPLAY only: the manifest keeps `faces` in arbitrary atlas order. The default face
        // still comes from pickFaceCandidates, never from position.
        const faces = entry?.faces?.length
            ? entry.faces.map(String).sort((a, b) => (Number(a) || 0) - (Number(b) || 0))
            : null;
        if (faces) {
            const [w, h] = entry.size || [];
            out.push({
                ...def, entry, faces, hasHx, hx: Boolean(hx), node: null,
                baseDir: entry === base ? baseDir : hxDir,
                url: expUrl(`${hx ? hxDir : baseDir}/${def.baseName}.png`),
                w: w || 0, h: h || 0
            });
        } else if (skin[def.field]) {
            out.push({ ...def, entry: null, faces: null, baseDir: '', node: null, url: skin[def.field], w: 0, h: 0 });
        }
    }
    return out;
}

/**
 * 전체 and 확대 preview the hole-punched base painting on purpose (user decision): compositing previews just to
 * draw a selector would pull the whole gallery.
 */
function renderAssetRail() {
    const rail = state.els.assetRail;
    if (!rail) return;
    rail.replaceChildren(...state.assets.map((asset, i) => {
        const btn = el('button', 'sdv-asset');
        btn.type = 'button';
        btn.dataset.asset = asset.key;
        btn.title = `${asset.label} 일러스트`;
        btn.setAttribute('aria-pressed', 'false');

        const thumb = el('span', 'sdv-asset-thumb');
        // Full-size files, some over 1 MB: they must not compete with the art itself.
        const preview = createImgElement(asset.url, '', { eager: true });
        preview.fetchPriority = 'low';
        thumb.appendChild(preview);

        const name = el('span', 'sdv-asset-name');
        name.textContent = asset.label;

        btn.append(thumb, name);
        btn.addEventListener('click', () => selectAsset(i));
        return btn;
    }));
}

function selectAsset(index) {
    const asset = state.assets[index];
    if (!asset) return;
    state.active = index;

    state.els.assetRail?.querySelectorAll('.sdv-asset').forEach((btn, i) => {
        btn.setAttribute('aria-pressed', String(i === index));
    });

    let adopted = false;
    if (asset.faces && (!state.faceId || !asset.faces.includes(state.faceId))) {
        state.faceId = pickFaceCandidates(asset.entry, null)[0] || asset.faces[0];
        adopted = true;
    }

    state.els.fit.replaceChildren(assetNode(asset));
    applyFit(state.els.fit, asset, 'width');
    renderLabel();
    renderShelf();
    // Overlays built earlier still show the old face: re-composite them all so 전체, 확대 and the shelf counter
    // agree.
    if (adopted) setFace(state.faceId);
    if (isOpen(state.viewer.root)) renderViewer();
}

function assetNode(asset) {
    if (asset.node) return asset.node;

    if (asset.faces) {
        asset.node = buildOverlayContainer({
            baseName: asset.baseName,
            baseImageUrl: asset.url,
            overlayUrl: faceUrl(asset, state.faceId),
            manifest: asset.entry,
            alt: `${asset.label} 일러스트`
        });
        return asset.node;
    }

    const img = createImgElement(asset.url, `${asset.label} 일러스트`, { className: 'sdv-art-img', eager: true });
    // Cache BEFORE adoptSize can run: it re-enters renderViewer, which asks for this node again and would
    // recurse forever.
    asset.node = img;
    const adoptSize = () => {
        asset.w = img.naturalWidth;
        asset.h = img.naturalHeight;
        if (state.assets[state.active] === asset) {
            renderLabel();
            if (isOpen(state.viewer.root)) renderViewer();
        }
    };
    // `load` fires a frame late even for a cached image, so the label would show once without the size: read it
    // now when it is already there.
    if (img.complete && img.naturalWidth) adoptSize();
    else img.addEventListener('load', adoptSize, { once: true });
    return img;
}

/**
 * 'width' (the stage): take the whole column, capped by the native size and --sdv-art-cap. Only for a composite,
 * whose size the manifest gives: a plain image learns its size on `load`, when it is already on screen, so the
 * sheet applies the same caps to it (.sdv-art-img).
 * 'contain' (the fullscreen viewer): fit one screen on both axes.
 * Neither ever upscales the art.
 */
function applyFit(fit, asset, mode = 'width') {
    const known = asset.w > 0 && asset.h > 0;

    if (mode === 'contain') {
        fit.style.width = '';
        fit.style.height = '100%';
        fit.style.aspectRatio = known ? `${asset.w} / ${asset.h}` : '';
        // min(100%, native), not a bare native size: this inline max-width beats the sheet's `max-width:
        // 100%`, so a wide painting would run off a phone's screen.
        fit.style.maxWidth = known ? `min(100%, ${asset.w}px)` : '100%';
        fit.style.maxHeight = known ? `min(100%, ${asset.h}px)` : '100%';
        return;
    }

    fit.style.height = '';
    fit.style.aspectRatio = '';
    fit.style.maxHeight = '';
    const sized = known && asset.faces;
    fit.style.maxWidth = sized ? `${asset.w}px` : '';
    // The cap is a height, so it converts to a width through the art's own ratio.
    fit.style.width = sized
        ? `min(100%, ${asset.w}px, var(--sdv-art-cap) * ${(asset.w / asset.h).toFixed(4)})`
        : '';
}

function renderLabel() {
    const asset = state.assets[state.active];
    if (!asset) return;
    const name = `${asset.label} 일러스트${asset.hx ? ' (검열판)' : ''}`;
    state.els.label.textContent = (asset.w && asset.h) ? `${name} · ${asset.w} × ${asset.h}` : name;
}

function buildShelf() {
    const root = el('div', 'sdv-dock-group sdv-glass');

    const head = el('div', 'sdv-face-head');
    const prev = stepButton(-1, '이전 표정', stepFace);
    const count = el('span', 'sdv-face-count');
    const next = stepButton(1, '다음 표정', stepFace);
    const spacer = el('span', 'sdv-face-spacer');

    const all = el('button', 'sdv-face-all');
    all.type = 'button';
    all.append(createIcon('fas fa-table-cells-large'), document.createTextNode('전체 표정'));
    all.addEventListener('click', openFaceGrid);

    const pin = el('button', 'sdv-face-pin');
    pin.type = 'button';
    pin.appendChild(createIcon('fas fa-thumbtack'));
    pin.addEventListener('click', () => {
        const next = !state.dockPinned;
        setDockPin(next, true);
        // Unpinned under the pointer, the card may never have had `is-open`, and no further mouseenter fires:
        // hand it to the hover-intent timer or it slams shut.
        if (!next) setDockOpen(true);
    });

    head.append(prev, count, next, spacer, all, pin);

    const wrap = el('div', 'sdv-face-rail-wrap');
    const rail = el('div', 'sdv-face-rail scroll-styled');
    const fade = el('div', 'sdv-face-fade');
    fade.setAttribute('aria-hidden', 'true');
    rail.addEventListener('scroll', () => updateFade(wrap, rail));
    // The fold animates the strip's width, so a measurement when the class flips is taken mid-slide. Re-read
    // it when the width lands.
    wrap.addEventListener('transitionend', e => {
        if (e.propertyName === 'width') updateFade(wrap, rail);
    });
    wrap.append(rail, fade);

    // Tiles ABOVE the controls: the card is anchored by its bottom edge, so with the control row last it
    // stays at a fixed y when the strip unfolds. The mobile block flips this back with `order`.
    root.append(wrap, head);
    return { root, count, all, pin, wrap, rail };
}

/**
 * `mouseenter`/`mouseleave`, not pointer events: those fire for touch too, so a tap would open the card and
 * then fold it.
 */
function wireDockIntent(dock, card) {
    if (!dock || !card) return;
    card.addEventListener('mouseenter', () => setDockOpen(true));
    card.addEventListener('mouseleave', () => setDockOpen(false));
}

/**
 * The observer's root is shrunk to the bottom band the dock occupies, so "intersecting" means there is still
 * art behind the card. A plain viewport root cannot tell. The band depends on the viewport height, hence the
 * re-attach on resize.
 */
function wireDockVisibility(dock, art) {
    if (!dock || !art || typeof IntersectionObserver !== 'function') return;
    let io = null;
    const attach = () => {
        io?.disconnect();
        io = new IntersectionObserver(
            ([entry]) => dock.classList.toggle('is-away', !entry.isIntersecting),
            { rootMargin: `-${Math.max(0, window.innerHeight - DOCK_CLEAR_PX)}px 0px 0px 0px` }
        );
        io.observe(art);
    };
    attach();
    window.addEventListener('resize', debounce(attach, 200));
}

function setDockOpen(on) {
    clearTimeout(state.dockFoldTimer);
    const dock = state.els?.dock;
    if (!dock) return;
    if (on) {
        dock.classList.add('is-open');
        // The rail has no scrollport until it is displayed, so the "scrolls
        // further" hint is wrong until layout has run.
        requestAnimationFrame(() => updateFade(state.els.shelf.wrap, state.els.shelf.rail));
        return;
    }
    state.dockFoldTimer = setTimeout(() => dock.classList.remove('is-open'), DOCK_FOLD_DELAY);
}

function setDockPin(on, persist = false) {
    state.dockPinned = !!on;
    state.els?.dock?.classList.toggle('is-pinned', state.dockPinned);
    const { pin } = state.els?.shelf || {};
    if (pin) {
        pin.setAttribute('aria-pressed', String(state.dockPinned));
        pin.setAttribute('aria-label', state.dockPinned ? '표정 목록 접기' : '표정 목록 펼쳐두기');
    }
    if (persist) setStorageItem(DOCK_PIN_KEY, state.dockPinned ? '1' : '0');
    if (state.dockPinned) requestAnimationFrame(() => updateFade(state.els.shelf.wrap, state.els.shelf.rail));
}

function stepButton(delta, ariaLabel, onStep, className = 'sdv-face-step') {
    const btn = el('button', className);
    btn.type = 'button';
    btn.setAttribute('aria-label', ariaLabel);
    btn.appendChild(createIcon(delta < 0 ? 'fas fa-chevron-left' : 'fas fa-chevron-right'));
    btn.addEventListener('click', () => onStep(delta));
    return btn;
}

/** Hide the DOCK, not just the shelf: an empty glass pill would be left floating over the art. */
function renderShelf() {
    const { shelf, dock } = state.els;
    const asset = state.assets[state.active];
    if (!asset?.faces) {
        toggleElement(dock, false);
        shelf.rail.replaceChildren();
        return;
    }
    toggleElement(dock, true);

    shelf.rail.replaceChildren(...asset.faces.map((faceId, i) => {
        const tile = el('button', 'sdv-face-tile');
        tile.type = 'button';
        tile.dataset.faceId = faceId;
        tile.style.width = `${tileWidth(asset.entry)}px`;
        tile.setAttribute('aria-label', `표정 ${i + 1}`);
        tile.appendChild(railThumb(thumbUrl(asset, faceId), `표정 ${i + 1}`, i < EAGER_TILES));
        tile.addEventListener('click', () => setFace(faceId));
        return tile;
    }));

    renderFaceSelection();
    state.railObserver = observeThumbs(shelf.rail, state.railObserver);
    requestAnimationFrame(() => {
        measureStrip();
        updateFade(shelf.wrap, shelf.rail);
        toggleElement(shelf.all, faceStripOverflows());
    });
}

/**
 * Goes through the shared IntersectionObserver (`lazy` + `data-src`); `loading="lazy"` is the fallback for
 * when there is none.
 */
function railThumb(src, alt, eager) {
    const img = document.createElement('img');
    img.alt = alt;
    img.decoding = 'async';
    if (eager) {
        img.src = src;
    } else {
        img.loading = 'lazy';
        img.className = 'lazy';
        img.dataset.src = src;
    }
    return img;
}

/**
 * `useViewportRoot` is deliberate: one setting handles the rail's horizontal overflow and the grid's vertical
 * scroll, and an observer rooted at a `display: none` element never reports an intersection.
 */
function observeThumbs(root, previous) {
    previous?.disconnect();
    return observeLazyImages(root, {
        rootMargin: '300px',
        useViewportRoot: true,
        addLoadedClass: false,
    });
}

/**
 * Use the patch's own aspect ratio from the manifest box. Never `object-fit: contain` inside a square (a tall
 * patch becomes a sliver), and never a crop rect derived from `box`: some skins are upside down or have a
 * face box wider than tall.
 */
function tileWidth(entry) {
    const [, , bw, bh] = entry?.box || [];
    if (!bw || !bh) return TILE_H;
    return Math.max(24, Math.round(TILE_H * bw / bh));
}

function faceUrl(asset, faceId) {
    return expUrl(`${asset.baseDir}/${asset.baseName}_face_${faceId}.png`);
}

function thumbUrl(asset, faceId) {
    return asset.entry?.thumbs
        ? expUrl(`${asset.baseDir}/thumbs/${asset.baseName}_face_${faceId}.webp`)
        : faceUrl(asset, faceId);
}

/**
 * Only overlays whose own manifest entry lists the id: applying a face a painting never had would 404 and
 * leave its hole bare.
 */
function setFace(faceId) {
    state.faceId = String(faceId);
    for (const asset of state.assets) {
        if (!asset.node?._overlay || !asset.faces?.includes(state.faceId)) continue;
        asset.node._overlay.faceUrl = faceUrl(asset, state.faceId);
        asset.node._composePromise = composeOverlay(asset.node);
    }
    renderFaceSelection();
}

function stepFace(delta) {
    const faces = state.assets[state.active]?.faces;
    if (!faces?.length) return;
    const at = Math.max(0, faces.indexOf(state.faceId));
    setFace(faces[(at + delta + faces.length) % faces.length]);
}

function renderFaceSelection() {
    const asset = state.assets[state.active];
    if (!asset?.faces) return;
    const at = Math.max(0, asset.faces.indexOf(state.faceId));
    const total = asset.faces.length;

    state.els.shelf.count.textContent = `${at + 1} / ${total}`;
    state.els.shelf.rail.querySelectorAll('.sdv-face-tile').forEach(tile => {
        const on = tile.dataset.faceId === state.faceId;
        tile.classList.toggle('is-active', on);
        tile.setAttribute('aria-pressed', String(on));
    });
    state.grid.body.querySelectorAll('.sdv-facegrid-tile').forEach(tile => {
        tile.classList.toggle('is-active', tile.dataset.faceId === state.faceId);
    });
    keepTileInView(state.els.shelf.rail);
}

/**
 * Not `scrollIntoView`: even with `block: 'nearest'` it scrolls every ancestor up to the document, so picking
 * a face on mobile would jump the page.
 */
function keepTileInView(rail) {
    const tile = rail?.querySelector('.sdv-face-tile.is-active');
    if (!tile) return;
    const railBox = rail.getBoundingClientRect();
    const tileBox = tile.getBoundingClientRect();
    const pad = 8;
    if (tileBox.left < railBox.left) {
        rail.scrollLeft -= (railBox.left - tileBox.left) + pad;
    } else if (tileBox.right > railBox.right) {
        rail.scrollLeft += (tileBox.right - railBox.right) + pad;
    }
}

function updateFade(wrap, rail) {
    const more = rail.scrollWidth - rail.clientWidth - rail.scrollLeft > 4;
    wrap.classList.toggle('has-more', more);
}

/**
 * Publishes the strip's natural width because the fold animates `width`, which cannot interpolate to `auto`.
 * `scrollWidth` reports the content width whether folded or open.
 */
function measureStrip() {
    const { dock, shelf } = state.els || {};
    if (!dock || !shelf) return;
    dock.style.setProperty('--sdv-face-strip-w', `${shelf.rail.scrollWidth}px`);
}

/**
 * Overflow, not a face count: tile widths follow each patch's aspect ratio. Measured off the dock FRAME,
 * which is as wide folded as open; the rail's own clientWidth is 0 while folded.
 */
function faceStripOverflows() {
    const { dock, shelf } = state.els || {};
    if (!dock || !shelf) return false;
    return shelf.rail.scrollWidth > dock.clientWidth - DOCK_GROUP_INSET;
}

function buildFaceGrid() {
    const root = ensureOverlay('face-grid', 'sdv-facegrid');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');

    const head = el('div', 'sdv-facegrid-head');
    const title = el('h2', 'sdv-facegrid-title');
    const sub = el('p', 'sdv-facegrid-sub');
    const hint = el('p', 'sdv-facegrid-hint');
    hint.textContent = '클릭하면 일러스트에 적용됩니다';
    const text = el('div', 'sdv-facegrid-titles');
    text.append(title, sub, hint);

    const close = el('button', 'btn btn-close sdv-facegrid-close');
    close.type = 'button';
    close.setAttribute('aria-label', '닫기');
    close.appendChild(createIcon('fas fa-times'));
    close.addEventListener('click', closeFaceGrid);
    head.append(text, close);

    const body = el('div', 'sdv-facegrid-body scroll-styled');
    root.replaceChildren(head, body);
    return { root, title, sub, body };
}

function openFaceGrid() {
    const asset = state.assets[state.active];
    if (!asset?.faces || isOpen(state.grid.root)) return;
    const [, , bw, bh] = asset.entry?.box || [];

    state.grid.title.textContent = `전체 표정 ${asset.faces.length}`;
    state.grid.sub.textContent = (bw && bh)
        ? `${state.skinName} · 표정 영역 ${bw} × ${bh}`
        : state.skinName;

    state.grid.body.replaceChildren(...asset.faces.map((faceId, i) => {
        const tile = el('button', 'sdv-facegrid-tile');
        tile.type = 'button';
        tile.dataset.faceId = faceId;
        const img = railThumb(thumbUrl(asset, faceId), `표정 ${i + 1}`, i < EAGER_TILES);
        const badge = el('span', 'sdv-facegrid-num');
        badge.textContent = String(i + 1);
        tile.append(img, badge);
        tile.addEventListener('click', () => { setFace(faceId); closeFaceGrid(); });
        return tile;
    }));

    renderFaceSelection();
    enterOverlay(state.grid);
    state.gridObserver = observeThumbs(state.grid.body, state.gridObserver);
}

function closeFaceGrid() {
    if (!isOpen(state.grid?.root)) return;
    leaveOverlay(state.grid);
    // Drop the observer before the tiles it watches: a surviving one would hold the detached <img>s alive.
    state.gridObserver?.disconnect();
    state.gridObserver = null;
    state.grid.body.replaceChildren();
}

function enterOverlay(overlay) {
    overlay.opener = document.activeElement;
    showElement(overlay.root);
    lockBodyScroll();
    syncInert();
    overlay.root.querySelector('.btn-close').focus();
}

function leaveOverlay(overlay) {
    hideElement(overlay.root);
    unlockBodyScroll();
    syncInert();
    overlay.opener?.focus();
    overlay.opener = null;
}

/** Tab stays in the topmost overlay. The grid can sit over the viewer. */
function syncInert() {
    const grid = isOpen(state.grid.root);
    document.querySelector('.sdv-page').inert = grid || isOpen(state.viewer.root);
    state.viewer.root.inert = grid;
}

function buildViewer() {
    const root = ensureOverlay('stage-viewer', 'sdv-viewer');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');

    const name = el('strong', 'sdv-viewer-name');
    const meta = el('span', 'sdv-viewer-meta');
    const titles = el('div', 'sdv-viewer-titles');
    titles.append(name, meta);

    const save = el('button', 'btn btn-primary sdv-viewer-save');
    save.type = 'button';
    save.textContent = '이미지 저장';
    save.addEventListener('click', saveCurrentArt);

    const close = el('button', 'btn btn-close sdv-viewer-close');
    close.type = 'button';
    close.setAttribute('aria-label', '닫기');
    close.appendChild(createIcon('fas fa-times'));
    close.addEventListener('click', closeViewer);

    const head = el('div', 'sdv-viewer-head');
    head.append(titles, save, close);

    const fit = el('div', 'sdv-art-fit');
    const body = el('div', 'sdv-viewer-body');

    const nav = el('div', 'sdv-viewer-nav');
    nav.append(
        stepButton(-1, '이전 일러스트', stepAsset, 'sdv-viewer-step sdv-viewer-prev'),
        stepButton(1, '다음 일러스트', stepAsset, 'sdv-viewer-step sdv-viewer-next'),
    );
    body.append(fit, nav);

    // No stepper of its own: openViewer moves the live 표정 dock in here, and that card already carries one.
    const note = el('span', 'sdv-viewer-note');
    note.textContent = '선택한 표정 그대로 저장됩니다';
    const foot = el('div', 'sdv-viewer-foot');
    foot.append(note);

    root.replaceChildren(head, body, foot);
    return { root, name, meta, body, fit, foot, nav };
}

/**
 * The live art node MOVES into the viewer: a <canvas> clone carries no pixels. closeViewer() moves it back,
 * and every path that replaces the stage must close the viewer first.
 */
function openViewer() {
    if (!state.assets[state.active] || isOpen(state.viewer.root)) return;
    enterOverlay(state.viewer);
    adoptDock(true);
    renderViewer();
}

/**
 * The live dock moves; a copy would need a second observer and a second set of face images. Drop the pending
 * fold timer too, or it fires mid-lightbox and collapses the rail.
 */
function adoptDock(toViewer) {
    const { dock, dockHome } = state.els || {};
    if (!dock) return;
    clearTimeout(state.dockFoldTimer);
    dock.classList.toggle('is-fullscreen', toViewer);
    dock.classList.remove('is-open');
    if (toViewer) state.viewer.foot.prepend(dock);
    else dockHome?.appendChild(dock);
}

function renderViewer() {
    const asset = state.assets[state.active];
    if (!asset) return;
    const node = assetNode(asset);
    // The saved file is the composite canvas, capped below native (MAX_COMPOSITE_DIM), so 원본 alone would
    // promise a bigger file than the one saved.
    const canvas = node.querySelector('canvas.base-image');
    const saved = canvas && canvas.width !== asset.w ? ` · 저장 ${canvas.width} × ${canvas.height}` : '';
    state.viewer.name.textContent = state.skinName;
    state.viewer.meta.textContent = (asset.w && asset.h)
        ? `${asset.label} 일러스트 · 원본 ${asset.w} × ${asset.h}${saved}`
        : `${asset.label} 일러스트`;
    toggleElement(state.viewer.nav, state.assets.length > 1);
    state.viewer.fit.replaceChildren(node);
    applyFit(state.viewer.fit, asset, 'contain');
    toggleElement(state.viewer.foot, !!asset.faces);
    if (asset.faces) renderFaceSelection();
}

function stepAsset(delta) {
    const count = state.assets.length;
    if (count < 2) return;
    selectAsset((state.active + delta + count) % count);
}

function closeViewer() {
    if (!isOpen(state.viewer?.root)) return;
    adoptDock(false);
    const asset = state.assets[state.active];
    if (asset?.node) state.els.fit.replaceChildren(asset.node);
    leaveOverlay(state.viewer);
}

/** toBlob, never toDataURL: a synchronous encode of a 4096² canvas blocks the main thread for seconds. */
async function saveCurrentArt() {
    const asset = state.assets[state.active];
    if (!asset) return;
    const filename = `${sanitizeFilename(`${state.skinName} ${asset.label} 일러스트${asset.hx ? ' 검열판' : ''}`)}.png`;

    if (asset.node?._overlay) {
        if (asset.node._composePromise) await asset.node._composePromise;
        const canvas = asset.node.querySelector('canvas.base-image');
        if (asset.node._composed && canvas) {
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (blob) {
                const url = URL.createObjectURL(blob);
                await downloadImage(url, filename);
                // downloadImage leaves revocation to the caller, and revoking in the same tick can cancel the
                // download.
                setTimeout(() => URL.revokeObjectURL(url), 2000);
                return;
            }
        }
    }
    downloadImage(asset.url, filename);
}

/**
 * The 전체 표정 grid can sit over the viewer (it opens from the dock the viewer borrows), so test it first and
 * let it swallow the key.
 */
function onKeydown(e) {
    if (isOpen(state.grid?.root)) {
        if (e.key === 'Escape') { e.preventDefault(); closeFaceGrid(); }
        return;
    }
    if (!isOpen(state.viewer?.root)) return;
    switch (e.key) {
        case 'Escape': e.preventDefault(); closeViewer(); break;
        case 'ArrowLeft': e.preventDefault(); stepFace(-1); break;
        case 'ArrowRight': e.preventDefault(); stepFace(1); break;
        case 'ArrowUp': e.preventDefault(); stepAsset(-1); break;
        case 'ArrowDown': e.preventDefault(); stepAsset(1); break;
    }
}

function el(tag, className) {
    const node = document.createElement(tag);
    node.className = className;
    return node;
}

function ensureOverlay(id, className) {
    let node = document.getElementById(id);
    if (!node) {
        node = document.createElement('div');
        node.id = id;
        document.body.appendChild(node);
    }
    node.className = className;
    hideElement(node);
    return node;
}

function isOpen(node) {
    return !!node && !node.classList.contains('hidden');
}

export { initStage, renderStage, setHxManifest, clearStage };
