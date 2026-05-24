/**
 * Rasterize text on a 2D canvas and sample opaque pixels into a set of 3D
 * "target positions" that particles can be aimed at.
 *
 * The output is centered on the origin and scaled so the message comfortably
 * fits a target world-space width. Y is flipped so canvas-down becomes
 * world-down, which matches the camera's natural orientation.
 */

export interface SampleOptions {
	/** Approximate number of particles to return. The sampler tunes step size to hit this. */
	targetCount: number;
	/** Maximum world-space width of the rendered text. */
	worldWidth: number;
	/** Font family fallback chain. */
	fontFamily: string;
	/** Font weight. */
	fontWeight: number | string;
	/** Optional small jitter to break sampling-grid artifacts. */
	jitter: number;
}

const DEFAULTS: SampleOptions = {
	targetCount: 30000,
	worldWidth: 9,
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

function fitFontSize(
	ctx: OffscreenCanvasRenderingContext2D,
	lines: string[],
	maxWidth: number,
	maxHeight: number,
	family: string,
	weight: number | string
): number {
	let size = Math.min(maxHeight / Math.max(lines.length, 1), 360);
	for (let attempt = 0; attempt < 12; attempt++) {
		ctx.font = `${weight} ${size}px ${family}`;
		let widest = 0;
		for (const line of lines) {
			const w = ctx.measureText(line).width;
			if (w > widest) widest = w;
		}
		const totalHeight = lines.length * size * 1.15;
		if (widest <= maxWidth && totalHeight <= maxHeight) break;
		const scaleW = widest > 0 ? maxWidth / widest : 1;
		const scaleH = maxHeight / totalHeight;
		size = Math.floor(size * Math.min(scaleW, scaleH) * 0.97);
		if (size < 24) {
			size = 24;
			break;
		}
	}
	return size;
}

export function sampleText(text: string, opts: Partial<SampleOptions> = {}): SampleResult {
	const o = { ...DEFAULTS, ...opts };
	const raw = text.trim().length === 0 ? 'hello' : text;
	const lines = raw.split('\n').slice(0, 6);

	// Render at high resolution so the sampling grid has fidelity.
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

	const fontSize = fitFontSize(ctx, lines, canvasW * 0.92, canvasH * 0.85, o.fontFamily, o.fontWeight);

	ctx.font = `${o.fontWeight} ${fontSize}px ${o.fontFamily}`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = '#fff';
	const lineHeight = fontSize * 1.15;
	const totalH = (lines.length - 1) * lineHeight;
	for (let i = 0; i < lines.length; i++) {
		const y = canvasH / 2 - totalH / 2 + i * lineHeight;
		ctx.fillText(lines[i], canvasW / 2, y);
	}

	const data = ctx.getImageData(0, 0, canvasW, canvasH).data;

	// Find the inked bounding box for accurate centering and scaling.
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

	// Pick a sampling step so the produced count is near the target.
	const inkArea = inkW * inkH;
	let step = Math.max(1, Math.round(Math.sqrt((inkArea * 0.32) / o.targetCount)));

	// Collect.
	const points: number[] = [];
	const worldScale = o.worldWidth / inkW;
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
		// Scatter as a fallback so the buffer isn't all zeros.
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
