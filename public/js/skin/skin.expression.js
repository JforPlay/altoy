import { hideElement, showElement, createImgElement, createIcon, lockBodyScroll, unlockBodyScroll, downloadImage, sanitizeFilename, DATA_VERSION, DATA_FOR_TOY_BASE } from '../utils.js';
import { pickFaceCandidates } from '../expression-face.js';
import { cutFacePatchBase, drawFaceComposite } from '../expression-composite.js';

// Some paintings are 100+ megapixels (이404 317020 is 11830×10224), and a canvas that large overflows browser
// limits and comes out blank.
const MAX_COMPOSITE_DIM = 4096;

/**
 * GitHub raw caches the paintings (max-age=300), and a stale base shows the OLD face hole as a black box
 * around the face. The version forces a fresh fetch on a DATA_VERSION bump.
 */
function expUrl(url) {
    return `${url}?v=${DATA_VERSION}`;
}

const state = {
    expressionManifest: {},
    currentLightboxImages: [],
    currentLightboxIndex: 0,
    lightboxObjectUrl: null,
    lightboxGeneration: 0,
    lightboxModal: null,
    lightboxImage: null,
    lightboxCaption: null,
    lightboxCounter: null
};

function init() {
    state.lightboxModal = document.getElementById('lightbox-modal');
    // skin-detail-viewer has its own #stage-viewer and no lightbox markup; without this guard the page boot
    // throws here.
    if (!state.lightboxModal) return;
    state.lightboxImage = document.getElementById('lightbox-image');
    state.lightboxCaption = state.lightboxModal.querySelector('.lightbox-caption');
    state.lightboxCounter = state.lightboxModal.querySelector('.lightbox-counter');

    const closeBtn = state.lightboxModal.querySelector('.lightbox-close');
    const prevBtn = state.lightboxModal.querySelector('.lightbox-prev');
    const nextBtn = state.lightboxModal.querySelector('.lightbox-next');
    const downloadBtn = state.lightboxModal.querySelector('.lightbox-download');

    closeBtn.addEventListener('click', closeLightbox);
    prevBtn.addEventListener('click', showPrevImage);
    nextBtn.addEventListener('click', showNextImage);
    if (downloadBtn) downloadBtn.addEventListener('click', downloadCurrentImage);

    state.lightboxModal.addEventListener('click', (e) => {
        if (e.target === state.lightboxModal) closeLightbox();
    });

    document.addEventListener('keydown', (e) => {
        if (!state.lightboxModal.classList.contains('active')) return;
        switch (e.key) {
            case 'Escape': closeLightbox(); break;
            case 'ArrowLeft': showPrevImage(); break;
            case 'ArrowRight': showNextImage(); break;
        }
    });
}

/** Null = the manifest could not be loaded, so which paintings have a face hole is unknown. */
function setManifest(manifest) {
    state.expressionManifest = manifest;
}

function openLightbox(images, startIndex = 0) {
    state.currentLightboxImages = images;
    state.currentLightboxIndex = startIndex;
    updateLightboxContent();
    state.lightboxModal.classList.add('active');
    state.lightboxModal.setAttribute('aria-hidden', 'false');
    lockBodyScroll();
}

function closeLightbox() {
    releaseLightboxObjectUrl();
    state.lightboxModal.classList.remove('active');
    state.lightboxModal.setAttribute('aria-hidden', 'true');
    unlockBodyScroll();
}

async function updateLightboxContent() {
    if (state.currentLightboxImages.length === 0) return;
    const gen = ++state.lightboxGeneration;
    const currentImg = state.currentLightboxImages[state.currentLightboxIndex];

    state.lightboxImage.alt = currentImg.alt;
    state.lightboxCaption.textContent = currentImg.caption || '';
    state.lightboxCounter.textContent = `${state.currentLightboxIndex + 1} / ${state.currentLightboxImages.length}`;

    let src = currentImg.src;
    if (currentImg.overlay) {
        // toBlob, NOT toDataURL: a synchronous encode of a canvas up to 4096² freezes the main thread for
        // seconds.
        if (currentImg.overlay._composePromise) await currentImg.overlay._composePromise;
        if (gen !== state.lightboxGeneration) return;
        const cv = currentImg.overlay.querySelector('canvas.base-image');
        if (currentImg.overlay._composed && cv) {
            const blob = await new Promise(resolve => cv.toBlob(resolve, 'image/png'));
            if (gen !== state.lightboxGeneration) return;
            if (blob) {
                releaseLightboxObjectUrl();
                src = state.lightboxObjectUrl = URL.createObjectURL(blob);
            }
        }
    }
    state.lightboxImage.src = src;
}

function releaseLightboxObjectUrl() {
    if (!state.lightboxObjectUrl) return;
    URL.revokeObjectURL(state.lightboxObjectUrl);
    state.lightboxObjectUrl = null;
}

function animateSlide(direction) {
    state.lightboxImage.classList.remove('animating', 'slide-from-left', 'slide-from-right');
    void state.lightboxImage.offsetWidth; // force reflow so class removal is committed before re-add
    state.lightboxImage.classList.add(`slide-from-${direction}`);
    requestAnimationFrame(() => {
        state.lightboxImage.classList.add('animating');
        state.lightboxImage.classList.remove(`slide-from-${direction}`);
    });
}

function downloadCurrentImage() {
    const src = state.lightboxImage?.src;
    if (!src) return;
    const caption = state.lightboxCaption?.textContent || 'altoy-image';
    downloadImage(src, `${sanitizeFilename(caption)}.png`);
}

function showPrevImage() {
    if (state.currentLightboxImages.length === 0) return;
    state.currentLightboxIndex = (state.currentLightboxIndex - 1 + state.currentLightboxImages.length) % state.currentLightboxImages.length;
    updateLightboxContent();
    animateSlide('left');
}

function showNextImage() {
    if (state.currentLightboxImages.length === 0) return;
    state.currentLightboxIndex = (state.currentLightboxIndex + 1) % state.currentLightboxImages.length;
    updateLightboxContent();
    animateSlide('right');
}

function renderImageGallery(skin, container, skinName = '') {
    // The old entries hold detached overlay nodes, each keeping a base canvas (up to 4096², ~64 MB) alive.
    state.currentLightboxImages = [];
    releaseLightboxObjectUrl();
    const topNodes = [];
    const galleryImages = [];
    const skinId = skin['클뜯 id'];
    const captionFor = (label) => skinName ? `${skinName} - ${label}` : label;

    let manifestData = null;
    let baseDir = '';

    if (skinId) {
        baseDir = `${DATA_FOR_TOY_BASE}/output_expressions/${skinId}`;
        manifestData = state.expressionManifest?.[skinId] || null;
    }

    const mainDefaultFace = manifestData ? (pickFaceCandidates(manifestData, null)[0] || null) : null;

    if (manifestData && manifestData.faces && manifestData.faces.length > 0) {
        const baseImageUrl = expUrl(`${baseDir}/painting.png`);
        const defaultFaceUrl = expUrl(`${baseDir}/painting_face_${mainDefaultFace}.png`);

        const overlayNode = buildOverlayContainer({
            baseName: 'painting',
            baseImageUrl,
            overlayUrl: defaultFaceUrl,
            manifest: manifestData,
            alt: '전체 일러스트'
        });
        topNodes.push(buildExpressionSelector(manifestData.faces, mainDefaultFace, baseDir));
        topNodes.push(overlayNode);
        galleryImages.push({ src: baseImageUrl, alt: '전체 일러스트', caption: captionFor('전체 일러스트'), overlay: overlayNode });
    } else if (state.expressionManifest && skin['전체 일러']) {
        topNodes.push(createImgElement(skin['전체 일러'], '전체 일러스트', { className: 'gallery-top-banner' }));
        galleryImages.push({ src: skin['전체 일러'], alt: '전체 일러스트', caption: captionFor('전체 일러스트') });
    }

    const bottomLeft = document.createElement('div');
    bottomLeft.className = 'bottom-left-panel';

    const zoomedManifestKey = `${skinId}_n`;
    const zoomedManifest = state.expressionManifest?.[zoomedManifestKey];
    const hasZoomedExpressionArt = !!(zoomedManifest && zoomedManifest.faces && zoomedManifest.faces.length > 0);

    if (hasZoomedExpressionArt) {
        const baseImageUrl = expUrl(`${baseDir}/painting_n.png`);
        const zoomDefaultFace = (mainDefaultFace && zoomedManifest.faces.includes(mainDefaultFace)) ? mainDefaultFace : (pickFaceCandidates(zoomedManifest, null)[0] || zoomedManifest.faces[0]);
        const defaultFaceUrl = expUrl(`${baseDir}/painting_n_face_${zoomDefaultFace}.png`);

        const overlayNode = buildOverlayContainer({
            baseName: 'painting_n',
            baseImageUrl,
            overlayUrl: defaultFaceUrl,
            manifest: zoomedManifest,
            alt: '확대 일러스트'
        });
        bottomLeft.appendChild(overlayNode);
        galleryImages.push({ src: baseImageUrl, alt: '확대 일러스트', caption: captionFor('확대 일러스트'), overlay: overlayNode });
    } else if (state.expressionManifest && skin['확대 일러']) {
        bottomLeft.appendChild(createImgElement(skin['확대 일러'], '확대 일러스트'));
        galleryImages.push({ src: skin['확대 일러'], alt: '확대 일러스트', caption: captionFor('확대 일러스트') });
    } else if (state.expressionManifest) {
        const dummy = document.createElement('div');
        dummy.className = 'dummy-image-box';
        dummy.textContent = '이 스킨은 확대 일러가 없어요 지휘관님';
        bottomLeft.appendChild(dummy);
    }

    const bottomRight = document.createElement('div');
    bottomRight.className = 'bottom-right-panel';

    const tallSources = [
        { src: skin['깔끔한 일러'], caption: captionFor('깔끔한 일러스트') },
        { src: skin['sd 일러'], caption: captionFor('SD 일러스트') }
    ].filter(i => i.src);
    const smallSources = [
        { src: skin['아이콘 일러'], caption: captionFor('아이콘') },
        { src: skin['쥬스타 아이콘 일러'], caption: captionFor('쥬스타 아이콘') }
    ].filter(i => i.src);

    if (tallSources.length > 0) {
        const group = document.createElement('div');
        group.className = 'thumbnail-group tall-group';
        tallSources.forEach(item => {
            group.appendChild(createImgElement(item.src, item.caption, { className: 'tall-thumbnail' }));
            galleryImages.push(item);
        });
        bottomRight.appendChild(group);
    }
    if (smallSources.length > 0) {
        const group = document.createElement('div');
        group.className = 'thumbnail-group small-group';
        smallSources.forEach(item => {
            group.appendChild(createImgElement(item.src, item.caption));
            galleryImages.push(item);
        });
        bottomRight.appendChild(group);
    }

    let bottomPanel = null;
    if (hasZoomedExpressionArt || skin['확대 일러'] || tallSources.length || smallSources.length) {
        bottomPanel = document.createElement('div');
        bottomPanel.className = 'gallery-bottom-panel';
        bottomPanel.append(bottomLeft, bottomRight);
    }

    if (topNodes.length === 0 && !bottomPanel) {
        container.replaceChildren();
        hideElement(container);
        return;
    }

    container.replaceChildren();
    topNodes.forEach(node => container.appendChild(node));
    if (bottomPanel) container.appendChild(bottomPanel);
    showElement(container);

    attachGalleryHandlers(container, galleryImages, baseDir);
    addImageErrorHandlers(container);
}

function buildExpressionSelector(faces, defaultFace, baseDir) {
    const selectorContainer = document.createElement('div');
    selectorContainer.className = 'expression-selector-container';

    const header = document.createElement('div');
    header.className = 'expression-header';

    const label = document.createElement('div');
    label.className = 'expression-label';
    const hint = document.createElement('span');
    hint.className = 'expression-hint';
    hint.textContent = '(메인/확대 일러스트가 함께 변경됩니다)';
    label.append(createIcon('fas fa-smile'), ' 표정 선택 ', hint);

    const note = document.createElement('div');
    note.className = 'expression-note';
    note.textContent = '일러스트 클릭 후 확대 상태에서 저장해야 표정이 같이 저장됩니다';

    header.append(label, note);

    const selector = document.createElement('div');
    selector.className = 'expression-selector';
    faces.forEach(faceId => {
        const thumb = createImgElement(
            expUrl(`${baseDir}/painting_face_${faceId}.png`),
            `Face ${faceId}`,
            { className: faceId === defaultFace ? 'expression-thumb active' : 'expression-thumb' }
        );
        thumb.dataset.faceId = faceId;
        selector.appendChild(thumb);
    });

    selectorContainer.append(header, selector);
    return selectorContainer;
}

function buildOverlayContainer({ baseName, baseImageUrl, overlayUrl, manifest, alt }) {
    const wrapper = document.createElement('div');
    wrapper.className = 'face-overlay-container';
    wrapper.dataset.baseName = baseName;

    const canvas = document.createElement('canvas');
    canvas.className = 'base-image';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', alt);
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    if (manifest && manifest.size) {
        const [sw, sh] = manifest.size;
        const scale = Math.min(1, MAX_COMPOSITE_DIM / Math.max(sw, sh));
        canvas.width = Math.round(sw * scale);
        canvas.height = Math.round(sh * scale);
    }
    wrapper.appendChild(canvas);

    wrapper._overlay = { baseUrl: baseImageUrl, faceUrl: overlayUrl, manifest };
    wrapper._gen = 0;
    wrapper._composePromise = composeOverlay(wrapper);
    return wrapper;
}

function attachGalleryHandlers(container, galleryImages, baseDir) {
    const thumbs = container.querySelectorAll('.expression-thumb');
    const overlays = container.querySelectorAll('.face-overlay-container');

    thumbs.forEach(thumb => {
        thumb.addEventListener('click', (e) => {
            e.stopPropagation();
            const faceId = thumb.getAttribute('data-face-id');

            overlays.forEach(ov => {
                const baseName = ov.getAttribute('data-base-name');
                if (ov._overlay && baseName) {
                    ov._overlay.faceUrl = expUrl(`${baseDir}/${baseName}_face_${faceId}.png`);
                    ov._composePromise = composeOverlay(ov);
                }
            });

            thumbs.forEach(t => t.classList.remove('active'));
            thumb.classList.add('active');
        });
    });

    // In document order, so each index lines up with the galleryImages array.
    const clickable = container.querySelectorAll('img:not(.expression-thumb), canvas.base-image');
    clickable.forEach((el, index) => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', () => openLightbox(galleryImages, index));
    });
}

/** crossOrigin is set before src, or a canvas drawn from the image is tainted and cannot be exported. */
function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`failed to load ${url}`));
        img.src = url;
    });
}

async function buildBaseCanvas(url, box) {
    const base = await loadImage(url);
    const nw = base.naturalWidth;
    const nh = base.naturalHeight;
    if (!nw || !nh) throw new Error('base painting has no dimensions');

    const scale = Math.min(1, MAX_COMPOSITE_DIM / Math.max(nw, nh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(nw * scale);
    canvas.height = Math.round(nh * scale);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, 0, 0, canvas.width, canvas.height);
    const facePatch = cutFacePatchBase(base, box, scale);
    return { canvas, facePatch };
}

async function composeOverlay(wrapper) {
    const canvas = wrapper.querySelector('canvas.base-image');
    const ov = wrapper._overlay;
    if (!canvas || !ov) return;
    const gen = ++wrapper._gen;

    try {
        if (!wrapper._baseCanvasPromise) wrapper._baseCanvasPromise = buildBaseCanvas(ov.baseUrl, ov.manifest && ov.manifest.box);
        const [{ canvas: baseCanvas, facePatch }, face] = await Promise.all([
            wrapper._baseCanvasPromise,
            loadImage(ov.faceUrl).catch(() => null)
        ]);
        if (gen !== wrapper._gen) return;

        if (canvas.width !== baseCanvas.width || canvas.height !== baseCanvas.height) {
            canvas.width = baseCanvas.width;
            canvas.height = baseCanvas.height;
        }
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(baseCanvas, 0, 0);
        if (face && ov.manifest && ov.manifest.box && ov.manifest.size) {
            drawFaceComposite(ctx, face, ov.manifest.box, ov.manifest.size, facePatch);
        }
        wrapper._composed = true;
    } catch (e) {
        console.warn('Expression composite failed', e);
        if (gen === wrapper._gen && wrapper.parentElement) {
            const box = document.createElement('div');
            box.className = 'dummy-image-box';
            box.textContent = '이미지를 불러올 수 없습니다';
            wrapper.parentElement.replaceChild(box, wrapper);
        }
    }
}

/** Resolves to a PNG object URL the CALLER must revoke, or null when there are no faces or a load/encode fails. */
async function composeDefaultPainting(skinId, manifestEntry) {
    const candidates = pickFaceCandidates(manifestEntry, null);
    if (candidates.length === 0) return null;
    const baseDir = `${DATA_FOR_TOY_BASE}/output_expressions/${skinId}`;

    try {
        const { box, size } = manifestEntry;
        const { canvas: baseCanvas, facePatch } = await buildBaseCanvas(expUrl(`${baseDir}/painting.png`), box);

        // Resolve the face, falling through the candidate chain until one loads
        // (a candidate can 404 against a stale manifest).
        let face = null;
        for (const faceId of candidates) {
            try {
                face = await loadImage(expUrl(`${baseDir}/painting_face_${faceId}.png`));
                break;
            } catch (_) { /* try next candidate */ }
        }

        const canvas = document.createElement('canvas');
        canvas.width = baseCanvas.width;
        canvas.height = baseCanvas.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(baseCanvas, 0, 0);

        if (face && box && size) {
            drawFaceComposite(ctx, face, box, size, facePatch);
        }
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        return blob ? URL.createObjectURL(blob) : null;
    } catch (e) {
        console.warn('composeDefaultPainting failed', e);
        return null;
    }
}

function addImageErrorHandlers(container) {
    container.querySelectorAll('img').forEach(img => {
        img.addEventListener('error', function() {
            if (this.classList.contains('expression-thumb')) return;
            const box = document.createElement('div');
            box.className = 'dummy-image-box';
            box.textContent = '이미지를 불러올 수 없습니다';
            if (this.parentElement) this.parentElement.replaceChild(box, this);
        }, { once: true });
    });
}

export {
    init,
    setManifest,
    renderImageGallery,
    composeDefaultPainting,
    buildOverlayContainer,
    composeOverlay,
    expUrl,
    MAX_COMPOSITE_DIM
};
