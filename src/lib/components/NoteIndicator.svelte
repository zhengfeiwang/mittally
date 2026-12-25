<script lang="ts">
	interface Props {
		note: string;
	}

	let { note }: Props = $props();

	let triggerEl = $state<HTMLButtonElement | null>(null);
	let open = $state(false);
	let popoverStyle = $state('');

	function show(): void {
		if (!triggerEl) return;
		const rect = triggerEl.getBoundingClientRect();
		const maxWidth = 320;
		const margin = 12;
		const left = Math.min(Math.max(margin, rect.left), window.innerWidth - maxWidth - margin);
		const showAbove = window.innerHeight - rect.bottom < 120 && rect.top > 120;
		if (showAbove) {
			popoverStyle = `left: ${left}px; bottom: ${window.innerHeight - rect.top + 6}px;`;
		} else {
			popoverStyle = `left: ${left}px; top: ${rect.bottom + 6}px;`;
		}
		open = true;
	}

	function hide(): void {
		open = false;
	}
</script>

<button
	bind:this={triggerEl}
	type="button"
	class="note-preview"
	aria-label={note}
	onmouseenter={show}
	onmouseleave={hide}
	onfocus={show}
	onblur={hide}
>
	<svg
		width="12"
		height="12"
		viewBox="0 0 16 16"
		fill="none"
		stroke="currentColor"
		stroke-width="1.5"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M3 2.5h10a1 1 0 0 1 1 1v7.25L10.75 14H3a1 1 0 0 1-1-1v-9.5a1 1 0 0 1 1-1Z" />
		<path d="M10.5 14v-3a.5.5 0 0 1 .5-.5h3" />
		<path d="M5 6h6" />
		<path d="M5 9h4" />
	</svg>
	<span class="note-preview-text">{note}</span>
</button>

{#if open}
	<div class="note-popover" role="tooltip" style={popoverStyle}>
		{note}
	</div>
{/if}
