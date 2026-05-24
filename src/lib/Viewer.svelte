<script lang="ts">
	interface Props {
		from?: string;
		onCreateNew: () => void;
		onReplay: () => void;
	}
	let { from, onCreateNew, onReplay }: Props = $props();
</script>

<div class="viewer-chrome">
	{#if from}
		<div class="from-label">
			<span class="from-prefix">from</span>
			<span class="from-name">{from}</span>
		</div>
	{/if}
	<div class="actions">
		<button type="button" class="action" onclick={onReplay} aria-label="Replay">
			↺ Replay
		</button>
		<button type="button" class="action primary" onclick={onCreateNew}>
			Make your own
		</button>
	</div>
</div>

<style>
	.viewer-chrome {
		position: absolute;
		inset: 0;
		pointer-events: none;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		align-items: center;
		padding: 2rem 1.5rem;
		color: #f4f3ff;
		font: 14px/1.4 system-ui, -apple-system, sans-serif;
	}
	.from-label {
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
	.actions {
		display: flex;
		gap: 0.6rem;
		pointer-events: auto;
	}
	.action {
		padding: 0.6rem 1rem;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.13);
		background: rgba(14, 16, 28, 0.5);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		color: #f4f3ff;
		font: 600 13px/1 system-ui, -apple-system, sans-serif;
		letter-spacing: 0.02em;
		cursor: pointer;
		transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
	}
	.action:hover {
		background: rgba(30, 32, 50, 0.7);
		border-color: rgba(255, 255, 255, 0.25);
	}
	.action.primary {
		background: linear-gradient(135deg, #fff8e3 0%, #ffd770 50%, #ff9a8a 100%);
		color: #0c0e1c;
		border-color: transparent;
		box-shadow: 0 10px 28px -10px rgba(255, 200, 130, 0.55);
	}
	.action.primary:hover {
		filter: brightness(1.05);
		transform: translateY(-1px);
	}
</style>
