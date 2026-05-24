/**
 * Particle effects, written as TSL graphs that drive an instanced sprite.
 *
 * Each effect produces a `SpriteNodeMaterial` whose vertex shader animates
 * a particle from an effect-specific initial state to its text-target
 * position, then plays a continuous idle motion. We drive everything with
 * two uniforms: `time` (auto-updated by Three.js) and `progress` (0→1 over
 * the entry animation). Per-instance data (target position, seed) comes
 * from `InstancedBufferAttribute`s passed in by the scene.
 *
 * `SpriteNodeMaterial` handles billboarding for us — we just give it a
 * world-space center via `positionNode` and a `scaleNode` in world units.
 * The `colorNode` / `opacityNode` then run per fragment with the standard
 * `uv()` (0..1 across the sprite) so we can produce a soft circular sprite.
 */

import { AdditiveBlending, SpriteNodeMaterial } from 'three/webgpu';
import * as T from 'three/tsl';
import type { EffectId } from '../payload';
import { PALETTES, type PaletteSpec } from '../palettes';

// TSL's generic types are extremely intricate. We treat node values as
// untyped here; three.js validates the shader graph itself at compile time.
type TslNode = any;
type AnyFn = (...args: any[]) => TslNode;

const Fn: AnyFn = T.Fn as AnyFn;
const cos: AnyFn = T.cos as AnyFn;
const float: AnyFn = T.float as AnyFn;
const hash: AnyFn = T.hash as AnyFn;
const length: AnyFn = T.length as AnyFn;
const mix: AnyFn = T.mix as AnyFn;
const sin: AnyFn = T.sin as AnyFn;
const smoothstep: AnyFn = T.smoothstep as AnyFn;
const time: TslNode = T.time as TslNode;
const uniform: AnyFn = T.uniform as AnyFn;
const uv: AnyFn = T.uv as AnyFn;
const vec2: AnyFn = T.vec2 as AnyFn;
const vec3: AnyFn = T.vec3 as AnyFn;
const vec4: AnyFn = T.vec4 as AnyFn;

export interface EffectMaterial {
	material: SpriteNodeMaterial;
	uniforms: {
		progress: TslNode;
		palette0: TslNode;
		palette1: TslNode;
		palette2: TslNode;
		palette3: TslNode;
	};
}

interface EffectInputs {
	seed: TslNode;
	target: TslNode;
	t: TslNode;
	progress: TslNode;
	stops: [TslNode, TslNode, TslNode, TslNode];
}

interface EffectOutputs {
	position: TslNode;
	color: TslNode;
	size: TslNode;
	alpha: TslNode;
}

/** Sample a 4-stop gradient at `t` in 0..1. */
function gradient4(s0: TslNode, s1: TslNode, s2: TslNode, s3: TslNode, t: TslNode): TslNode {
	const tc = t.clamp(0, 1);
	const a = mix(s0, s1, tc.mul(3.0).clamp(0, 1));
	const b = mix(a, s2, tc.mul(3.0).sub(1.0).clamp(0, 1));
	return mix(b, s3, tc.mul(3.0).sub(2.0).clamp(0, 1));
}

function buildMaterial(
	palette: PaletteSpec,
	aTarget: TslNode,
	aSeed: TslNode,
	build: (ctx: EffectInputs) => EffectOutputs
): EffectMaterial {
	const progress = uniform(0);
	// `uniform(THREE.Color)` doesn't auto-resolve to vec3 because Color has no
	// nodeType marker — pass an explicit 'color' type so the uniform is laid
	// out as vec3 in the shader and the renderer reads .r/.g/.b from .value.
	const palette0 = uniform(palette.stops[0], 'color');
	const palette1 = uniform(palette.stops[1], 'color');
	const palette2 = uniform(palette.stops[2], 'color');
	const palette3 = uniform(palette.stops[3], 'color');

	const out = build({
		seed: aSeed,
		target: aTarget,
		t: time,
		progress,
		stops: [palette0, palette1, palette2, palette3]
	});

	const material = new SpriteNodeMaterial({
		transparent: true,
		depthWrite: false,
		depthTest: true,
		blending: AdditiveBlending,
		sizeAttenuation: true
	});

	material.positionNode = out.position;
	material.scaleNode = vec2(out.size, out.size);

	// Soft-circle alpha mask using the sprite's quad UVs (0..1).
	const radial = Fn(() => {
		const d = uv().sub(0.5).length();
		// 1 at center, 0 at edge, smooth falloff.
		return smoothstep(0.5, 0.0, d);
	})();
	// SpriteNodeMaterial uses colorNode for fragment color. Output an RGBA so
	// alpha multiplies through with additive blending.
	material.colorNode = vec4(out.color, radial.mul(out.alpha));

	return {
		material,
		uniforms: { progress, palette0, palette1, palette2, palette3 }
	};
}

// ---------- Nebula -------------------------------------------------------
const nebula = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, progress, stops }) => {
		const initDir = vec3(
			hash(seed.mul(11.0)).sub(0.5),
			hash(seed.mul(17.0)).sub(0.5),
			hash(seed.mul(23.0)).sub(0.5)
		).normalize();
		const radius = float(14.0).add(hash(seed.mul(91.0)).mul(8.0));
		const init = initDir.mul(radius).add(vec3(0, 0, hash(seed.mul(7.0)).mul(-6.0)));

		const e = progress.mul(progress).mul(progress.mul(-2.0).add(3.0));
		const oneMinusE = float(1.0).sub(e);
		const swirlT = oneMinusE.mul(t.mul(0.6).add(seed.mul(6.28)));
		const swirl = vec3(sin(swirlT), cos(swirlT), sin(swirlT.mul(0.5))).mul(oneMinusE.mul(1.5));
		const traveling = mix(init, target, e).add(swirl);

		const breath = vec3(
			sin(t.add(seed.mul(6.28))).mul(0.04),
			cos(t.mul(0.7).add(seed.mul(4.13))).mul(0.04),
			sin(t.mul(0.4).add(seed.mul(2.71))).mul(0.18)
		);
		const pos = traveling.add(breath.mul(progress));

		const depthTint = pos.z.mul(0.04).add(0.5).clamp(0, 1);
		const seedTint = hash(seed.mul(1.7));
		const ct = depthTint.mul(0.6).add(seedTint.mul(0.4));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(2.0).add(seed.mul(40.0))).mul(0.5).add(0.5);
		const sz = float(0.045).add(twinkle.mul(0.045)).mul(progress.mul(0.7).add(0.3));
		const alpha = float(0.18).add(twinkle.mul(0.12));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Galaxy -------------------------------------------------------
const galaxy = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, progress, stops }) => {
		const ang = seed.mul(40.0).add(t.mul(0.4));
		const rad = float(7.0).add(hash(seed.mul(31.0)).mul(10.0));
		const tilt = sin(seed.mul(13.0)).mul(2.5);
		const init = vec3(
			cos(ang).mul(rad),
			tilt.add(hash(seed.mul(5.0)).sub(0.5).mul(4.0)),
			sin(ang).mul(rad)
		);

		const e = smoothstep(0.0, 1.0, progress);
		const traveling = mix(init, target, e);

		const orbitAng = t.mul(0.18).add(seed.mul(0.3));
		const orbit = vec3(
			cos(orbitAng).mul(0.06),
			sin(orbitAng.mul(1.1)).mul(0.04),
			sin(orbitAng).mul(0.18)
		);
		const pos = traveling.add(orbit.mul(progress));

		const dist = length(target.xy);
		const ct = dist.div(6.0).clamp(0, 1);
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(1.3).add(seed.mul(70.0))).mul(0.5).add(0.5);
		const sz = float(0.05).add(twinkle.mul(0.045));
		const alpha = float(0.2).add(twinkle.mul(0.12));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Fireworks ----------------------------------------------------
const fireworks = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, progress, stops }) => {
		const origin = vec3(
			hash(seed.mul(3.0)).sub(0.5).mul(8.0),
			float(-6.0).add(hash(seed.mul(7.0)).mul(-2.0)),
			hash(seed.mul(11.0)).sub(0.5).mul(2.0)
		);
		const dir = vec3(
			hash(seed.mul(31.0)).sub(0.5),
			hash(seed.mul(41.0)).sub(0.5),
			hash(seed.mul(51.0)).sub(0.5)
		).normalize();

		const burstT = progress.mul(2.0).clamp(0, 1);
		const shellRadius = burstT.mul(float(1.0).sub(burstT.mul(0.5))).mul(8.0);
		const shell = origin.add(dir.mul(shellRadius));
		const gravity = vec3(0, burstT.mul(burstT).mul(-1.5), 0);
		const trajectory = shell.add(gravity);

		const settleT = smoothstep(0.3, 1.0, progress);
		const settled = mix(trajectory, target, settleT);

		const flicker = vec3(
			sin(t.mul(3.0).add(seed.mul(40.0))).mul(0.03),
			cos(t.mul(2.4).add(seed.mul(53.0))).mul(0.03),
			sin(t.mul(1.7).add(seed.mul(7.0))).mul(0.08)
		);
		const pos = settled.add(flicker.mul(settleT));

		const energy = float(1.0).sub(progress.mul(0.6)).clamp(0, 1);
		const ct = energy.mul(0.7).add(hash(seed.mul(2.0)).mul(0.3));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const flickerSize = sin(t.mul(6.0).add(seed.mul(100.0))).mul(0.5).add(0.5);
		const sz = float(0.055).add(flickerSize.mul(0.04)).mul(settleT.mul(0.6).add(0.4));
		const alpha = float(0.2).add(flickerSize.mul(0.14));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Aurora -------------------------------------------------------
const aurora = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, progress, stops }) => {
		const x = hash(seed).mul(20.0).sub(10.0);
		const initY = float(-7.0).add(hash(seed.mul(7.0)).mul(-2.0));
		const wave = sin(x.mul(0.4).add(t.mul(0.7))).mul(0.9).add(
			cos(x.mul(0.9).add(t.mul(0.4))).mul(0.5)
		);
		const init = vec3(x, initY.add(wave), hash(seed.mul(2.0)).sub(0.5).mul(3.0));

		const e = smoothstep(0.0, 1.0, progress);
		const traveling = mix(init, target, e);

		const sway = vec3(
			sin(t.mul(0.3).add(target.y.mul(0.5))).mul(0.1),
			sin(t.mul(0.5).add(target.x.mul(0.4)).add(seed.mul(2.0))).mul(0.05),
			sin(t.mul(0.2).add(seed.mul(3.0))).mul(0.3)
		);
		const pos = traveling.add(sway.mul(e));

		const ct = target.y.mul(0.2).add(0.5).add(sin(t.mul(0.5).add(target.x.mul(0.2))).mul(0.15));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct.clamp(0, 1));

		const twinkle = sin(t.mul(1.7).add(seed.mul(34.0))).mul(0.5).add(0.5);
		const sz = float(0.05).add(twinkle.mul(0.035));
		const alpha = float(0.18).add(twinkle.mul(0.13));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Phoenix ------------------------------------------------------
const phoenix = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, progress, stops }) => {
		const start = vec3(
			target.x.add(hash(seed.mul(3.7)).sub(0.5).mul(4.0)),
			float(-6.0).sub(hash(seed.mul(7.1)).mul(2.0)),
			hash(seed.mul(11.0)).sub(0.5).mul(2.0)
		);

		const e = smoothstep(0.0, 1.0, progress);
		const flutter = vec3(
			sin(t.mul(2.0).add(seed.mul(13.0))).mul(0.5),
			cos(t.mul(1.5).add(seed.mul(7.0))).mul(0.2),
			sin(t.mul(1.0).add(seed.mul(3.0))).mul(0.4)
		);
		const traveling = mix(start, target, e).add(flutter.mul(float(1.0).sub(e)).mul(0.6));

		const hover = vec3(
			sin(t.mul(1.2).add(seed.mul(11.0))).mul(0.04),
			cos(t.mul(1.7).add(seed.mul(5.0))).mul(0.06),
			sin(t.mul(0.9).add(seed.mul(2.0))).mul(0.1)
		);
		const pos = traveling.add(hover.mul(e));

		const heat = sin(t.mul(3.0).add(seed.mul(40.0))).mul(0.5).add(0.5);
		const ct = float(0.15).add(hash(seed.mul(2.0)).mul(0.65)).add(heat.mul(0.2));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct.clamp(0, 1));

		const flickerSize = sin(t.mul(7.0).add(seed.mul(70.0))).mul(0.5).add(0.5);
		const sz = float(0.045).add(flickerSize.mul(0.04));
		const alpha = float(0.2).add(flickerSize.mul(0.13));
		return { position: pos, color: col, size: sz, alpha };
	});

type EffectBuilder = (p: PaletteSpec, t: TslNode, s: TslNode) => EffectMaterial;

const REGISTRY: Record<EffectId, EffectBuilder> = {
	nebula,
	galaxy,
	fireworks,
	aurora,
	phoenix
};

export function buildEffect(
	id: EffectId,
	paletteId: keyof typeof PALETTES,
	aTarget: TslNode,
	aSeed: TslNode
): EffectMaterial {
	return REGISTRY[id](PALETTES[paletteId], aTarget, aSeed);
}

export const EFFECT_ORDER: EffectId[] = ['nebula', 'galaxy', 'fireworks', 'aurora', 'phoenix'];

export const EFFECT_LABELS: Record<EffectId, string> = {
	nebula: 'Nebula',
	galaxy: 'Galaxy',
	fireworks: 'Fireworks',
	aurora: 'Aurora',
	phoenix: 'Phoenix'
};
