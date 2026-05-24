/**
 * MessageScene — owns the WebGPU renderer, the instanced particle sprite,
 * the post-processing chain, and the animation loop. Exposes a tiny
 * imperative API the UI calls when text / effect / palette changes.
 *
 * Falls back to WebGL through `WebGPURenderer({ forceWebGL: true })` when
 * the browser doesn't expose `navigator.gpu`. The TSL graph compiles to
 * either WGSL or GLSL transparently, so the effects look identical.
 *
 * We render N particles as a single instanced `Sprite` (with custom
 * `count`). Each instance carries its own `target` and `seed` via
 * `InstancedBufferAttribute`s; the effect's TSL graph drives world-space
 * positions and per-fragment color from there.
 */

import {
	Color,
	DynamicDrawUsage,
	InstancedBufferAttribute,
	PerspectiveCamera,
	RenderPipeline,
	Scene,
	Sprite,
	WebGPURenderer
} from 'three/webgpu';
import { instancedDynamicBufferAttribute, pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { buildEffect, type EffectMaterial } from './effects';
import type { EffectId, Palette } from '../payload';
import { PALETTES } from '../palettes';
import { resampleToCount, sampleText } from '../text-sampler';

const PARTICLE_COUNT = 24000;
/** Seconds for the entry animation. */
const ENTRY_DURATION = 2.6;

export interface MessageSceneState {
	text: string;
	effect: EffectId;
	palette: Palette;
}

export class MessageScene {
	private readonly canvas: HTMLCanvasElement;
	private renderer!: WebGPURenderer;
	private scene = new Scene();
	private camera!: PerspectiveCamera;
	private sprite: Sprite | null = null;
	private effectMat: EffectMaterial | null = null;
	private postPipe: RenderPipeline | null = null;

	private targetAttr!: InstancedBufferAttribute;
	private seedAttr!: InstancedBufferAttribute;
	private targetNode: ReturnType<typeof instancedDynamicBufferAttribute> | null = null;
	private seedNode: ReturnType<typeof instancedDynamicBufferAttribute> | null = null;

	private state: MessageSceneState;
	private entryStart = 0;
	private rafId: number | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private clockStart = 0;
	private disposed = false;

	constructor(canvas: HTMLCanvasElement, initial: MessageSceneState) {
		this.canvas = canvas;
		this.state = { ...initial };
	}

	async init(): Promise<void> {
		const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator;
		this.renderer = new WebGPURenderer({
			canvas: this.canvas,
			antialias: true,
			alpha: true,
			forceWebGL: !hasWebGPU
		});
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		const rect = this.canvas.getBoundingClientRect();
		this.renderer.setSize(rect.width, rect.height, false);
		this.renderer.setClearColor(new Color(0x000000), 0);
		await this.renderer.init();

		this.camera = new PerspectiveCamera(45, rect.width / rect.height, 0.1, 100);
		this.camera.position.set(0, 0, 10);
		this.camera.lookAt(0, 0, 0);

		this.scene = new Scene();

		// Per-instance attributes.
		this.targetAttr = new InstancedBufferAttribute(new Float32Array(PARTICLE_COUNT * 3), 3);
		this.targetAttr.setUsage(DynamicDrawUsage);
		this.seedAttr = new InstancedBufferAttribute(new Float32Array(PARTICLE_COUNT), 1);
		for (let i = 0; i < PARTICLE_COUNT; i++) {
			this.seedAttr.array[i] = Math.random();
		}
		this.seedAttr.needsUpdate = true;

		// TSL nodes that read each instance's data.
		this.targetNode = instancedDynamicBufferAttribute(this.targetAttr, 'vec3');
		this.seedNode = instancedDynamicBufferAttribute(this.seedAttr, 'float');

		this.applyEffect();
		this.applyText();

		this.sprite = new Sprite(this.effectMat!.material);
		// Setting `count` is what triggers Three.js to render this Sprite as
		// `count` instanced quads instead of just one.
		this.sprite.count = PARTICLE_COUNT;
		this.sprite.frustumCulled = false;
		this.scene.add(this.sprite);

		// Post-processing: bloom for that magical glow.
		try {
			this.postPipe = new RenderPipeline(this.renderer);
			const scenePass = pass(this.scene, this.camera);
			const sceneColor = scenePass.getTextureNode('output');
			// strength, radius, threshold — keep bloom subtle so palette colors don't blow out.
			const bloomPass = bloom(sceneColor, 0.45, 0.7, 0.55);
			this.postPipe.outputNode = sceneColor.add(bloomPass);
		} catch (err) {
			console.warn('lovemsg: bloom unavailable, rendering without it', err);
			this.postPipe = null;
		}

		this.resizeObserver = new ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(this.canvas);

		this.clockStart = performance.now();
		this.entryStart = this.clockStart;
		this.tick();
	}

	private applyEffect() {
		const prev = this.effectMat;
		this.effectMat = buildEffect(
			this.state.effect,
			this.state.palette,
			this.targetNode,
			this.seedNode
		);
		if (this.sprite) this.sprite.material = this.effectMat.material;
		if (prev) prev.material.dispose();
	}

	private applyPaletteOnly() {
		if (!this.effectMat) return;
		const p = PALETTES[this.state.palette];
		this.effectMat.uniforms.palette0.value = p.stops[0];
		this.effectMat.uniforms.palette1.value = p.stops[1];
		this.effectMat.uniforms.palette2.value = p.stops[2];
		this.effectMat.uniforms.palette3.value = p.stops[3];
	}

	private applyText() {
		const sample = sampleText(this.state.text, {
			targetCount: PARTICLE_COUNT,
			worldWidth: 9.0
		});
		const buf = resampleToCount(sample, PARTICLE_COUNT, 0.015);
		(this.targetAttr.array as Float32Array).set(buf);
		this.targetAttr.needsUpdate = true;

		// Frame the camera so the message fits.
		const fov = (this.camera.fov * Math.PI) / 180;
		const vFit = Math.max(sample.extentY * 2 + 1.0, 3.0) / 2 / Math.tan(fov / 2);
		const hFit = Math.max(sample.extentX * 2 + 1.5, 4.0) / 2 / Math.tan(fov / 2) / this.camera.aspect;
		const desired = Math.max(vFit, hFit, 8);
		this.camera.position.z = Math.min(Math.max(desired, 7), 22);
	}

	setText(text: string) {
		if (text === this.state.text) return;
		this.state.text = text;
		this.applyText();
		this.restartEntry();
	}

	setEffect(effect: EffectId) {
		if (effect === this.state.effect) return;
		this.state.effect = effect;
		this.applyEffect();
		this.restartEntry();
	}

	setPalette(palette: Palette) {
		if (palette === this.state.palette) return;
		this.state.palette = palette;
		// Try the cheap path first (uniform-only update); rebuild the material
		// if something about the uniform pipeline drops the change.
		this.applyPaletteOnly();
		// Rebuild guarantees the palette propagates even if uniform updates
		// don't take effect (e.g., color-uniform handling quirks). It's cheap
		// enough — the geometry and instance attributes stay put.
		this.applyEffect();
	}

	restartEntry() {
		this.entryStart = performance.now();
		if (this.effectMat) this.effectMat.uniforms.progress.value = 0;
	}

	private handleResize() {
		if (!this.renderer || !this.camera) return;
		const rect = this.canvas.getBoundingClientRect();
		if (rect.width === 0 || rect.height === 0) return;
		this.camera.aspect = rect.width / rect.height;
		this.camera.updateProjectionMatrix();
		this.renderer.setSize(rect.width, rect.height, false);
		this.applyText();
	}

	private tick = () => {
		if (this.disposed) return;
		const now = performance.now();
		const tEntry = Math.min((now - this.entryStart) / 1000 / ENTRY_DURATION, 1);
		const eased = tEntry * tEntry * (3 - 2 * tEntry);
		if (this.effectMat) this.effectMat.uniforms.progress.value = eased;

		if (this.postPipe) this.postPipe.render();
		else this.renderer.render(this.scene, this.camera);

		this.rafId = requestAnimationFrame(this.tick);
	};

	dispose() {
		this.disposed = true;
		if (this.rafId !== null) cancelAnimationFrame(this.rafId);
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		if (this.sprite) this.scene.remove(this.sprite);
		this.effectMat?.material.dispose();
		this.postPipe = null;
		this.renderer?.dispose();
	}
}
