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
import type { Easing, EffectId } from '../payload';
import { PALETTES, type PaletteSpec } from '../palettes';

// TSL's generic types are extremely intricate. We treat node values as
// untyped here; three.js validates the shader graph itself at compile time.
type TslNode = any;
type AnyFn = (...args: any[]) => TslNode;

const Fn: AnyFn = T.Fn as AnyFn;
const cos: AnyFn = T.cos as AnyFn;
const exp: AnyFn = T.exp as AnyFn;
const float: AnyFn = T.float as AnyFn;
const hash: AnyFn = T.hash as AnyFn;
const length: AnyFn = T.length as AnyFn;
const mix: AnyFn = T.mix as AnyFn;
const sin: AnyFn = T.sin as AnyFn;
const smoothstep: AnyFn = T.smoothstep as AnyFn;
const sqrt: AnyFn = T.sqrt as AnyFn;
const time: TslNode = T.time as TslNode;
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
	/** Eased *approach* factor — monotonic 0→1, no overshoot. For bouncy
	 *  easings this reaches 1 early (~60–70% of pi) so the particle lands
	 *  on the target on schedule and then the bounce takes over. */
	ei: TslNode;
	/** Landing-bounce magnitude — zero during approach, oscillates around 0
	 *  in the tail. Effects should apply this as `(target - init) * bounce`
	 *  so the particle overshoots/rings *past* the target along its
	 *  approach direction. Zero for non-bouncy easings. */
	bounce: TslNode;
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
 * Per-particle "inner life" — gentle breathing plus rare graceful pops.
 *
 *  - `shimmer` is a slow, low-amplitude wobble (~0.5 Hz, "breathing"
 *    frequency, not flicker). Per-particle phase keeps the field from
 *    pulsing as one.
 *
 *  - `pop` is the head-turning detail. We can't just raise `sin` to a high
 *    power and expect a "few" pops — with 24k particles, even a 0.5% duty
 *    cycle puts ~100 of them mid-flight at once. Two-stage gate:
 *    (a) `step(0.999, hash(...))` filters ~0.1% of particles as eligible,
 *    (b) `pow(sin, 3)` gives a smooth wide bump (slow rise + slow fall over
 *        ~3 s), so each pop is a graceful outward arc that returns home.
 *    Net result: 10–15 particles mid-pop at any moment, each visible long
 *    enough to read as motion rather than flicker.
 *
 * Both layers are multiplied by `ei` so the entry animation gets clean
 * effect-specific motion and only the settled field has this texture.
 */
const innerLife = Fn(([t, seed, ei]: TslNode[]) => {
	const shimmer = vec3(
		sin(t.mul(0.55).add(seed.mul(0.063))).mul(0.012),
		cos(t.mul(0.7).add(seed.mul(0.071))).mul(0.012),
		sin(t.mul(0.4).add(seed.mul(0.047))).mul(0.025)
	);

	const isPopper = T.step(0.999, hash(seed.mul(33.1)));
	const popPhase = t.mul(0.45).add(hash(seed.mul(3.7)).mul(6.2832));
	const popPulse = sin(popPhase).max(0.0).pow(3.0).mul(isPopper);
	const popDir = vec3(
		hash(seed.mul(7.1)).sub(0.5),
		hash(seed.mul(11.3)).sub(0.5),
		hash(seed.mul(13.7)).sub(0.5)
	).normalize();
	const pop = popDir.mul(popPulse.mul(1.5));

	return shimmer.add(pop).mul(ei);
});

/**
 * Approach curve — monotonic 0→1. Drives `mix(init, target, ei)` so the
 * particle moves *toward* its target. Reaches 1 by the end of the entry
 * (or earlier, for bouncy easings — they finish approach in 60–70% of pi
 * so the remaining pi can be the bounce phase).
 */
function approachCurve(pi: TslNode, easing: Easing): TslNode {
	switch (easing) {
		case 1: {
			// Settle — ease-out cubic, 1 − (1 − t)³. Fast start, cushioned
			// landing. Full pi range.
			const inv = float(1.0).sub(pi);
			return float(1.0).sub(inv.mul(inv).mul(inv));
		}
		case 2:
			// Bounce — reaches target by pi=0.7, leaving 30% for the
			// single-overshoot hump in `bouncePulse`.
			return smoothstep(0.0, 0.7, pi);
		case 3:
			// Spring — reaches target by pi=0.55, leaving 45% for the
			// multi-oscillation damped tail in `bouncePulse`.
			return smoothstep(0.0, 0.55, pi);
		case 0:
		default:
			// Soft — smootherstep over full pi. No overshoot, deep ease.
			return pi
				.mul(pi)
				.mul(pi)
				.mul(pi.mul(pi).mul(6.0).sub(pi.mul(15.0)).add(10.0));
	}
}

/**
 * Landing-bounce magnitude — zero during the approach, oscillates around 0
 * in the tail. Effects apply this as `(target − init) · bounce` so the
 * particle continues *past* the target along its motion direction, then
 * elastically returns and rings around the target.
 *
 *   - Bounce (single hump): one big overshoot peak centred at pi=0.85,
 *     amplitude ~0.5 (half the travel distance past target), then back.
 *   - Spring (damped oscillator): starts at zero at pi=0.55, oscillates at
 *     ω=12 over [0.55, 1] with slowly-decaying amplitude. Peak forward
 *     overshoot ~0.55, first back-swing ~0.22, second forward ~0.08 — so
 *     you actually see two-three swings around the target.
 */
function bouncePulse(pi: TslNode, easing: Easing): TslNode {
	switch (easing) {
		case 2: {
			// Bounce — symmetric hump peaking at pi=0.85, ~50% past target.
			const rising = smoothstep(0.7, 0.85, pi);
			const falling = float(1.0).sub(smoothstep(0.85, 1.0, pi));
			return rising.mul(falling).mul(0.5);
		}
		case 3: {
			// Spring — damped oscillation starting once the approach is done.
			// Slower decay (2.0 vs 3.5 before) keeps the second and third
			// swings visible, not just the first peak.
			const phase = pi.sub(0.55).div(0.45).max(0.0).clamp(0.0, 1.0);
			const omega = float(12.0);
			const decay = float(2.0);
			const fadeout = float(1.0).sub(phase);
			const osc = sin(omega.mul(phase)).mul(exp(decay.mul(phase).negate()));
			return osc.mul(fadeout).mul(0.8);
		}
		case 0:
		case 1:
		default:
			// No bounce for Soft / Settle.
			return float(0.0);
	}
}

function buildMaterial(
	palette: PaletteSpec,
	aTarget: TslNode,
	aSeed: TslNode,
	easing: Easing,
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
	// `ei` is the monotonic approach factor — particle is *at* target when
	// ei = 1. `bounce` is a separate signed overshoot magnitude that
	// effects apply as `(target − init) · bounce` to overshoot the target
	// along the approach direction.
	const ei = approachCurve(pi, easing);
	const bounce = bouncePulse(pi, easing);

	const out = build({
		seed: aSeed,
		target: aTarget,
		t: time,
		pi,
		ei,
		bounce,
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
// Each effect has its own *motion signature* — the way particles travel
// from their start to their text-position is genuinely different. The
// previous family of "scatter then curl-noise inward" was the right idea
// for one effect but boring as a set of five.
//
//   rain   — particles drop straight down their letter column, with a
//            slight side-wobble while falling. Sand into a mold.
//   swirl  — three full revolutions inward around the text origin.
//            A focused vortex.
//   bloom  — explosive ease-out from a single point at center.
//   stream — flowing arc from one corner of the frame to the text,
//            with a strong perpendicular sine-wave so it reads as a river.
//   magnet — damped harmonic oscillator: overshoot, ring, settle.

// Common: a small idle-settle term so the text isn't perfectly static
// before innerLife is added. Each effect adds its own flavor on top.
const calmIdle = Fn(([t, seed, target]: TslNode[]) => {
	return vec3(
		sin(t.mul(0.45).add(target.x.mul(0.2))).mul(0.012),
		sin(t.mul(0.55).add(target.y.mul(0.2)).add(seed.mul(0.04))).mul(0.012),
		sin(t.mul(0.3).add(seed.mul(0.03))).mul(0.05)
	);
});

// ---------- Rain ---------------------------------------------------------
// Particles start above their text-column and *fall* into place. Gravity-
// like ease (quadratic), with a sideways breeze that decays as they land.
const rain = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode, easing: Easing): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, easing, ({ seed, target, t, pi, ei, bounce, stops }) => {
		// Start just above the target's x — particle falls into its slot.
		const startX = target.x.add(hash(seed.mul(5.0)).sub(0.5).mul(0.7));
		const startY = target.y.add(float(7.0)).add(hash(seed.mul(11.0)).mul(6.0));
		const startZ = target.z.add(hash(seed.mul(9.0)).sub(0.5).mul(0.8));
		const init = vec3(startX, startY, startZ);

		// Accelerating fall (pow > 1) — starts slow, gains speed.
		const fallE = ei.pow(1.5);
		const linear = mix(init, target, fallE);

		// Side wobble while falling, decaying to nothing as ei→1.
		const breeze = float(1.0).sub(ei);
		const wobble = vec3(
			sin(t.mul(1.5).add(seed.mul(0.05))).mul(0.08).mul(breeze),
			0,
			cos(t.mul(1.3).add(seed.mul(0.06))).mul(0.06).mul(breeze)
		);
		// Landing bounce — overshoot in the direction of approach (downward
		// for rain). Zero unless easing is Bounce / Spring.
		const bounceOffset = target.sub(init).mul(bounce);
		const traveling = linear.add(wobble).add(bounceOffset);

		const pos = traveling
			.add(calmIdle(t, seed, target).mul(ei))
			.add(innerLife(t, seed, ei));

		// Colour: depth-driven; the slight z-spread gives a 3D feel.
		const ct = pos.z.mul(0.06).add(0.5).clamp(0, 1).mul(0.6).add(hash(seed.mul(1.7)).mul(0.4));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(0.9).add(seed.mul(0.05))).mul(0.5).add(0.5);
		const sz = float(0.032).add(twinkle.mul(0.018)).mul(float(1.0).add(float(0.4).mul(float(1.0).sub(ei))));
		const alpha = float(0.24).add(twinkle.mul(0.1)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Swirl --------------------------------------------------------
// Particles enter on a tight inward spiral with three full rotations,
// shrinking radius as they approach the text. Classic vortex feel.
const swirl = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode, easing: Easing): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, easing, ({ seed, target, t, pi, ei, bounce, stops }) => {
		const ROTATIONS = float(3.0); // full revolutions during entry
		const startAng = hash(seed.mul(7.0)).mul(6.2832);
		const startRad = float(7.0).add(hash(seed.mul(11.0)).mul(4.0));
		const startY = hash(seed.mul(13.0)).sub(0.5).mul(5.0);

		// Approximate "init" for the bounce direction — the spiral's first
		// point. Bounce overshoots along that approach vector.
		const init = vec3(cos(startAng).mul(startRad), startY, sin(startAng).mul(startRad).mul(0.45));

		// Current angle subtracts from the spiral as ei rises, so the
		// particle's rotation slows then halts at the target.
		const curAng = startAng.add(ROTATIONS.mul(6.2832).mul(float(1.0).sub(ei)));
		const curRad = mix(startRad, float(0), ei);
		const spiralXY = vec3(cos(curAng).mul(curRad), mix(startY, float(0), ei), sin(curAng).mul(curRad).mul(0.45));

		// Blend the spiral into the target — spiral dominates early, target
		// dominates late. `pow(ei, 2.5)` gives a soft landing.
		const traveling = mix(spiralXY, target, ei.pow(2.5)).add(target.sub(init).mul(bounce));

		// Gentle orbital idle so the field doesn't look frozen.
		const orbitAng = t.mul(0.12).add(hash(seed.mul(0.03)).mul(6.2832));
		const orbit = vec3(cos(orbitAng).mul(0.018), 0, sin(orbitAng).mul(0.03));
		const pos = traveling.add(orbit.add(calmIdle(t, seed, target)).mul(ei)).add(innerLife(t, seed, ei));

		// Colour: radial gradient from text center outward.
		const dist = length(target.xy);
		const ct = dist.div(5.0).clamp(0, 1).mul(0.6).add(hash(seed.mul(1.7)).mul(0.4));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(0.8).add(seed.mul(0.05))).mul(0.5).add(0.5);
		const sz = float(0.032).add(twinkle.mul(0.018)).mul(float(1.0).add(float(0.4).mul(float(1.0).sub(ei))));
		const alpha = float(0.24).add(twinkle.mul(0.1)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Bloom --------------------------------------------------------
// All particles start at one tight cluster at the text center. They burst
// outward to their target via an ease-out (sqrt) curve — very fast start,
// slow elegant landing. Flower opening.
const bloom = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode, easing: Easing): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, easing, ({ seed, target, t, pi, ei, bounce, stops }) => {
		const init = vec3(
			hash(seed.mul(7.0)).sub(0.5).mul(0.25),
			hash(seed.mul(11.0)).sub(0.5).mul(0.25),
			hash(seed.mul(13.0)).sub(0.5).mul(0.4).sub(0.3)
		);

		// sqrt(ei) = ease-out: fast in early, slow at end. Bounce overshoots
		// outward from the center (continuing the petal-opening direction).
		const traveling = mix(init, target, sqrt(ei)).add(target.sub(init).mul(bounce));

		const pos = traveling.add(calmIdle(t, seed, target).mul(ei)).add(innerLife(t, seed, ei));

		// Colour: warmer toward the center, cooler at extremes.
		const dist = length(target);
		const ct = dist.div(5.5).clamp(0, 1).mul(0.6).add(hash(seed.mul(1.7)).mul(0.4));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(0.85).add(seed.mul(0.05))).mul(0.5).add(0.5);
		const sz = float(0.032).add(twinkle.mul(0.018)).mul(float(1.0).add(float(0.5).mul(float(1.0).sub(ei))));
		const alpha = float(0.24).add(twinkle.mul(0.1)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Stream -------------------------------------------------------
// Particles flow from one corner along a sinusoidal-perpendicular path,
// like a winding river. The wave amplitude peaks mid-flight, giving the
// "stream" its bend.
const stream = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode, easing: Easing): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, easing, ({ seed, target, t, pi, ei, bounce, stops }) => {
		// Source zone at the lower-left, with depth variation so streams have
		// a 3D layered feel.
		const init = vec3(
			float(-11.0).add(hash(seed.mul(7.0)).sub(0.5).mul(3.0)),
			float(-6.5).add(hash(seed.mul(11.0)).mul(6.0)),
			hash(seed.mul(13.0)).sub(0.5).mul(4.0)
		);

		const linear = mix(init, target, ei);

		// 2D perpendicular to the travel direction in the xy plane.
		const toTarget = target.sub(init);
		const perp = vec3(toTarget.y.negate(), toTarget.x, 0).normalize();
		// Wave amplitude high in the middle, zero at endpoints.
		const waveAmp = ei.mul(float(1.0).sub(ei)).mul(4.0);
		const wavePhase = ei.mul(14.0).add(hash(seed.mul(0.03)).mul(6.2832));
		const wave = perp.mul(sin(wavePhase).mul(0.55).mul(waveAmp));

		// Bounce overshoots in the original flow direction past the target.
		const bounceOffset = toTarget.mul(bounce);
		const traveling = linear.add(wave).add(bounceOffset);

		const pos = traveling.add(calmIdle(t, seed, target).mul(ei)).add(innerLife(t, seed, ei));

		// Colour: y-gradient plus a slow color flow across time.
		const flow = sin(t.mul(0.35).add(target.x.mul(0.2))).mul(0.15);
		const ct = target.y.mul(0.15).add(0.5).add(flow).clamp(0, 1);
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(0.9).add(seed.mul(0.05))).mul(0.5).add(0.5);
		const sz = float(0.032).add(twinkle.mul(0.018)).mul(float(1.0).add(float(0.4).mul(float(1.0).sub(ei))));
		const alpha = float(0.24).add(twinkle.mul(0.1)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

// ---------- Magnet -------------------------------------------------------
// Particles approach from random 3D directions in a straight line. The
// "snap to target" feel that defines a magnet comes from picking Spring
// (or Bounce) easing — that's now a *system* property, applied uniformly
// across all effects, so the user controls landing behaviour separately
// from approach path.
const magnet = (palette: PaletteSpec, aTarget: TslNode, aSeed: TslNode, easing: Easing): EffectMaterial =>
	buildMaterial(palette, aTarget, aSeed, easing, ({ seed, target, t, pi, ei, bounce, stops }) => {
		const dir = vec3(
			hash(seed.mul(7.0)).sub(0.5),
			hash(seed.mul(11.0)).sub(0.5),
			hash(seed.mul(13.0)).sub(0.5)
		).normalize();
		const startDist = float(4.5).add(hash(seed.mul(17.0)).mul(3.0));
		const init = target.add(dir.mul(startDist));

		// Straight-line approach + bounce overshoot in approach direction
		// (target − init).
		const traveling = mix(init, target, ei).add(target.sub(init).mul(bounce));

		const pos = traveling.add(calmIdle(t, seed, target).mul(ei)).add(innerLife(t, seed, ei));

		const ct = hash(seed.mul(1.7));
		const col = gradient4(stops[0], stops[1], stops[2], stops[3], ct);

		const twinkle = sin(t.mul(0.95).add(seed.mul(0.05))).mul(0.5).add(0.5);
		const sz = float(0.032).add(twinkle.mul(0.018)).mul(float(1.0).add(float(0.45).mul(float(1.0).sub(ei))));
		const alpha = float(0.24).add(twinkle.mul(0.1)).mul(pi.clamp(0.3, 1.0));
		return { position: pos, color: col, size: sz, alpha };
	});

type EffectBuilder = (
	p: PaletteSpec,
	t: TslNode,
	s: TslNode,
	easing: Easing
) => EffectMaterial;

const REGISTRY: Record<EffectId, EffectBuilder> = {
	rain,
	swirl,
	bloom,
	stream,
	magnet
};

export function buildEffect(
	id: EffectId,
	paletteId: keyof typeof PALETTES,
	aTarget: TslNode,
	aSeed: TslNode,
	easing: Easing
): EffectMaterial {
	return REGISTRY[id](PALETTES[paletteId], aTarget, aSeed, easing);
}

export const EFFECT_ORDER: EffectId[] = ['rain', 'swirl', 'bloom', 'stream', 'magnet'];

export const EFFECT_LABELS: Record<EffectId, string> = {
	rain: 'Rain',
	swirl: 'Swirl',
	bloom: 'Bloom',
	stream: 'Stream',
	magnet: 'Magnet'
};
