<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { getStrings, type Locale } from '$lib/strings';
	import type { TransactionView } from '$lib/types';

	interface Props {
		txn: TransactionView | null;
		x: number;
		y: number;
		locale: Locale;
		showViewAccount?: boolean;
		onEdit: (txn: TransactionView) => void;
		onToggleCleared: (txn: TransactionView) => void;
		onDelete: (txn: TransactionView) => void;
		onClose: () => void;
	}

	let {
		txn,
		x,
		y,
		locale,
		showViewAccount = true,
		onEdit,
		onToggleCleared,
		onDelete,
		onClose
	}: Props = $props();

	let s = $derived(getStrings(locale));
	let menuEl: HTMLDivElement | undefined = $state();

	let clampedX = $derived.by(() => {
		if (typeof window === 'undefined') return x;
		return Math.min(x, Math.max(8, window.innerWidth - 220));
	});

	let clampedY = $derived.by(() => {
		if (typeof window === 'undefined') return y;
		return Math.min(y, Math.max(8, window.innerHeight - 200));
	});

	$effect(() => {
		if (!txn) return;
		function handleKey(e: KeyboardEvent): void {
			if (e.key === 'Escape') onClose();
		}
		function handlePointer(e: MouseEvent): void {
			if (menuEl && !menuEl.contains(e.target as Node)) {
				onClose();
			}
		}
		function handleScroll(): void {
			onClose();
		}
		window.addEventListener('keydown', handleKey);
		window.addEventListener('mousedown', handlePointer);
		window.addEventListener('scroll', handleScroll, true);
		return () => {
			window.removeEventListener('keydown', handleKey);
			window.removeEventListener('mousedown', handlePointer);
			window.removeEventListener('scroll', handleScroll, true);
		};
	});

	let canEdit = $derived(txn !== null && (txn.kind === 'ordinary' || txn.kind === 'transfer'));
	let canToggleCleared = $derived(txn !== null && txn.kind !== 'opening_balance');
	let canDelete = $derived(txn !== null && txn.kind !== 'opening_balance');
</script>

{#if txn}
	<div
		bind:this={menuEl}
		class="context-menu"
		role="menu"
		style={`left: ${clampedX}px; top: ${clampedY}px;`}
	>
		{#if canEdit}
			<button
				type="button"
				role="menuitem"
				class="context-menu-item"
				onclick={() => {
					const target = txn;
					onClose();
					onEdit(target);
				}}
			>
				<span>{s.common.edit}</span>
			</button>
		{/if}

		{#if canToggleCleared}
			<button
				type="button"
				role="menuitem"
				class="context-menu-item"
				onclick={() => {
					const target = txn;
					onClose();
					onToggleCleared(target);
				}}
			>
				<span class={`status-pill ${txn.cleared === 'uncleared' ? 'status-c' : 'status-u'}`}>
					{txn.cleared === 'uncleared' ? 'C' : 'U'}
				</span>
				<span>
					{txn.cleared === 'uncleared'
						? s.register.contextMarkCleared
						: s.register.contextMarkUncleared}
				</span>
			</button>
		{/if}

		{#if showViewAccount}
			<button
				type="button"
				role="menuitem"
				class="context-menu-item"
				onclick={() => {
					const accId = txn.accountId;
					onClose();
					void goto(resolve('/accounts/[id]', { id: accId }));
				}}
			>
				<span>{s.register.contextViewAccount}</span>
			</button>
		{/if}

		{#if canDelete}
			<div class="context-menu-divider" role="separator"></div>
			<button
				type="button"
				role="menuitem"
				class="context-menu-item danger"
				onclick={() => {
					const target = txn;
					onClose();
					onDelete(target);
				}}
			>
				<span>{s.common.delete}</span>
			</button>
		{/if}
	</div>
{/if}
