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

export type EffectId =
	| 'nebula'
	| 'galaxy'
	| 'fireworks'
	| 'aurora'
	| 'phoenix';

export interface Payload {
	/** Message text. Newlines allowed. */
	t: string;
	/** Effect id. */
	e: EffectId;
	/** Palette id. */
	p: Palette;
	/** Optional sender name. */
	f?: string;
}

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
