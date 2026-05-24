/**
 * Ambient environment layer — a second, low-density particle system that
 * lives behind the message. It exists to break the void: a slow curl-noise
 * drift through depth, very low alpha, very small particles. The viewer
 * registers it as atmosphere, not as content.
 *
 * Two intensities:
 *   1 = subtle      ~5k motes, mostly invisible
 *   2 = atmospheric ~10k motes + larger size + slightly bolder
 */

import {
	AdditiveBlending,
	DynamicDrawUsage,
	InstancedBufferAttribute,
	Sprite,
	SpriteNodeMaterial
} from 'three/webgpu';
import * as T from 'three/tsl';
import type { Ambient } from '../payload';
import type { PaletteSpec } from '../palettes';
import { PALETTES } from '../palettes';

type TslNode = any;
const tsl = T as unknown as Record<string, any>;

const COUNTS: Record<Ambient, number> = { 0: 0, 1: 5000, 2: 10000 };

export interface AmbientLayer {
	sprite: Sprite | null;
	dispose: () => void;
	setPalette: (p: PaletteSpec) => void;
}

export function buildAmbient(level: Ambient, palette: PaletteSpec): AmbientLayer {
	const count = COUNTS[level];
	if (count === 0) {
		return { sprite: null, dispose: () => {}, setPalette: () => {} };
	}

	// Seeds (single float per instance; positions are derived purely from seed).
	// Large floats so TSL's `hash(x.toUint())` produces a unique uint per
	// particle — small values in [0, 1) all collapse to 0 after toUint().
	const seedArr = new Float32Array(count);
	for (let i = 0; i < count; i++) seedArr[i] = i * 37.0 + Math.random() * 6113.0;
	const seedAttr = new InstancedBufferAttribute(seedArr, 1);
	seedAttr.setUsage(DynamicDrawUsage);

	const aSeed = tsl.nodeObject(tsl.instancedBufferAttribute(seedAttr, 'float'));
	const t = tsl.time;
	const hash = tsl.hash;
	const vec3 = tsl.vec3;
	const triNoise3D = tsl.triNoise3D;
	const float = tsl.float;
	const sin = tsl.sin;
	const mix = tsl.mix;
	const smoothstep = tsl.smoothstep;
	const Fn = tsl.Fn;

	const palette0 = tsl.uniform(palette.stops[0], 'color');
	const palette3 = tsl.uniform(palette.stops[3], 'color');

	// Each ambient particle has a private "home" computed from its seed,
	// scattered through a deep box centred behind the text. It drifts on a
	// slow curl-noise field and never settles.
	const home = vec3(
		hash(aSeed.mul(13.7)).sub(0.5).mul(36.0),
		hash(aSeed.mul(17.3)).sub(0.5).mul(18.0),
		hash(aSeed.mul(23.1)).sub(0.5).mul(20.0).sub(10.0)
	);

	// Three orthogonal noise samples → vec3 drift field.
	const nx = triNoise3D(home.mul(0.15), float(0.12), t);
	const ny = triNoise3D(home.mul(0.15).add(vec3(31.4, 17.7, 5.2)), float(0.12), t);
	const nz = triNoise3D(home.mul(0.15).add(vec3(7.1, 41.3, 22.7)), float(0.12), t);
	const drift = vec3(nx, ny, nz).sub(0.5).mul(level === 2 ? 4.0 : 2.5);

	const pos = home.add(drift);

	const material = new SpriteNodeMaterial({
		transparent: true,
		depthWrite: false,
		blending: AdditiveBlending,
		sizeAttenuation: true
	});

	material.positionNode = pos;
	material.scaleNode = tsl.vec2(level === 2 ? 0.05 : 0.035, level === 2 ? 0.05 : 0.035);

	// Soft round mote.
	const radial = Fn(() => {
		const d = tsl.uv().sub(0.5).length();
		return smoothstep(0.5, 0.0, d);
	})();

	// Slow twinkle, plus an alpha that fades for motes very close to camera
	// or behind the far plane (so the layer reads as "depth").
	const twinkle = sin(t.mul(0.5).add(aSeed.mul(40.0))).mul(0.5).add(0.5);
	const depthFade = smoothstep(-12.0, -4.0, home.z); // 0 far back, 1 near
	const alphaBase = level === 2 ? 0.06 : 0.035;
	const alpha = float(alphaBase).mul(twinkle.mul(0.5).add(0.5)).mul(depthFade);

	// Tint: each mote picks a palette stop based on its own seed.
	const seedT = hash(aSeed.mul(1.7));
	const col = mix(palette0, palette3, seedT);
	material.colorNode = tsl.vec4(col, radial.mul(alpha));

	const sprite = new Sprite(material);
	sprite.count = count;
	sprite.frustumCulled = false;
	// Sit behind the text in z so depth-sorting puts it in the background.
	sprite.position.z = -2.0;

	const dispose = () => material.dispose();
	const setPalette = (p: PaletteSpec) => {
		palette0.value = p.stops[0];
		palette3.value = p.stops[3];
	};

	return { sprite, dispose, setPalette };
}
