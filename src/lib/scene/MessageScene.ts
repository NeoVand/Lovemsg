/**
 * MessageScene — owns the WebGPU renderer, the instanced particle sprite,
 * the ambient environment layer, the post-processing chain, and the
 * animation loop. Exposes a tiny imperative API the UI calls when
 * text / effect / palette / speed / ambient changes.
 *
 * Falls back to WebGL through `WebGPURenderer({ forceWebGL: true })` when
 * the browser doesn't expose `navigator.gpu`. The TSL graph compiles to
 * either WGSL or GLSL transparently, so the effects look identical.
 *
 * Pipeline:
 *   sprite (text) + sprite (ambient) → scene pass
 *     → AfterImageNode (motion-blur trails)
 *     → BloomNode (glow)
 *     → screen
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
import { instancedDynamicBufferAttribute, nodeObject, pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { afterImage } from 'three/addons/tsl/display/AfterImageNode.js';
import { buildEffect, type EffectMaterial } from './effects';
import { buildAmbient, type AmbientLayer } from './ambient';
import type { Ambient, EffectId, Palette, Speed } from '../payload';
import { PALETTES } from '../palettes';
import { SPEED_DURATIONS, SPEED_LATENCY } from '../payload';
import { resampleToCount, sampleText } from '../text-sampler';

const PARTICLE_COUNT = 24000;

export interface MessageSceneState {
	text: string;
	effect: EffectId;
	palette: Palette;
	speed: Speed;
	ambient: Ambient;
}

export class MessageScene {
	private readonly canvas: HTMLCanvasElement;
	private renderer!: WebGPURenderer;
	private scene = new Scene();
	private camera!: PerspectiveCamera;
	private sprite: Sprite | null = null;
	private effectMat: EffectMaterial | null = null;
	private postPipe: RenderPipeline | null = null;
	private ambient: AmbientLayer | null = null;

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
	private cameraOrigin = { x: 0, y: 0, z: 10 };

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

		// Per-instance attributes for the main text sprite.
		this.targetAttr = new InstancedBufferAttribute(new Float32Array(PARTICLE_COUNT * 3), 3);
		this.targetAttr.setUsage(DynamicDrawUsage);
		this.seedAttr = new InstancedBufferAttribute(new Float32Array(PARTICLE_COUNT), 1);
		// TSL's `hash(x)` calls `x.toUint()` first, which truncates any float in
		// [0, 1) to 0. So we must pass *large* float seeds — otherwise all
		// particles get the same hash and the system collapses. Spread the seeds
		// across ~1M with jitter so every particle hashes to a distinct uint32.
		for (let i = 0; i < PARTICLE_COUNT; i++) {
			this.seedAttr.array[i] = i * 41.0 + Math.random() * 7919.0;
		}
		this.seedAttr.needsUpdate = true;

		this.targetNode = instancedDynamicBufferAttribute(this.targetAttr, 'vec3');
		this.seedNode = instancedDynamicBufferAttribute(this.seedAttr, 'float');

		this.applyEffect();
		this.applyText();

		this.sprite = new Sprite(this.effectMat!.material);
		this.sprite.count = PARTICLE_COUNT;
		this.sprite.frustumCulled = false;
		this.scene.add(this.sprite);

		this.installAmbient();

		// Post-processing: trails → bloom → screen. Trails use AfterImageNode
		// with a moderate damp so steady state isn't smeared but in-flight
		// motion gets soft streaks.
		try {
			this.postPipe = new RenderPipeline(this.renderer);
			const scenePass = pass(this.scene, this.camera);
			const sceneColor = scenePass.getTextureNode('output');
			// Damp 0.55 — trail completely clears in ~6 frames (~100ms at 60fps).
			// Strong-enough damping was needed because the previous frame's
			// settled text was otherwise "ghosting" through a restartEntry and
			// making the new entry look pre-formed.
			// `nodeObject` exposes the fluent API; TSL's overloaded types
			// don't survive the AfterImageNode→ShaderNodeObject coercion, so
			// cast to `any` for the chain that follows.
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const trailed = nodeObject(afterImage(sceneColor, 0.55)) as any;
			// strength, radius, threshold — tighter bloom keeps the smaller
			// particles reading as sharp dots rather than glow blobs while
			// preserving the soft halo around the whole text.
			const glow = bloom(trailed, 0.32, 0.55, 0.68);
			this.postPipe.outputNode = trailed.add(glow);
		} catch (err) {
			console.warn('lovemsg: post FX unavailable, falling back to plain render', err);
			this.postPipe = null;
		}

		this.resizeObserver = new ResizeObserver(() => this.handleResize());
		this.resizeObserver.observe(this.canvas);

		this.clockStart = performance.now();
		this.entryStart = this.clockStart;
		this.tick();
	}

	private installAmbient() {
		// Detach previous, install new based on current ambient/palette.
		if (this.ambient) {
			if (this.ambient.sprite) this.scene.remove(this.ambient.sprite);
			this.ambient.dispose();
		}
		const layer = buildAmbient(this.state.ambient, PALETTES[this.state.palette]);
		if (layer.sprite) this.scene.add(layer.sprite);
		this.ambient = layer;
	}

	private applyEffect() {
		const prev = this.effectMat;
		this.effectMat = buildEffect(
			this.state.effect,
			this.state.palette,
			this.targetNode,
			this.seedNode
		);
		// Push the speed-derived latency into the new material right away.
		this.effectMat.uniforms.latency.value = SPEED_LATENCY[this.state.speed];
		if (this.sprite) this.sprite.material = this.effectMat.material;
		if (prev) prev.material.dispose();
	}

	private applyText() {
		const sample = sampleText(this.state.text, {
			targetCount: PARTICLE_COUNT,
			maxWorldWidth: 9.0
		});
		const buf = resampleToCount(sample, PARTICLE_COUNT, 0.015);
		(this.targetAttr.array as Float32Array).set(buf);
		this.targetAttr.needsUpdate = true;

		// Frame the camera so the message fits.
		const fov = (this.camera.fov * Math.PI) / 180;
		const vFit = Math.max(sample.extentY * 2 + 1.0, 3.0) / 2 / Math.tan(fov / 2);
		const hFit =
			Math.max(sample.extentX * 2 + 1.5, 4.0) / 2 / Math.tan(fov / 2) / this.camera.aspect;
		const desired = Math.max(vFit, hFit, 8);
		const z = Math.min(Math.max(desired, 7), 22);
		this.camera.position.z = z;
		this.cameraOrigin = { x: 0, y: 0, z };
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
		// Rebuild guarantees the palette propagates even if uniform color
		// updates don't take effect (was a real bug pre-refactor).
		this.applyEffect();
		this.ambient?.setPalette(PALETTES[palette]);
	}

	setSpeed(speed: Speed) {
		if (speed === this.state.speed) return;
		this.state.speed = speed;
		if (this.effectMat) this.effectMat.uniforms.latency.value = SPEED_LATENCY[speed];
		this.restartEntry();
	}

	setAmbient(ambient: Ambient) {
		if (ambient === this.state.ambient) return;
		this.state.ambient = ambient;
		this.installAmbient();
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
		const elapsedTotal = (now - this.clockStart) / 1000;
		const duration = SPEED_DURATIONS[this.state.speed];
		const tEntry = Math.min((now - this.entryStart) / 1000 / duration, 1);
		if (this.effectMat) this.effectMat.uniforms.progress.value = tEntry;

		// Slow camera drift — a small lissajous orbit around the framing
		// distance. Gives a sense of being in a 3D space without distracting
		// from the message. Period ~22s.
		const driftA = elapsedTotal * 0.28;
		const driftB = elapsedTotal * 0.19;
		const dx = Math.sin(driftA) * 0.35;
		const dy = Math.sin(driftB + 1.1) * 0.18;
		this.camera.position.set(
			this.cameraOrigin.x + dx,
			this.cameraOrigin.y + dy,
			this.cameraOrigin.z
		);
		this.camera.lookAt(0, 0, 0);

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
		if (this.ambient?.sprite) this.scene.remove(this.ambient.sprite);
		this.ambient?.dispose();
		this.postPipe = null;
		this.renderer?.dispose();
	}
}
