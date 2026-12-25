// Canvas px the patch draw may extend past the face box: hole and face edges spread ~2px under the cap's
// worst downscale, and the patch's unreliable outer band must stay clipped away.
const CLIP_PAD = 3;

/**
 * Call it while the decoded base is still in hand. The margin is CLIP_PAD plus the downscale filter window,
 * in native px. Null at scale 1, where the direct face draw is exact.
 * box: [x, y, w, h] in native px; scale: capped canvas / native size.
 */
function cutFacePatchBase(baseImg, box, scale) {
    if (!box || scale >= 1) return null;
    const nw = baseImg.naturalWidth || baseImg.width;
    const nh = baseImg.naturalHeight || baseImg.height;
    const [bx, by, bw, bh] = box;
    const m = Math.ceil((CLIP_PAD + 4) / scale) + 8;
    const x = Math.max(0, bx - m);
    const y = Math.max(0, by - m);
    const w = Math.min(nw, bx + bw + m) - x;
    const h = Math.min(nh, by + bh + m) - y;
    if (w <= 0 || h <= 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(baseImg, -x, -y);
    return { canvas, x, y };
}

/**
 * box [x, y, w, h] and size [w, h] are in native (manifest) px; patchBase comes from cutFacePatchBase, null
 * at scale 1.
 */
function drawFaceComposite(ctx, face, box, size, patchBase) {
    const [bx, by, bw, bh] = box;
    const [sw, sh] = size;
    const sx = ctx.canvas.width / sw;
    const sy = ctx.canvas.height / sh;
    ctx.imageSmoothingQuality = 'high';

    if (!patchBase) {
        ctx.drawImage(face, bx * sx, by * sy, bw * sx, bh * sy);
        return;
    }

    const patch = document.createElement('canvas');
    patch.width = patchBase.canvas.width;
    patch.height = patchBase.canvas.height;
    const pctx = patch.getContext('2d');
    pctx.drawImage(patchBase.canvas, 0, 0);
    pctx.drawImage(face, bx - patchBase.x, by - patchBase.y);

    ctx.save();
    ctx.beginPath();
    ctx.rect(bx * sx - CLIP_PAD, by * sy - CLIP_PAD, bw * sx + 2 * CLIP_PAD, bh * sy + 2 * CLIP_PAD);
    ctx.clip();
    ctx.drawImage(patch, patchBase.x * sx, patchBase.y * sy, patch.width * sx, patch.height * sy);
    ctx.restore();
}

export { cutFacePatchBase, drawFaceComposite };
