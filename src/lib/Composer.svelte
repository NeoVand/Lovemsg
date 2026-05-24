<script lang="ts">
	import { buildShareUrl, type EffectId, type Palette, type Payload } from './payload';
	import { PALETTE_ORDER, PALETTES } from './palettes';
	import { EFFECT_LABELS, EFFECT_ORDER } from './scene/effects';

	interface Props {
		text: string;
		effect: EffectId;
		palette: Palette;
		from: string;
		onChange: (patch: Partial<Pick<Payload, 't' | 'e' | 'p' | 'f'>>) => void;
		onReplay: () => void;
	}

	let { text, effect, palette, from, onChange, onReplay }: Props = $props();

	let shareStatus: 'idle' | 'copied' | 'error' = $state('idle');
	let busy = $state(false);

	const TEXT_LIMIT = 280;

	async function share() {
		busy = true;
		try {
			const url = await buildShareUrl({
				t: text,
				e: effect,
				p: palette,
				...(from ? { f: from } : {})
			});
			// Reflect locally first so reload / back-button works.
			history.replaceState({}, '', url);
			await navigator.clipboard.writeText(url);
			shareStatus = 'copied';
			setTimeout(() => (shareStatus = 'idle'), 2400);
		} catch (err) {
			console.error('lovemsg: share failed', err);
			shareStatus = 'error';
			setTimeout(() => (shareStatus = 'idle'), 2400);
		} finally {
			busy = false;
		}
	}

	const charCount = $derived(text.length);
	const overLimit = $derived(charCount > TEXT_LIMIT);
</script>

<div class="composer" role="form" aria-label="Compose your message">
	<div class="row text-row">
		<textarea
			class="msg-input"
			value={text}
			oninput={(e) =>
				onChange({ t: (e.currentTarget as HTMLTextAreaElement).value.slice(0, TEXT_LIMIT * 1.2) })}
			placeholder="Write something beautiful…"
			rows="2"
			maxlength={TEXT_LIMIT + 20}
			aria-label="Message"
			spellcheck="true"
		></textarea>
		<span class="counter" class:over={overLimit}>
			{charCount} / {TEXT_LIMIT}
		</span>
	</div>

	<div class="row chip-row" aria-label="Effect">
		{#each EFFECT_ORDER as id (id)}
			<button
				type="button"
				class="chip"
				class:active={effect === id}
				onclick={() => {
					onChange({ e: id });
					onReplay();
				}}
				aria-pressed={effect === id}
			>
				{EFFECT_LABELS[id]}
			</button>
		{/each}
	</div>

	<div class="row chip-row" aria-label="Palette">
		{#each PALETTE_ORDER as id (id)}
			<button
				type="button"
				class="palette"
				class:active={palette === id}
				onclick={() => onChange({ p: id })}
				style:--p0={'#' + PALETTES[id].stops[0].getHexString()}
				style:--p1={'#' + PALETTES[id].stops[1].getHexString()}
				style:--p2={'#' + PALETTES[id].stops[2].getHexString()}
				style:--p3={'#' + PALETTES[id].stops[3].getHexString()}
				aria-pressed={palette === id}
				aria-label={PALETTES[id].name}
			>
				<span class="swatch"></span>
				<span class="palette-name">{PALETTES[id].name}</span>
			</button>
		{/each}
	</div>

	<div class="row foot-row">
		<input
			class="from-input"
			type="text"
			value={from}
			oninput={(e) => onChange({ f: (e.currentTarget as HTMLInputElement).value.slice(0, 40) })}
			placeholder="From… (optional)"
			maxlength="40"
			aria-label="From"
		/>
		<button type="button" class="share" onclick={share} disabled={busy || overLimit}>
			{#if shareStatus === 'copied'}
				Link copied ✓
			{:else if shareStatus === 'error'}
				Couldn't copy — try again
			{:else}
				Copy share link
			{/if}
		</button>
	</div>
</div>

<style>
	.composer {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
		padding: 1rem 1.1rem 1.05rem;
		border-radius: 1.1rem;
		background: rgba(14, 16, 28, 0.55);
		border: 1px solid rgba(255, 255, 255, 0.08);
		backdrop-filter: blur(18px) saturate(140%);
		-webkit-backdrop-filter: blur(18px) saturate(140%);
		box-shadow:
			0 24px 60px -20px rgba(0, 0, 0, 0.6),
			0 1px 0 rgba(255, 255, 255, 0.05) inset;
		color: #f4f3ff;
		font: 14px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif;
		max-width: 720px;
		width: 100%;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
	}
	.text-row {
		align-items: flex-end;
	}
	.msg-input {
		flex: 1 1 auto;
		min-width: 0;
		font: 500 17px/1.35 system-ui, -apple-system, sans-serif;
		color: #fafaff;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid rgba(255, 255, 255, 0.1);
		border-radius: 0.7rem;
		padding: 0.65rem 0.85rem;
		resize: none;
		outline: none;
		transition: border-color 0.15s ease, background 0.15s ease;
	}
	.msg-input::placeholder {
		color: rgba(245, 245, 255, 0.45);
	}
	.msg-input:focus {
		border-color: rgba(255, 255, 255, 0.28);
		background: rgba(255, 255, 255, 0.06);
	}
	.counter {
		font-size: 11px;
		opacity: 0.55;
		letter-spacing: 0.04em;
		padding-bottom: 4px;
	}
	.counter.over {
		color: #ffb1b1;
		opacity: 1;
	}
	.chip {
		padding: 0.4rem 0.85rem;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.13);
		background: rgba(255, 255, 255, 0.03);
		color: rgba(245, 245, 255, 0.78);
		font-size: 12.5px;
		letter-spacing: 0.02em;
		cursor: pointer;
		transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease,
			transform 0.1s ease;
	}
	.chip:hover {
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}
	.chip.active {
		background: rgba(255, 255, 255, 0.15);
		color: #fff;
		border-color: rgba(255, 255, 255, 0.45);
	}
	.palette {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.3rem 0.65rem 0.3rem 0.4rem;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.12);
		background: rgba(255, 255, 255, 0.03);
		color: rgba(245, 245, 255, 0.78);
		font-size: 12.5px;
		cursor: pointer;
		transition: border-color 0.15s ease, background 0.15s ease;
	}
	.palette .swatch {
		display: inline-block;
		width: 22px;
		height: 14px;
		border-radius: 999px;
		background: linear-gradient(90deg, var(--p0), var(--p1), var(--p2), var(--p3));
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35) inset;
	}
	.palette:hover {
		background: rgba(255, 255, 255, 0.08);
	}
	.palette.active {
		border-color: rgba(255, 255, 255, 0.55);
		background: rgba(255, 255, 255, 0.1);
		color: #fff;
	}
	.foot-row {
		margin-top: 0.1rem;
		gap: 0.6rem;
	}
	.from-input {
		flex: 1 1 180px;
		min-width: 0;
		font: 500 13px/1.3 system-ui, -apple-system, sans-serif;
		color: #fafaff;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid rgba(255, 255, 255, 0.1);
		border-radius: 0.55rem;
		padding: 0.5rem 0.7rem;
		outline: none;
	}
	.from-input::placeholder {
		color: rgba(245, 245, 255, 0.4);
	}
	.from-input:focus {
		border-color: rgba(255, 255, 255, 0.28);
		background: rgba(255, 255, 255, 0.06);
	}
	.share {
		flex: 0 0 auto;
		padding: 0.6rem 1rem;
		border-radius: 0.6rem;
		border: 0;
		font: 600 13.5px/1 system-ui, -apple-system, sans-serif;
		letter-spacing: 0.02em;
		color: #0c0e1c;
		background: linear-gradient(135deg, #fff8e3 0%, #ffd770 50%, #ff9a8a 100%);
		cursor: pointer;
		transition: transform 0.1s ease, box-shadow 0.15s ease, filter 0.15s ease;
		box-shadow: 0 8px 24px -8px rgba(255, 200, 130, 0.55);
	}
	.share:hover {
		transform: translateY(-1px);
		filter: brightness(1.05);
	}
	.share:active {
		transform: translateY(0);
	}
	.share:disabled {
		opacity: 0.45;
		cursor: not-allowed;
		filter: saturate(0.4);
	}
	@media (max-width: 540px) {
		.composer {
			padding: 0.85rem;
		}
		.msg-input {
			font-size: 15px;
		}
	}
</style>
