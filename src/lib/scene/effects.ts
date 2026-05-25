/**
 * Particle effects, written as TSL graphs that drive an instanced sprite.
 *
 * Design goals — for the "machine-like" feeling to go away:
 *
 *  - **Per-particle latency**: every particle has its own `lateness` seeded
 *    from its hash, so its private `pᵢ = clamp(globalProgress·(1+L) − L·hash)`
 *    runs on a different clock. With L≈0.5 some particles are still in
 *    free flight when others have already settled. The text crystallizes
 *    rather than snapping.
 *  - **Curl-flow trajectories** instead of straight lerps: particles ride a
 *    3-channel noise field whose magnitude peaks at the middle of transit
 *    (sin²-style envelope) and dies as they reach the target. Paths look
 *    swooping and organic.
 *  - **Layered idle motion**: at rest, particles inherit a slower, smaller
 *    sample of the same flow field plus a long-period z-breathing, so
 *    steady state has the slight unease of a living organism, not a
 *    mechanical jitter.
 *  - **Per-effect personality**: each effect customises the initial
 *    distribution and the colour-temperature curve. Wind scale & bias
 *    differ subtly so each effect has its own "weather".
 *
 * Whole graph drives an instanced `SpriteNodeMaterial` that billboards each
 * particle and produces a soft circular alpha mask from `uv()`. Works on
 * both the WebGPU and the WebGL backend.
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
const triNoise3D: AnyFn = T.triNoise3D as AnyFn;
const uniform: AnyFn = T.uniform as AnyFn;
const vec3: AnyFn = T.vec3 as AnyFn;

export interface EffectMaterial {
	material: SpriteNodeMaterial;
	uniforms: {
		progress: TslNode;
		latency: TslNode;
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
	/** Per-particle entry progress, 0..1, after staggering. */
	pi: TslNode;
	/** Smoothed entry progress (ease-in-out). */
	ei: TslNode;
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

/**
 * 3-channel noise field — three orthogonal `triNoise3D` samples at offset
 * positions. Output is centred on 0 and in roughly [-1, 1] per channel.
 * Not a true curl (divergence-free) but the channels are well-decorrelated
 * and the resulting flow looks swirly enough for our needs.
 */
const flow3 = Fn(([p, t, scale, speed]: TslNode[]) => {
	const q = p.mul(scale);
	const nx = triNoise3D(q, speed, t);
	const ny = triNoise3D(q.add(vec3(31.4, 17.7, 5.2)), speed, t);
	const nz = triNoise3D(q.add(vec3(7.1, 41.3, 22.7)), speed, t);
	return vec3(nx, ny, nz).sub(0.5).mul(2.0);
});

function buildMaterial(
	palette: PaletteSpec,
	aTarget: TslNode,
	aSeed: TslNode,
	build: (ctx: EffectInputs) => EffectOutputs
): EffectMaterial {
	const progress = uniform(0);
	const latency = uniform(0.55);
	const palette0 = uniform(palette.stops[0], 'color');
	const palette1 = uniform(palette.stops[1], 'color');
	const palette2 = uniform(palette.stops[2], 'color');
	const palette3 = uniform(palette.stops[3], 'color');

	// Per-particle entry timing. `lateness` is per-particle in 0..L, so each
	// particle's private `pᵢ` curve is shifted to the right by a different
	// amount. By the time global progress reaches 1+L, every particle has
	// pᵢ = 1.
	const lateness = hash(aSeed.mul(9.13)).mul(latency);
	const pi = progress.sub(lateness).div(float(1.0).sub(latency).max(0.05)).clamp(0, 1);
	const ei = smoothstep(0.0, 1.0, pi);

	const out = build({
		seed: aSeed,
		target: aTarget,
		t: time,
		pi,
		ei,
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
	material.scaleNode = T.vec2(out.size, out.size);

	// Tighter radial alpha mask: a small hot core (full alpha) plus a quick
	// fall-off. The previous half-edge smoothstep gave a foggy halo around
	// each particle which made the settled text read as a glow blob rather
	// than letterforms. With this falloff each particle is a small distinct
	// dot.
	const radial = Fn(() => {
		const d = T.uv().sub(0.5).length();
		return smoothstep(0.42, 0.08, d);
	})();
	material.colorNode = T.vec4(out.color, radial.mul(out.alpha));

	return {
		material,
		uniforms: { progress, latency, palette0, palette1, palette2, palette3 }
	};
}

// =========================================================================
//                              Effects
// =========================================================================
//
// Conventions inside each effect's build function:
//   * `init` = where this particle starts (world-space, before transit)
//   * `traveling` = its position blended along its private pᵢ + wind
//   * `pos` = traveling + idle drift (post-settle)
// All effects use the same flow-field helper, but with different scales,
// initial fields, and colour curves.

// ---------- Nebula -------------------------------------------------------
// A vast slow-curl 3D cloud that condenses inward. The wind is large-scale,
// so particles arc gently rather than swirling tightly.
const nebula = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, pi, ei, stops }) => {
		// Initial: a cloud that fills the visible frustum so the chaos reads.
		// The text sits roughly inside ±7×±4 at z=0; we sample initial
		// positions in a box larger than that but still on-screen.
		const init = vec3(
			hash(seed.mul(11.3)).sub(0.5).mul(18.0),
			hash(seed.mul(17.7)).sub(0.5).mul(10.0),
			hash(seed.mul(23.1)).sub(0.5).mul(6.0).sub(1.0)
		);

		// Path: linear toward target, modulated by a sin²-windowed wind.
		const linear = mix(init, target, ei);
		const windEnv = pi.mul(float(1.0).sub(pi)).mul(4.0); // peaks at pi=0.5
		const wind = flow3(init.add(seed.mul(13.0)).mul(1.0), t.mul(0.6), float(0.18), float(0.4)).mul(
			windEnv.mul(3.5)
		);
		const traveling = linear.add(wind);

		// Idle: low-frequency flow + z-breath. Multiplied by ei so unsettled
		// particles don't get hit twice.
		const idleFlow = flow3(target.mul(0.4), t, float(0.45), float(0.15)).mul(0.07);
		const breath = vec3(
			0,
			sin(t.mul(0.35).add(seed.mul(6.28))).mul(0.02),
			sin(t.mul(0.25).add(seed.mul(3.13))).mul(0.18)
		);
		const pos = traveling.add(idleFlow.add(breath).mul(ei));

		// Colour: depth + seed → palette temperature.
		const depthTint = pos.z.mul(0.04).add(0.5).clamp(0, 1);
		const ct = depthTint.mul(0.6).add(hash(seed.mul(1.7)).mul(0.4));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(1.6).add(seed.mul(40.0))).mul(0.5).add(0.5);
		// Smaller settled size for sharper letterforms; in-flight boost shrunk
		// to keep the crispness consistent.
		const sz = float(0.032).add(twinkle.mul(0.022)).mul(float(1.0).add(float(0.5).mul(float(1.0).sub(ei))));
		// Alpha floor of 0.3 keeps unsettled particles clearly visible.
		const alpha = float(0.2).add(twinkle.mul(0.12)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Galaxy -------------------------------------------------------
// A spiral disk that swirls inward. Wind has stronger tangential rotation
// (we bias the curl with an explicit rotational field) so particles arc
// along orbital paths.
const galaxy = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, pi, ei, stops }) => {
		// `seed.mul(40)` was being used here to drive an angle, but with our
		// large-integer seeds (~10⁴) that gives ~10⁵-magnitude inputs to sin/cos
		// and float-precision degrades. Hash the seed first to pull it back
		// into a usable angle.
		const ang = hash(seed.mul(7.0)).mul(6.2832).add(t.mul(0.25));
		// Radius inside the visible cone so the swirling disk actually reads.
		const rad = float(3.5).add(hash(seed.mul(31.0)).mul(5.5));
		const tilt = hash(seed.mul(13.0)).sub(0.5).mul(4.0);
		const init = vec3(
			cos(ang).mul(rad),
			tilt,
			sin(ang).mul(rad).mul(0.7).sub(1.0)
		);

		// Explicit rotational bias (orbit around the text centre), tangential
		// to the radial direction; falls off with pi.
		const r = target.sub(init);
		const tangent = vec3(r.z.negate(), float(0).add(0), r.x).normalize();
		const orbital = tangent.mul(float(1.0).sub(pi).mul(2.5));
		const linear = mix(init, target, ei).add(orbital.mul(float(1.0).sub(pi)));

		const windEnv = pi.mul(float(1.0).sub(pi)).mul(4.0);
		const wind = flow3(init.mul(1.4), t.mul(0.9), float(0.3), float(0.5)).mul(windEnv.mul(2.0));
		const traveling = linear.add(wind);

		const idleFlow = flow3(target.mul(0.5), t.mul(0.6), float(0.55), float(0.18)).mul(0.06);
		const idleSpin = vec3(
			cos(t.mul(0.18).add(seed.mul(0.3))).mul(0.04),
			sin(t.mul(0.22).add(seed.mul(1.1))).mul(0.03),
			sin(t.mul(0.16).add(seed.mul(0.5))).mul(0.12)
		);
		const pos = traveling.add(idleFlow.add(idleSpin).mul(ei));

		const dist = length(target.xy);
		const ct = dist.div(6.0).clamp(0, 1).mul(0.7).add(hash(seed.mul(1.7)).mul(0.3));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(1.3).add(seed.mul(70.0))).mul(0.5).add(0.5);
		const sz = float(0.032).add(twinkle.mul(0.022)).mul(float(1.0).add(float(0.4).mul(float(1.0).sub(ei))));
		const alpha = float(0.22).add(twinkle.mul(0.1)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Fireworks ----------------------------------------------------
// Burst from below: explosive radial outward then gravity-pulled into
// the text. Wind during settling is fine-grained, giving sparks the
// shivery quality of dying embers.
const fireworks = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, pi, ei, stops }) => {
		// Burst origin slightly below screen, scattered horizontally.
		const origin = vec3(
			hash(seed.mul(3.0)).sub(0.5).mul(8.0),
			float(-6.0).add(hash(seed.mul(7.0)).mul(-2.0)),
			hash(seed.mul(11.0)).sub(0.5).mul(2.0)
		);
		const dir = vec3(
			hash(seed.mul(31.0)).sub(0.5),
			hash(seed.mul(41.0)).sub(0.5).add(0.4),
			hash(seed.mul(51.0)).sub(0.5)
		).normalize();

		// Parabolic shell — radius grows then plateaus; gravity falls.
		const burstT = pi.mul(1.6).clamp(0, 1);
		const shellRadius = burstT.mul(float(1.0).sub(burstT.mul(0.5))).mul(7.5);
		const shell = origin.add(dir.mul(shellRadius));
		const gravity = vec3(0, burstT.mul(burstT).mul(-1.8), 0);
		const shellPos = shell.add(gravity);

		// Settle toward the text after the burst, then a tiny shiver from the
		// flow field — embers cooling.
		const settleT = smoothstep(0.35, 1.0, pi);
		const linear = mix(shellPos, target, settleT);

		const windEnv = pi.mul(float(1.0).sub(pi)).mul(4.0);
		const wind = flow3(target.add(seed.mul(11)).mul(1.6), t.mul(1.2), float(0.5), float(0.6)).mul(
			windEnv.mul(1.0)
		);
		const traveling = linear.add(wind);

		const shiver = flow3(target.mul(0.9), t.mul(0.4), float(0.7), float(0.4)).mul(0.05);
		const flicker = vec3(
			sin(t.mul(3.0).add(seed.mul(40.0))).mul(0.02),
			cos(t.mul(2.4).add(seed.mul(53.0))).mul(0.02),
			sin(t.mul(1.7).add(seed.mul(7.0))).mul(0.05)
		);
		const pos = traveling.add(shiver.add(flicker).mul(ei));

		// Colour cools as particles travel out — heat→ash. Adds depth.
		const energy = float(1.0).sub(pi.mul(0.55)).clamp(0, 1);
		const ct = energy.mul(0.7).add(hash(seed.mul(2.0)).mul(0.3));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const flickerSize = sin(t.mul(6.0).add(seed.mul(100.0))).mul(0.5).add(0.5);
		const sz = float(0.035)
			.add(flickerSize.mul(0.022))
			.mul(float(1.0).add(float(0.5).mul(float(1.0).sub(ei))));
		const alpha = float(0.2).add(flickerSize.mul(0.13)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Aurora -------------------------------------------------------
// A wide ribbon below the text that flows up and across into place.
// Wind is biased upward + a strong lateral wave, like air currents.
const aurora = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, pi, ei, stops }) => {
		const x = hash(seed).mul(20.0).sub(10.0);
		const initY = float(-7.0).add(hash(seed.mul(7.0)).mul(-2.0));
		const wave = sin(x.mul(0.4).add(t.mul(0.7))).mul(0.9).add(
			cos(x.mul(0.9).add(t.mul(0.4))).mul(0.5)
		);
		const init = vec3(x, initY.add(wave), hash(seed.mul(2.0)).sub(0.5).mul(3.0));

		const linear = mix(init, target, ei);
		const windEnv = pi.mul(float(1.0).sub(pi)).mul(4.0);
		// Bias upward (positive Y) so particles seem to drift up the ribbon.
		const wind = flow3(init.mul(0.7), t.mul(0.5), float(0.22), float(0.35)).mul(
			windEnv.mul(2.8)
		);
		const lift = vec3(0, windEnv.mul(0.6), 0);
		const traveling = linear.add(wind).add(lift);

		const idleFlow = flow3(target.mul(0.35), t.mul(0.4), float(0.5), float(0.2)).mul(0.06);
		const sway = vec3(
			sin(t.mul(0.3).add(target.y.mul(0.5))).mul(0.06),
			sin(t.mul(0.45).add(target.x.mul(0.4)).add(seed.mul(2.0))).mul(0.04),
			sin(t.mul(0.2).add(seed.mul(3.0))).mul(0.18)
		);
		const pos = traveling.add(idleFlow.add(sway).mul(ei));

		// Colour: y-gradient with a slow palette flow over time.
		const ct = target.y
			.mul(0.2)
			.add(0.5)
			.add(sin(t.mul(0.4).add(target.x.mul(0.2))).mul(0.15));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct.clamp(0, 1));

		const twinkle = sin(t.mul(1.7).add(seed.mul(34.0))).mul(0.5).add(0.5);
		const sz = float(0.032).add(twinkle.mul(0.02)).mul(float(1.0).add(float(0.4).mul(float(1.0).sub(ei))));
		const alpha = float(0.2).add(twinkle.mul(0.12)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Phoenix ------------------------------------------------------
// Embers rising from below with strong upward turbulence. The wind is
// upward-biased, with fine-grained flicker that simulates updraft.
const phoenix = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, ({ seed, target, t, pi, ei, stops }) => {
		const start = vec3(
			target.x.add(hash(seed.mul(3.7)).sub(0.5).mul(4.0)),
			float(-6.0).sub(hash(seed.mul(7.1)).mul(2.0)),
			hash(seed.mul(11.0)).sub(0.5).mul(2.0)
		);

		const linear = mix(start, target, ei);

		const windEnv = pi.mul(float(1.0).sub(pi)).mul(4.0);
		// Two-octave wind: large tumbling motion + a finer flicker.
		const windBig = flow3(start.mul(0.8), t.mul(0.8), float(0.32), float(0.5));
		const windSmall = flow3(start.mul(2.4), t.mul(1.6), float(0.85), float(0.8)).mul(0.4);
		const wind = windBig.add(windSmall).mul(windEnv.mul(2.4));
		const lift = vec3(0, windEnv.mul(0.5), 0);
		const traveling = linear.add(wind).add(lift);

		const idleFlow = flow3(target.mul(0.6), t.mul(0.9), float(0.7), float(0.3)).mul(0.05);
		const hover = vec3(
			sin(t.mul(1.2).add(seed.mul(11.0))).mul(0.03),
			cos(t.mul(1.7).add(seed.mul(5.0))).mul(0.05),
			sin(t.mul(0.9).add(seed.mul(2.0))).mul(0.08)
		);
		const pos = traveling.add(idleFlow.add(hover).mul(ei));

		const heat = sin(t.mul(2.5).add(seed.mul(40.0))).mul(0.5).add(0.5);
		const ct = float(0.15).add(hash(seed.mul(2.0)).mul(0.65)).add(heat.mul(0.2));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct.clamp(0, 1));

		const flickerSize = sin(t.mul(5.0).add(seed.mul(70.0))).mul(0.5).add(0.5);
		const sz = float(0.032).add(flickerSize.mul(0.022)).mul(float(1.0).add(float(0.5).mul(float(1.0).sub(ei))));
		const alpha = float(0.2).add(flickerSize.mul(0.12)).mul(pi.clamp(0.3, 1.0));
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
