<script lang="ts">
	interface Props {
		from?: string;
		/** When true, the Edit pill says "Edit" — caller arrived here from
		 *  Compose via the Preview toggle. When false, the caller arrived via
		 *  a shared URL, so the pill says "Edit this" to hint the recipient
		 *  can modify the received message and share their own. */
		isPreview?: boolean;
		onEdit: () => void;
		onReplay: () => void;
	}
	let { from, isPreview = false, onEdit, onReplay }: Props = $props();
</script>

<div class="viewer-chrome">
	{#if from}
		<div class="from-label">
			<span class="from-prefix">from</span>
			<span class="from-name">{from}</span>
		</div>
	{:else}
		<div></div>
	{/if}

	<button
		type="button"
		class="edit-pill"
		onclick={onEdit}
		aria-label={isPreview ? 'Back to editing' : 'Edit this message'}
		title={isPreview ? 'Back to editing' : 'Edit this message'}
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
			<path d="M11.5 2.5 13.5 4.5 5 13H3v-2L11.5 2.5Z" />
		</svg>
		<span>{isPreview ? 'Edit' : 'Edit this'}</span>
	</button>

	<button type="button" class="replay-pill" onclick={onReplay} aria-label="Replay">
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
			<path d="M13.5 6.5a5.5 5.5 0 1 0-1.6 4.4" />
			<path d="M13.5 2v4.5H9" />
		</svg>
		<span>Replay</span>
	</button>
</div>

<style>
	.viewer-chrome {
		position: absolute;
		inset: 0;
		pointer-events: none;
		padding: 1.5rem 1.25rem max(1.25rem, env(safe-area-inset-bottom));
		display: grid;
		grid-template-columns: 1fr auto;
		grid-template-rows: auto 1fr auto;
		gap: 0.5rem;
		color: #f4f3ff;
		font: 14px/1.4 system-ui, -apple-system, sans-serif;
	}
	.from-label {
		grid-row: 1;
		grid-column: 1 / -1;
		justify-self: center;
		pointer-events: auto;
		display: inline-flex;
		align-items: baseline;
		gap: 0.4rem;
		padding: 0.4rem 0.85rem;
		border-radius: 999px;
		background: rgba(14, 16, 28, 0.45);
		border: 1px solid rgba(255, 255, 255, 0.08);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
	}
	.from-prefix {
		font-size: 11px;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		opacity: 0.55;
	}
	.from-name {
		font-weight: 600;
		font-size: 14px;
	}
	.edit-pill {
		grid-row: 1;
		grid-column: 2;
		justify-self: end;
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
	.edit-pill:hover {
		background: rgba(28, 30, 50, 0.65);
		color: #fff;
		border-color: rgba(255, 255, 255, 0.22);
	}
	.edit-pill svg {
		opacity: 0.85;
	}
	.replay-pill {
		grid-row: 3;
		grid-column: 1 / -1;
		justify-self: center;
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.4rem 0.75rem 0.4rem 0.65rem;
		border-radius: 999px;
		background: rgba(14, 16, 28, 0.4);
		border: 1px solid rgba(255, 255, 255, 0.08);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		color: rgba(245, 245, 255, 0.65);
		font: 600 12px/1 system-ui, -apple-system, sans-serif;
		letter-spacing: 0.02em;
		cursor: pointer;
		transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
	}
	.replay-pill:hover {
		background: rgba(28, 30, 50, 0.6);
		color: #fff;
		border-color: rgba(255, 255, 255, 0.2);
	}
</style>
