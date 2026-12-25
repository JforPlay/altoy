/**
 * Base and face go onto one <canvas>: the base has a transparent face hole, and stacking two separately
 * scaled <img>s leaves a semi-transparent seam at its edge.
 */

import { pickFaceCandidates } from '../expression-face.js';
import { cutFacePatchBase, drawFaceComposite } from '../expression-composite.js';
import { framePlacement, visibleCrop, fitWidth, fitPad, STAGE_W, STAGE_H } from './story.frames.js';
import { toggleElement } from '../utils.js';

/**
 * Manifest entries win (painting_n first), then frames-only rows: the ~560 faceless paintings the manifest
 * never lists.
 * `frame` is null when its [W, H] disagrees with the manifest size: a frame from another cut would misplace
 * the painting.
 */
export function getExpressionData(ctx, actorId) {
    // No manifest = faces unknown: a frames-only row would draw the hole-punched base bare, so render no
    // painting at all.
    if (!actorId || !ctx.expressionManifest) return null;
    const id = String(actorId);
    const manifest = ctx.expressionManifest || {};
    const frames = ctx.paintingFrames || {};
    const variants = [[`${id}_n`, 'painting_n'], [id, 'painting']];
    const build = (file, entry, row) => {
        const size = entry?.size ?? (row ? [row[4], row[5]] : null);
        const fits = row && size && row[4] === size[0] && row[5] === size[1];
        return {
            faces: [],
            ...entry,
            size,
            frame: fits ? row.slice(0, 4) : null,
            type: file,
            baseUrl: `${ctx.BASE_URL}output_expressions/${id}/${file}.png`,
            faceUrlTemplate: `${ctx.BASE_URL}output_expressions/${id}/${file}_face_{faceId}.png`,
        };
    };
    for (const [key, file] of variants) {
        if (manifest[key]) return build(file, manifest[key], frames[key] || null);
    }
    for (const [key, file] of variants) {
        if (frames[key]) return build(file, null, frames[key]);
    }
    return null;
}

/**
 * One painting per side: 0 left, 1 right, 2 center (dialoguestoryplayer.lua). CENTER clears left and right
 * (GetRecycleActorList).
 * withoutPainting, hidePainting or no actor clears all sides (DialogueStep.Ctor :127-139); hideOther clears
 * them, then the speaker is placed again (GetRecycleActorList :102-107).
 * paintingFadeOut { side, time } moves the previous painting to `side`.
 * Non-speakers dim to the CURRENT step's painting.alpha (default 0.3) over painting.time (default 1 s), even
 * when the step has no painting field.
 */
export function updatePaintings(ctx) {
    if (!ctx.elements.paintingLayer) return;
    const target = computePaintingStateAt(ctx, ctx.scriptIndex);
    applyPaintingState(ctx, target);
}

export function computePaintingStateAt(ctx, index) {
    const paintings = new Map();
    let activeSide = null;
    let dimAlpha = 0.3;
    let dimTime = 1;
    let prevSide = null;

    const resolveActor = (line) => {
        if (typeof line.actor === 'number') return line.actor;
        // The pipeline emits actor/actorName as numeric STRINGS when the raw
        // value carried a {namecode:N} placeholder it resolved to a ship id.
        if (typeof line.actor === 'string' && !isNaN(parseInt(line.actor, 10))) {
            return parseInt(line.actor, 10);
        }
        if (line.actorName && !isNaN(parseInt(line.actorName, 10))) {
            return parseInt(line.actorName, 10);
        }
        return null;
    };

    const activeFlag = ctx.activeOptionFlag;
    const lineReachable = (line) => {
        if (line.optionFlag === undefined) return true;
        return activeFlag !== null && line.optionFlag === activeFlag;
    };

    for (let i = 0; i <= index && i < ctx.currentStoryScript.length; i++) {
        const line = ctx.currentStoryScript[i];
        if (!line) continue;
        if (!lineReachable(line)) continue;

        const hideAll =
            line.withoutPainting === true ||
            line.hidePainting === true ||
            (line.actor === undefined && line.actorName === undefined);

        if (hideAll) {
            paintings.clear();
            activeSide = null;
            prevSide = null;
            continue;
        }

        if (line.hideOther === true) {
            paintings.clear();
            prevSide = null;
        }

        const actorId = resolveActor(line);
        const hasRenderableActor = actorId != null && getExpressionData(ctx, actorId) != null;

        if (actorId != null) {
            dimAlpha = line.painting?.alpha ?? 0.3;
            dimTime = line.painting?.time ?? 1;
        }

        // No painting data for this actor: keep the other paintings and only move the active speaker side for
        // dimming.
        if (!hasRenderableActor) {
            activeSide = line.side !== undefined ? line.side : null;
            continue;
        }

        const targetSide = line.side !== undefined ? line.side : 0;
        const dir = line.dir !== undefined ? line.dir : 1;
        // No expression on the step → null sentinel. pickFaceCandidates then
        // ranks the manifest `default` first; coercing to '0' here would
        // shadow it (face '0' outranks `default` when both exist).
        const expression = line.expression != null ? String(line.expression) : null;
        const paintingNoise = line.paintingNoise === true;

        // Runs BEFORE the recycle, so the moved painting survives it.
        let movedToSide = null;
        if (line.paintingFadeOut && prevSide !== null && prevSide !== targetSide) {
            const fadeDest = line.paintingFadeOut.side;
            const prevPainting = paintings.get(prevSide);
            if (prevPainting && fadeDest !== targetSide) {
                paintings.delete(prevSide);
                paintings.delete(fadeDest);
                paintings.set(fadeDest, { ...prevPainting, side: fadeDest });
                movedToSide = fadeDest;
            }
        }

        const existing = paintings.get(targetSide);
        if (existing && existing.actorId !== actorId) paintings.delete(targetSide);
        if (targetSide === 2) {
            if (movedToSide !== 0) paintings.delete(0);
            if (movedToSide !== 1) paintings.delete(1);
        }

        paintings.set(targetSide, {
            actorId, side: targetSide, dir, expression, paintingNoise,
            actorPosition: line.actorPosition ?? null, actorScale: line.actorScale ?? null,
        });

        activeSide = targetSide;
        prevSide = targetSide;
    }

    return { paintings, activeSide, dimAlpha, dimTime };
}

// Past this size a canvas risks browser limits and composites to blank.
const MAX_COMPOSITE_DIM = 4096;
// Decoded bases are ~16 MB each at 2048², so keep only a few. Navigation evicts and recreates containers
// constantly: this cache is what makes Back and expression swaps cheap.
const BASE_CANVAS_CACHE_MAX = 4;
const baseCanvasCache = new Map();

/** crossOrigin is set before src so a canvas drawn from the image stays untainted. */
function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`failed to load ${url}`));
        img.src = url;
    });
}

async function buildBaseCanvas(url, box, crop) {
    const base = await loadImage(url);
    const nw = base.naturalWidth;
    const nh = base.naturalHeight;
    if (!nw || !nh) throw new Error('base painting has no dimensions');
    const c = crop || { x: 0, y: 0, w: nw, h: nh };

    const scale = Math.min(1, MAX_COMPOSITE_DIM / Math.max(c.w, c.h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(c.w * scale);
    canvas.height = Math.round(c.h * scale);
    const c2d = canvas.getContext('2d');
    c2d.imageSmoothingQuality = 'high';
    c2d.drawImage(base, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
    // The patch is cut from the FULL native base (it needs the face box's real
    // neighbourhood), then shifted into crop space for drawFaceComposite.
    const patch = cutFacePatchBase(base, box, scale);
    const facePatch = patch ? { canvas: patch.canvas, x: patch.x - c.x, y: patch.y - c.y } : null;
    return { canvas, facePatch };
}

function getBaseCanvas(url, box, crop) {
    const key = `${url}|${crop ? [crop.x, crop.y, crop.w, crop.h].join(',') : 'full'}`;
    let promise = baseCanvasCache.get(key);
    if (promise) {
        baseCanvasCache.delete(key);
        baseCanvasCache.set(key, promise);
        return promise;
    }
    promise = buildBaseCanvas(url, box, crop);
    promise.catch(() => baseCanvasCache.delete(key));
    baseCanvasCache.set(key, promise);
    if (baseCanvasCache.size > BASE_CANVAS_CACHE_MAX) {
        baseCanvasCache.delete(baseCanvasCache.keys().next().value);
    }
    return promise;
}

async function composePainting(container, expressionData, expression) {
    const canvas = container.querySelector('canvas.painting-base');
    if (!canvas) return;
    const gen = (canvas._gen = (canvas._gen || 0) + 1);

    const crop = container._crop || null;
    let baseCanvas, facePatch;
    try {
        ({ canvas: baseCanvas, facePatch } = await getBaseCanvas(expressionData.baseUrl, expressionData.box, crop));
    } catch (e) {
        console.warn('Painting base load failed', e);
        return;
    }
    if (gen !== canvas._gen) return;

    let face = null;
    if (expressionData.faces && expressionData.faces.length > 0 && expressionData.faceUrlTemplate) {
        const candidates = pickFaceCandidates(expressionData, expression);
        for (const faceId of candidates) {
            try {
                face = await loadImage(expressionData.faceUrlTemplate.replace('{faceId}', faceId));
                break;
            } catch (_) { /* try next candidate */ }
        }
        if (gen !== canvas._gen) return;
    }

    if (canvas.width !== baseCanvas.width || canvas.height !== baseCanvas.height) {
        canvas.width = baseCanvas.width;
        canvas.height = baseCanvas.height;
    }
    const c2d = canvas.getContext('2d');
    c2d.clearRect(0, 0, canvas.width, canvas.height);
    c2d.drawImage(baseCanvas, 0, 0);

    if (face && expressionData.box && expressionData.size) {
        // drawFaceComposite scales by canvas / size, so crop space keeps it unchanged.
        const c = crop || { x: 0, y: 0, w: expressionData.size[0], h: expressionData.size[1] };
        const [bx, by, bw, bh] = expressionData.box;
        drawFaceComposite(c2d, face, [bx - c.x, by - c.y, bw, bh], [c.w, c.h], facePatch);
    }
}

function placePainting(el, expressionData, want, pad = 0) {
    const box = framePlacement({
        frame: expressionData.frame, size: expressionData.size, side: want.side,
        dir: want.dir, actorPosition: want.actorPosition, actorScale: want.actorScale,
    });
    const crop = visibleCrop(box, expressionData.size, pad);
    toggleElement(el, !!crop);
    el.dataset.scale = box.scale.toFixed(5);
    el.dataset.dir = box.flip ? '-1' : '1';
    el._crop = crop;
    el._pad = pad;
    if (!crop) return null;
    el.style.setProperty('--pl', String((crop.left / STAGE_W) * 100));
    el.style.setProperty('--pt', String((crop.top / STAGE_H) * 100));
    el.style.setProperty('--pw', String((crop.width / STAGE_W) * 100));
    el.style.setProperty('--ph', String((crop.height / STAGE_H) * 100));
    return crop;
}

/**
 * An empty stage keeps its last fit, so the next painting does not zoom in from elsewhere; `glide` animates
 * only a painting that stays on stage.
 */
function fitStage(ctx, need, glide) {
    const layer = ctx.elements.paintingLayer;
    const stage = layer.closest('.story-stage') ?? layer;
    if (need != null && need !== ctx.stageNeed) {
        layer.classList.toggle('glide', glide);
        layer.style.setProperty('--need', need.toFixed(1));
        ctx.stageNeed = need;
    }
    ctx.stageObserver ??= new ResizeObserver(() => {
        const pad = fitPad(ctx.stageNeed, stage.clientWidth, stage.clientHeight);
        for (const p of ctx.paintingsBySide.values()) {
            const expressionData = getExpressionData(ctx, p.actorId);
            if (p.element._pad === pad || !expressionData) continue;
            placePainting(p.element, expressionData, p.want, pad);
            composePainting(p.element, expressionData, p.expression);
        }
    });
    ctx.stageObserver.observe(stage);
    return fitPad(ctx.stageNeed, stage.clientWidth, stage.clientHeight);
}

const placeKeyOf = (w) => JSON.stringify([w.side, w.dir, w.actorPosition, w.actorScale]);

function applyPaintingState(ctx, target) {
    const { paintings: targetMap, activeSide, dimAlpha, dimTime } = target;

    const currentSides = Array.from(ctx.paintingsBySide.keys());
    for (const side of currentSides) {
        const current = ctx.paintingsBySide.get(side);
        const want = targetMap.get(side);
        if (!want || want.actorId !== current.actorId) {
            evictSidePainting(ctx, side);
        }
    }

    const spans = [];
    for (const want of targetMap.values()) {
        const expressionData = getExpressionData(ctx, want.actorId);
        if (expressionData) spans.push(framePlacement({ ...want, frame: expressionData.frame, size: expressionData.size }).focus);
    }
    const pad = fitStage(ctx, fitWidth(spans), ctx.paintingsBySide.size > 0);

    for (const [side, want] of targetMap) {
        const current = ctx.paintingsBySide.get(side);
        const expressionData = getExpressionData(ctx, want.actorId);
        if (!expressionData) continue;

        if (current && current.actorId === want.actorId) {
            // A moved placement moves the crop, so it recomposes like a new face.
            const moved = current.dir !== want.dir || current.placeKey !== placeKeyOf(want) || current.element._pad !== pad;
            if (moved) {
                placePainting(current.element, expressionData, want, pad);
                current.dir = want.dir;
                current.placeKey = placeKeyOf(want);
                current.want = want;
            }
            if (moved || current.expression !== want.expression) {
                composePainting(current.element, expressionData, want.expression);
                current.expression = want.expression;
            }
            current.element.classList.toggle('painting-noise', want.paintingNoise);
        } else {
            const container = createPaintingContainer({
                actorId: want.actorId,
                side: want.side,
                dir: want.dir,
                actorPosition: want.actorPosition,
                actorScale: want.actorScale,
                expressionData,
                expression: want.expression,
                hasNoise: want.paintingNoise,
                pad,
            });
            ctx.elements.paintingLayer.appendChild(container);
            ctx.paintingsBySide.set(side, {
                actorId: want.actorId,
                element: container,
                expression: want.expression,
                side: want.side,
                dir: want.dir,
                placeKey: placeKeyOf(want),
                want,
            });
        }
    }

    // New containers are seeded at opacity 0. The forced layout read commits it; otherwise the browser may
    // batch both writes into one frame and skip the fade-in.
    for (const [side, p] of ctx.paintingsBySide) {
        const isNew = p.element.style.getPropertyValue('--painting-opacity') === '0';
        if (isNew) {
            void p.element.offsetHeight;
        }
        // 0.15s is the game's fadeInPaintingTime default.
        p.element.style.setProperty('--painting-fade-duration', isNew ? '0.15s' : `${dimTime}s`);
        const isActive = side === activeSide;
        p.element.classList.toggle('active', isActive);
        p.element.classList.toggle('inactive', !isActive);
        p.element.style.setProperty('--painting-opacity', isActive ? 1 : dimAlpha);
    }
}

function createPaintingContainer({ actorId, side, dir, actorPosition, actorScale, expressionData, expression, hasNoise, pad }) {
    const container = document.createElement('div');
    container.className = 'painting-container';
    container.dataset.side = side;
    container.dataset.dir = dir;
    container.dataset.actorId = actorId;
    if (hasNoise) container.classList.add('painting-noise');

    container.style.setProperty('--painting-opacity', 0);

    placePainting(container, expressionData, { side, dir, actorPosition, actorScale }, pad);

    const wrapper = document.createElement('div');
    wrapper.className = 'painting-image-wrapper';

    const canvas = document.createElement('canvas');
    canvas.className = 'painting-base';
    canvas.setAttribute('role', 'img');
    wrapper.appendChild(canvas);
    container.appendChild(wrapper);

    // After appendChild — composePainting locates the canvas via the container.
    composePainting(container, expressionData, expression);

    return container;
}

function evictSidePainting(ctx, side) {
    const existing = ctx.paintingsBySide.get(side);
    if (!existing) return;
    const el = existing.element;
    el.style.transition = `opacity ${ctx.PAINTING_FADE_OUT_MS}ms ease-out`;
    el.style.opacity = '0';
    const removeAfter = ctx.PAINTING_FADE_OUT_MS + 20;
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, removeAfter);
    ctx.paintingsBySide.delete(side);
}

export function clearPaintings(ctx) {
    if (ctx.elements.paintingLayer) {
        ctx.elements.paintingLayer.textContent = '';
    }
    ctx.paintingsBySide.clear();
}
