import { TILE } from './classifier.js';

export function createPixelReader() {
    const scratch = new OffscreenCanvas(1, 1);
    const scratchCtx = scratch.getContext('2d', { willReadFrequently: true });
    const boardCanvas = new OffscreenCanvas(1, 1);
    const boardCtx = boardCanvas.getContext('2d', { willReadFrequently: false });
    const resize = (canvas, ctx, w, h, quality) => {
        if(canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = quality;
    };
    const draw = (ctx, source, left, top, w, h, ow, oh) => {
        // Crop before YUV-to-RGB conversion. Some capture tracks carry a 4K coded
        // frame even when the requested display dimensions are much smaller.
        if(source.visibleRect && !source.rotation && !source.flip
            && (w < source.displayWidth || h < source.displayHeight)) {
            const v = source.visibleRect, sx = v.width / source.displayWidth, sy = v.height / source.displayHeight;
            left = v.x + left * sx; top = v.y + top * sy;
            w *= sx; h *= sy;
            const x = Math.floor(left / 2) * 2, y = Math.floor(top / 2) * 2;
            const visibleRect = { x, y, width: Math.min(source.codedWidth, Math.ceil(left + w)) - x,
                height: Math.min(source.codedHeight, Math.ceil(top + h)) - y };
            const crop = new VideoFrame(source, { visibleRect, displayWidth: visibleRect.width, displayHeight: visibleRect.height });
            try { ctx.drawImage(crop, left - x, top - y, w, h, 0, 0, ow, oh); }
            finally { crop.close(); }
        } else ctx.drawImage(source, left, top, w, h, 0, 0, ow, oh);
    };
    const sample = (source, x, y, w, h, ow, oh) => {
        resize(scratch, scratchCtx, ow, oh, 'high');
        draw(scratchCtx, source, x, y, w, h, ow, oh);
        return scratchCtx.getImageData(0, 0, ow, oh);
    };
    const board = (source, rect, cols, rows) => {
        const W = cols * TILE, H = rows * TILE;
        resize(boardCanvas, boardCtx, W, H, 'medium');
        draw(boardCtx, source, rect.x, rect.y, rect.w, rect.h, W, H);
        return boardCtx.getImageData(0, 0, W, H).data;
    };
    return {
        frame: source => ({
            width: source.displayWidth ?? source.width, height: source.displayHeight ?? source.height,
            sample: (...args) => sample(source, ...args),
            board: (rect, cols, rows) => board(source, rect, cols, rows)
        }),
        geometry(source, rect) {
            const width = source.displayWidth ?? source.width, height = source.displayHeight ?? source.height;
            const { x, y, w, h } = rect;
            if(x < 0 || y < 0 || x + w > width || y + h > height) return null;
            const pixels = sample(source, x, y, w, h, 64, 64).data;
            const reference = [];
            for(let i = 0; i < pixels.length; i += 4) reference.push(pixels[i], pixels[i + 1], pixels[i + 2]);
            return { browser: 'capture', innerWidth: width, innerHeight: height,
                rect: { left: x, top: y, width: w, height: h }, reference };
        }
    };
}
