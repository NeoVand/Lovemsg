/**
 * Compact, URL-safe encoding for the message payload.
 *
 * Encoding pipeline: JSON → UTF-8 → gzip (CompressionStream) → base64url.
 * The whole payload lives in the URL hash, so it never hits the server —
 * perfect for static hosting.
 */

export type Palette =
	| 'aurora'
	| 'sunset'
	| 'rose'
	| 'ocean'
	| 'gold'
	| 'mono';

export type EffectId = 'rain' | 'swirl' | 'bloom' | 'stream' | 'magnet';

/** Entry speed: 0 = patient (~6s), 1 = balanced (~4s), 2 = snappy (~2.5s). */
export type Speed = 0 | 1 | 2;
/** Ambient density: 0 = void, 1 = subtle, 2 = atmospheric. */
export type Ambient = 0 | 1 | 2;
/** Easing curve for the entry animation.
 *   0 = Soft     (smootherstep, deep ease at endpoints — default, no overshoot)
 *   1 = Settle   (ease-out cubic, fast start + cushioned landing — no overshoot)
 *   2 = Bounce   (back ease-out, ~10% overshoot then settles)
 *   3 = Spring   (damped harmonic oscillator, ~30% overshoot with multiple
 *                 oscillations before settling — very bouncy)
 */
export type Easing = 0 | 1 | 2 | 3;

export interface Payload {
	/** Message text. Newlines allowed. */
	t: string;
	/** Effect id. */
	e: EffectId;
	/** Palette id. */
	p: Palette;
	/** Optional sender name. */
	f?: string;
	/** Entry-animation speed. Defaults to 1 (balanced). */
	s?: Speed;
	/** Ambient environment level. Defaults to 1 (subtle). */
	a?: Ambient;
	/** Easing curve. Defaults to 2 (Soft). */
	k?: Easing;
}

export const SPEED_LABELS: Record<Speed, string> = {
	0: 'Patient',
	1: 'Balanced',
	2: 'Snappy'
};
/** Entry duration in seconds, indexed by speed. */
export const SPEED_DURATIONS: Record<Speed, number> = {
	0: 6.0,
	1: 4.0,
	2: 2.5
};
/** Latency factor: how much per-particle stagger to apply. Higher = more spread. */
export const SPEED_LATENCY: Record<Speed, number> = {
	0: 0.7,
	1: 0.55,
	2: 0.35
};

export const AMBIENT_LABELS: Record<Ambient, string> = {
	0: 'None',
	1: 'Subtle',
	2: 'Atmospheric'
};

export const EASING_LABELS: Record<Easing, string> = {
	0: 'Soft',
	1: 'Settle',
	2: 'Bounce',
	3: 'Spring'
};

const HASH_PREFIX = '#m=';

function toBase64Url(bytes: Uint8Array): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
	const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
	const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([bytes as BlobPart])
		.stream()
		.pipeThrough(new DecompressionStream('gzip'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodePayload(p: Payload): Promise<string> {
	const json = JSON.stringify(p);
	const compressed = await gzip(new TextEncoder().encode(json));
	return toBase64Url(compressed);
}

export async function decodePayload(encoded: string): Promise<Payload> {
	const compressed = fromBase64Url(encoded);
	const json = new TextDecoder().decode(await gunzip(compressed));
	const obj = JSON.parse(json) as Payload;
	if (typeof obj.t !== 'string' || typeof obj.e !== 'string' || typeof obj.p !== 'string') {
		throw new Error('Invalid payload');
	}
	// Coerce/default optional knobs so older links keep working.
	if (obj.s !== 0 && obj.s !== 1 && obj.s !== 2) obj.s = 1;
	if (obj.a !== 0 && obj.a !== 1 && obj.a !== 2) obj.a = 1;
	if (obj.k !== 0 && obj.k !== 1 && obj.k !== 2 && obj.k !== 3) obj.k = 0;
	return obj;
}

/** Read the payload from `window.location.hash`, or `null` if there's nothing valid. */
export async function readPayloadFromHash(): Promise<Payload | null> {
	if (typeof window === 'undefined') return null;
	const h = window.location.hash;
	if (!h.startsWith(HASH_PREFIX)) return null;
	try {
		return await decodePayload(h.slice(HASH_PREFIX.length));
	} catch (err) {
		console.warn('lovemsg: failed to decode payload from hash', err);
		return null;
	}
}

export async function buildShareUrl(p: Payload, origin?: string): Promise<string> {
	const base = origin ?? (typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '');
	return `${base}${HASH_PREFIX}${await encodePayload(p)}`;
}
