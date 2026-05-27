<script lang="ts">
	import { onMount } from 'svelte';
	import Composer from '$lib/Composer.svelte';
	import Viewer from '$lib/Viewer.svelte';
	import MessageCanvas from '$lib/MessageCanvas.svelte';
	import {
		readPayloadFromHash,
		type Ambient,
		type Easing,
		type EffectId,
		type Palette,
		type Payload,
		type Speed
	} from '$lib/payload';
	import { PALETTES } from '$lib/palettes';

	type Mode = 'compose' | 'view';

	const DEFAULTS: Required<Pick<Payload, 't' | 'e' | 'p' | 's' | 'a' | 'k'>> = {
		t: 'I made this for you',
		e: 'rain',
		p: 'aurora',
		s: 1,
		a: 1,
		k: 0
	};

	let mode: Mode = $state('compose');
	// Whether the current view-mode session was reached from the Preview
	// toggle in compose (true) vs. arrived via a shared URL (false). This
	// only affects button labels.
	let isPreview = $state(false);
	let text = $state(DEFAULTS.t);
	let effect: EffectId = $state(DEFAULTS.e);
	let palette: Palette = $state(DEFAULTS.p);
	let speed: Speed = $state(DEFAULTS.s);
	let ambient: Ambient = $state(DEFAULTS.a);
	let easing: Easing = $state(DEFAULTS.k);
	let from = $state('');
	let canvas: MessageCanvas | undefined = $state();
	let bootDone = $state(false);

	onMount(() => {
		readPayloadFromHash().then((payload) => {
			if (payload) {
				text = payload.t;
				effect = payload.e;
				palette = payload.p;
				if (payload.s !== undefined) speed = payload.s;
				if (payload.a !== undefined) ambient = payload.a;
				if (payload.k !== undefined) easing = payload.k;
				from = payload.f ?? '';
				mode = 'view';
				isPreview = false;
			} else {
				mode = 'compose';
			}
			bootDone = true;
		});

		const onHash = () => {
			readPayloadFromHash().then((p) => {
				if (p) {
					text = p.t;
					effect = p.e;
					palette = p.p;
					if (p.s !== undefined) speed = p.s;
					if (p.a !== undefined) ambient = p.a;
					if (p.k !== undefined) easing = p.k;
					from = p.f ?? '';
					mode = 'view';
					isPreview = false;
					canvas?.replay();
				} else {
					mode = 'compose';
				}
			});
		};
		window.addEventListener('hashchange', onHash);
		return () => window.removeEventListener('hashchange', onHash);
	});

	function handleChange(patch: Partial<Pick<Payload, 't' | 'e' | 'p' | 'f' | 's' | 'a' | 'k'>>) {
		if (patch.t !== undefined) text = patch.t;
		if (patch.e !== undefined) effect = patch.e;
		if (patch.p !== undefined) palette = patch.p;
		if (patch.f !== undefined) from = patch.f;
		if (patch.s !== undefined) speed = patch.s;
		if (patch.a !== undefined) ambient = patch.a;
		if (patch.k !== undefined) easing = patch.k;
	}

	function enterPreview() {
		// Don't change the URL — preview is just an editor-side hide-the-chrome
		// toggle so the author can see what recipients will see.
		isPreview = true;
		mode = 'view';
		canvas?.replay();
	}

	function exitToCompose() {
		// If the URL carries a payload (e.g., recipient arriving via share link),
		// clear it so refreshing keeps them in compose with the in-memory state.
		if (window.location.hash) {
			history.pushState({}, '', window.location.pathname + window.location.search);
		}
		isPreview = false;
		mode = 'compose';
	}

	function replay() {
		canvas?.replay();
	}

	const bg = $derived(PALETTES[palette].bg);
</script>

<svelte:head>
	<title>Lovemsg — say it with light</title>
	<meta
		name="description"
		content="Compose a beautiful, sharable message of light and particles. The whole message lives in the URL — no servers, no accounts."
	/>
	<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
	<meta name="theme-color" content="#04030b" />
</svelte:head>

<div class="app" style:--bg={bg}>
	<MessageCanvas bind:this={canvas} {text} {effect} {palette} {speed} {ambient} {easing} />

	<div class="chrome" class:hidden={!bootDone}>
		{#if mode === 'view'}
			<Viewer {from} {isPreview} onEdit={exitToCompose} onReplay={replay} />
		{:else}
			<div class="compose-wrap">
				<div class="top-bar">
					<div class="brand" aria-hidden="true">
						<span class="brand-dot"></span>
						<span class="brand-name">lovemsg</span>
					</div>
					<button
						type="button"
						class="preview-pill"
						onclick={enterPreview}
						aria-label="Preview what recipients will see"
						title="Preview what recipients will see"
					>
						<svg
							width="14"
							height="14"
							viewBox="0 0 16 16"
							fill="none"
							stroke="currentColor"
							stroke-width="1.5"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M1 8c2-3.5 4.5-5 7-5s5 1.5 7 5c-2 3.5-4.5 5-7 5S3 11.5 1 8Z" />
							<circle cx="8" cy="8" r="2" />
						</svg>
						<span>Preview</span>
					</button>
				</div>
				<div class="composer-dock">
					<Composer
						{text}
						{effect}
						{palette}
						{from}
						{speed}
						{ambient}
						{easing}
						onChange={handleChange}
						onReplay={replay}
					/>
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	.app {
		position: fixed;
		inset: 0;
		background: var(--bg, radial-gradient(120% 80% at 50% 0%, #0a1a3a 0%, #03060e 70%));
		transition: background 0.8s ease;
		overflow: hidden;
	}
	.app::after {
		content: '';
		position: absolute;
		inset: 0;
		background:
			radial-gradient(120% 100% at 50% 110%, rgba(0, 0, 0, 0.55), transparent 60%),
			radial-gradient(80% 60% at 50% -20%, rgba(255, 255, 255, 0.04), transparent 60%);
		pointer-events: none;
	}
	.chrome {
		position: absolute;
		inset: 0;
		pointer-events: none;
		opacity: 1;
		transition: opacity 0.35s ease;
	}
	.chrome.hidden {
		opacity: 0;
	}
	.compose-wrap {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 1.5rem 1.25rem max(1.25rem, env(safe-area-inset-bottom));
	}
	.top-bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
	}
	.brand {
		pointer-events: none;
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		color: rgba(245, 245, 255, 0.85);
		font: 600 14px/1 system-ui, -apple-system, sans-serif;
		letter-spacing: 0.06em;
		text-transform: lowercase;
	}
	.brand-dot {
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: radial-gradient(circle at 30% 30%, #fff, #ffb56b 70%, #ff6e7f);
		box-shadow: 0 0 12px rgba(255, 180, 120, 0.7);
	}
	.preview-pill {
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.4rem 0.75rem 0.4rem 0.65rem;
		border-radius: 999px;
		background: rgba(14, 16, 28, 0.45);
		border: 1px solid rgba(255, 255, 255, 0.1);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		color: rgba(245, 245, 255, 0.78);
		font: 600 12px/1 system-ui, -apple-system, sans-serif;
		letter-spacing: 0.02em;
		cursor: pointer;
		transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
	}
	.preview-pill:hover {
		background: rgba(28, 30, 50, 0.65);
		color: #fff;
		border-color: rgba(255, 255, 255, 0.22);
	}
	.preview-pill svg {
		opacity: 0.85;
	}
	.composer-dock {
		display: flex;
		justify-content: center;
		pointer-events: auto;
	}
</style>
