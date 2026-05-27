<script lang="ts">
	import { onMount } from 'svelte';
	import { MessageScene, type MessageSceneState } from './scene/MessageScene';
	import type { Ambient, Easing, EffectId, Palette, Speed } from './payload';

	interface Props {
		text: string;
		effect: EffectId;
		palette: Palette;
		speed: Speed;
		ambient: Ambient;
		easing: Easing;
		class?: string;
	}

	// `effect` is renamed locally to avoid clashing with the `$effect` rune.
	let {
		text,
		effect: effectProp,
		palette,
		speed,
		ambient,
		easing,
		class: className = ''
	}: Props = $props();

	let canvasEl: HTMLCanvasElement | undefined = $state();
	// `scene` is reactive state so `$effect`s downstream re-fire when it
	// transitions from null → ready, even if their other deps haven't changed.
	let scene: MessageScene | null = $state(null);
	let error: string | null = $state(null);

	onMount(() => {
		if (!canvasEl) return;
		const initial: MessageSceneState = {
			text,
			effect: effectProp,
			palette,
			speed,
			ambient,
			easing
		};
		const s = new MessageScene(canvasEl, initial);
		s.init().then(
			() => {
				scene = s;
				// dev-only debug hook so we can inspect uniforms from the console
				if (typeof window !== 'undefined' && import.meta.env?.DEV) {
					(window as unknown as { __scene?: unknown }).__scene = s;
				}
			},
			(err) => {
				console.error('lovemsg: scene init failed', err);
				error = 'Your browser may not support WebGL or WebGPU. Try Chrome / Edge / Safari.';
			}
		);
		return () => {
			scene?.dispose();
			scene = null;
		};
	});

	// Push state into the scene when props OR scene change. The `scene`
	// dependency ensures the very first sync runs once init() resolves.
	$effect(() => {
		if (!scene) return;
		scene.setText(text);
	});
	$effect(() => {
		if (!scene) return;
		scene.setEffect(effectProp);
	});
	$effect(() => {
		if (!scene) return;
		scene.setPalette(palette);
	});
	$effect(() => {
		if (!scene) return;
		scene.setSpeed(speed);
	});
	$effect(() => {
		if (!scene) return;
		scene.setAmbient(ambient);
	});
	$effect(() => {
		if (!scene) return;
		scene.setEasing(easing);
	});

	export function replay() {
		scene?.restartEntry();
	}
</script>

<div class="msg-canvas-root {className}">
	<canvas bind:this={canvasEl}></canvas>
	{#if error}
		<div class="error">{error}</div>
	{/if}
</div>

<style>
	.msg-canvas-root {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
	.error {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		color: #ffd9d9;
		background: rgba(120, 20, 40, 0.4);
		padding: 1rem 1.5rem;
		border-radius: 0.75rem;
		font-size: 0.9rem;
		max-width: 80vw;
		text-align: center;
		backdrop-filter: blur(8px);
	}
</style>
