/**
 * Color palettes for messages. Each palette defines a small gradient that
 * the effect sampler maps along the particle field for visual depth.
 */
import { Color } from 'three/webgpu';
import type { Palette } from './payload';

export interface PaletteSpec {
	id: Palette;
	name: string;
	/** Background CSS gradient (used outside the canvas). */
	bg: string;
	/** Up to four stops used inside shaders. RGB in 0..1, packed into Color. */
	stops: [Color, Color, Color, Color];
	/** Accent for UI chrome. */
	accent: string;
}

function c(hex: number) {
	return new Color(hex);
}

export const PALETTES: Record<Palette, PaletteSpec> = {
	aurora: {
		id: 'aurora',
		name: 'Aurora',
		bg: 'radial-gradient(120% 80% at 50% 0%, #0a1a3a 0%, #03060e 70%)',
		stops: [c(0x4cf0c8), c(0x4a8df0), c(0x9b6df0), c(0xff7ad9)],
		accent: '#9be8d4'
	},
	sunset: {
		id: 'sunset',
		name: 'Sunset',
		bg: 'radial-gradient(120% 80% at 50% 100%, #2a0f2a 0%, #04030b 70%)',
		stops: [c(0xfff1b8), c(0xffb56b), c(0xff6e7f), c(0x8a4dff)],
		accent: '#ffb56b'
	},
	rose: {
		id: 'rose',
		name: 'Rose',
		bg: 'radial-gradient(120% 80% at 50% 0%, #2a0a1d 0%, #07020b 70%)',
		stops: [c(0xfff0f6), c(0xffb1d5), c(0xff6aa3), c(0xb02a6a)],
		accent: '#ffb1d5'
	},
	ocean: {
		id: 'ocean',
		name: 'Ocean',
		bg: 'radial-gradient(120% 80% at 50% 0%, #001a2e 0%, #000509 70%)',
		stops: [c(0xb3f0ff), c(0x4dc6ff), c(0x1c6fea), c(0x101f6b)],
		accent: '#4dc6ff'
	},
	gold: {
		id: 'gold',
		name: 'Gold',
		bg: 'radial-gradient(120% 80% at 50% 0%, #1a1404 0%, #060501 70%)',
		stops: [c(0xfff5d2), c(0xffd770), c(0xe69a1e), c(0x6e3a05)],
		accent: '#ffd770'
	},
	mono: {
		id: 'mono',
		name: 'Mono',
		bg: 'radial-gradient(120% 80% at 50% 0%, #1a1a1f 0%, #060608 70%)',
		stops: [c(0xffffff), c(0xd9d9e0), c(0x8b8b95), c(0x2e2e36)],
		accent: '#ffffff'
	}
};

export const PALETTE_ORDER: Palette[] = ['aurora', 'sunset', 'rose', 'ocean', 'gold', 'mono'];
