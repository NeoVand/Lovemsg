/**
 * Rasterize text on a 2D canvas and sample opaque pixels into a set of 3D
 * "target positions" that particles can be aimed at.
 *
 * We pick a font size large enough for short text to feel comfortable but
 * shrink it for long text so the inked bounding box never exceeds a max
 * world width. The mapping from canvas pixels to world units is a *single
 * constant ratio*, so a short word produces a short world bounding box —
 * it doesn't get stretched across the whole frame. Y is flipped so
 * canvas-down becomes world-down.
 */

export interface SampleOptions {
	/** Approximate number of particles to return. The sampler tunes step size to hit this. */
	targetCount: number;
	/** Maximum world-space width the inked text is allowed to span. Long text
	 *  shrinks (via smaller font) so it fits within this. Short text stays at
	 *  its natural width — never stretched.
	 */
	maxWorldWidth: number;
	/** Target world-space height for a single line at the comfortable font size. */
	targetLineHeight: number;
	/** Font family fallback chain. */
	fontFamily: string;
	/** Font weight. */
	fontWeight: number | string;
	/** Optional small jitter to break sampling-grid artifacts. */
	jitter: number;
}

const DEFAULTS: SampleOptions = {
	targetCount: 30000,
	maxWorldWidth: 9.0,
	targetLineHeight: 1.4,
	fontFamily:
		'"Inter Display", "Inter", "SF Pro Display", "Segoe UI Variable", system-ui, sans-serif',
	fontWeight: 800,
	jitter: 0.35
};

export interface SampleResult {
	/** Flat Float32Array of (x, y, z) target positions. */
	positions: Float32Array;
	/** Number of particles produced. */
	count: number;
	/** World-space bounding box half-extents (x, y). Useful for camera framing. */
	extentX: number;
	extentY: number;
}

export function sampleText(text: string, opts: Partial<SampleOptions> = {}): SampleResult {
	const o = { ...DEFAULTS, ...opts };
	const raw = text.trim().length === 0 ? 'hello' : text;
	const lines = raw.split('\n').slice(0, 6);

	const canvasW = 1600;
	const canvasH = 800;
	const canvas =
		typeof OffscreenCanvas !== 'undefined'
			? new OffscreenCanvas(canvasW, canvasH)
			: (document.createElement('canvas') as unknown as OffscreenCanvas);
	if ('width' in canvas) {
		(canvas as OffscreenCanvas).width = canvasW;
		(canvas as OffscreenCanvas).height = canvasH;
	}
	const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, canvasW, canvasH);

	// Step 1: pick the "comfortable" pixel font size that maps a single line
	// to roughly `targetLineHeight` world units. This is the size short text
	// will use unchanged.
	const baseFontPx = 220;
	const pxToWorld = o.targetLineHeight / baseFontPx;

	// Step 2: measure the longest line at base font size to see if we exceed
	// the max world width. If so, shrink the font.
	ctx.font = `${o.fontWeight} ${baseFontPx}px ${o.fontFamily}`;
	let widestPx = 0;
	for (const line of lines) {
		const w = ctx.measureText(line).width;
		if (w > widestPx) widestPx = w;
	}
	const widestWorldAtBase = widestPx * pxToWorld;
	const widthShrink = widestWorldAtBase > o.maxWorldWidth
		? o.maxWorldWidth / widestWorldAtBase
		: 1.0;

	// Also bound by available canvas pixels — the rasterizer needs the text
	// to fit on the offscreen canvas, otherwise it gets clipped.
	const canvasFitW = widestPx > 0 ? (canvasW * 0.92) / widestPx : 1.0;
	const totalLines = lines.length;
	const canvasFitH = (canvasH * 0.85) / (totalLines * baseFontPx * 1.15);
	const canvasShrink = Math.min(canvasFitW, canvasFitH, 1.0);

	const shrink = Math.min(widthShrink, canvasShrink);
	const fontPx = Math.max(24, Math.floor(baseFontPx * shrink));

	// Step 3: render at the chosen font size, sample, and map pixels to world
	// using a *single* ratio derived from the actual font. Short text gets
	// `pxToWorld` (baseFontPx → targetLineHeight). Shrunk text gets a
	// proportionally smaller world-per-pixel so the world height of each line
	// stays at `targetLineHeight * shrink`, NOT enlarged to fill the frame.
	const effectivePxToWorld = pxToWorld * (fontPx / baseFontPx) / shrink;
	// The intent: render at fontPx but interpret each pixel as
	// (targetLineHeight / baseFontPx) world units — independent of shrinkage.
	// So just use `pxToWorld` directly for the final mapping.
	const worldScale = pxToWorld;
	void effectivePxToWorld; // kept for clarity; not needed

	ctx.font = `${o.fontWeight} ${fontPx}px ${o.fontFamily}`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = '#fff';
	const lineHeight = fontPx * 1.15;
	const totalH = (lines.length - 1) * lineHeight;
	for (let i = 0; i < lines.length; i++) {
		const y = canvasH / 2 - totalH / 2 + i * lineHeight;
		ctx.fillText(lines[i], canvasW / 2, y);
	}

	const data = ctx.getImageData(0, 0, canvasW, canvasH).data;

	// Find the inked bounding box.
	let minX = canvasW,
		maxX = 0,
		minY = canvasH,
		maxY = 0;
	const stride = 4;
	for (let y = 0; y < canvasH; y++) {
		for (let x = 0; x < canvasW; x++) {
			const idx = (y * canvasW + x) * stride;
			if (data[idx] > 32) {
				if (x < minX) minX = x;
				if (x > maxX) maxX = x;
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
		}
	}
	if (maxX <= minX || maxY <= minY) {
		return { positions: new Float32Array(0), count: 0, extentX: 0, extentY: 0 };
	}

	const inkW = maxX - minX;
	const inkH = maxY - minY;

	// Sample step tuned to hit the target particle count.
	const inkArea = inkW * inkH;
	const step = Math.max(1, Math.round(Math.sqrt((inkArea * 0.32) / o.targetCount)));

	const points: number[] = [];
	const cx = (minX + maxX) / 2;
	const cy = (minY + maxY) / 2;

	for (let y = minY; y <= maxY; y += step) {
		for (let x = minX; x <= maxX; x += step) {
			const idx = (y * canvasW + x) * stride;
			if (data[idx] > 64) {
				const jx = (Math.random() - 0.5) * o.jitter * step;
				const jy = (Math.random() - 0.5) * o.jitter * step;
				const wx = (x - cx + jx) * worldScale;
				const wy = -(y - cy + jy) * worldScale;
				points.push(wx, wy, 0);
			}
		}
	}

	const count = points.length / 3;
	const positions = new Float32Array(points);
	const extentX = (inkW * worldScale) / 2;
	const extentY = (inkH * worldScale) / 2;
	return { positions, count, extentX, extentY };
}

/**
 * Ensure we always emit exactly `desiredCount` particles by either resampling
 * (duplicating with offset) or trimming. Particle systems prefer fixed-size
 * buffers; this saves us from rebuilding geometry when text changes.
 */
export function resampleToCount(
	src: SampleResult,
	desiredCount: number,
	jitter = 0.02
): Float32Array {
	const out = new Float32Array(desiredCount * 3);
	if (src.count === 0) {
		for (let i = 0; i < desiredCount; i++) {
			out[i * 3] = (Math.random() - 0.5) * 4;
			out[i * 3 + 1] = (Math.random() - 0.5) * 4;
			out[i * 3 + 2] = 0;
		}
		return out;
	}
	for (let i = 0; i < desiredCount; i++) {
		const src_i = i % src.count;
		const sx = src.positions[src_i * 3];
		const sy = src.positions[src_i * 3 + 1];
		const sz = src.positions[src_i * 3 + 2];
		const j = i >= src.count ? jitter * 3 : jitter;
		out[i * 3] = sx + (Math.random() - 0.5) * j;
		out[i * 3 + 1] = sy + (Math.random() - 0.5) * j;
		out[i * 3 + 2] = sz + (Math.random() - 0.5) * j;
	}
	return out;
}
