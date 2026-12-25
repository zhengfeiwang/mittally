<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiClientError, apiRequest } from '$lib/api';
	import NoteIndicator from '$lib/components/NoteIndicator.svelte';
	import RowContextMenu from '$lib/components/RowContextMenu.svelte';
	import TransactionInlineEditor from '$lib/components/TransactionInlineEditor.svelte';
	import { formatAccountLabel, formatCny, formatDisplayDate, formatSignedCny } from '$lib/format';
	import { getStrings } from '$lib/strings';
	import type { ClearedState, TransactionView } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let s = $derived(getStrings(data.locale));
	let inlineEditTxnId = $state<string | null>(null);
	let ctxMenu = $state<{ txn: TransactionView; x: number; y: number } | null>(null);
	let errorMsg = $state<string | null>(null);
	let noticeMsg = $state<string | null>(null);

	async function toggleCleared(txn: TransactionView): Promise<void> {
		if (txn.kind === 'opening_balance') return;
		const next: ClearedState = txn.cleared === 'uncleared' ? 'cleared' : 'uncleared';
		if (
			txn.cleared === 'reconciled' &&
			!confirm('Revert this reconciled entry back to Uncleared?')
		) {
			return;
		}
		errorMsg = null;
		try {
			await apiRequest(`/api/transactions/${txn.id}/cleared`, {
				method: 'PATCH',
				body: { cleared: next }
			});
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		}
	}

	async function handleDelete(txn: TransactionView): Promise<void> {
		if (txn.kind === 'opening_balance') return;
		const isTransfer = txn.kind === 'transfer' && Boolean(txn.transferId);
		const prompt = isTransfer
			? 'Delete this transfer? Both linked sides will be removed.'
			: `Delete this ${txn.payeeName ?? 'transaction'} (${formatSignedCny(txn.amount)})?`;
		if (!confirm(prompt)) return;
		errorMsg = null;
		noticeMsg = null;
		const url = isTransfer ? `/api/transfers/${txn.transferId}` : `/api/transactions/${txn.id}`;
		try {
			await apiRequest(url, { method: 'DELETE' });
			if (inlineEditTxnId === txn.id) inlineEditTxnId = null;
			noticeMsg = s.register.deletedNotice;
			await invalidateAll();
		} catch (err) {
			if (err instanceof ApiClientError && err.code === 'RECONCILED_CONFIRMATION_REQUIRED') {
				if (confirm(err.message)) {
					try {
						await apiRequest(`${url}?confirmReconciled=true`, { method: 'DELETE' });
						if (inlineEditTxnId === txn.id) inlineEditTxnId = null;
						noticeMsg = s.register.deletedNotice;
						await invalidateAll();
					} catch (retryErr) {
						errorMsg =
							retryErr instanceof ApiClientError ? retryErr.message : s.common.genericError;
					}
				}
			} else {
				errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
			}
		}
	}

	let selectedAccountName = $derived(
		data.filters.accountId
			? (data.accounts.find((a) => a.id === data.filters.accountId)?.name ?? s.common.allAccounts)
			: s.common.allAccounts
	);

	let dateScopeLabel = $derived.by(() => {
		if (data.filters.dateFrom && data.filters.dateTo) {
			return `${data.filters.dateFrom} – ${data.filters.dateTo}`;
		}
		if (data.filters.dateFrom) return `From ${data.filters.dateFrom}`;
		if (data.filters.dateTo) return `Through ${data.filters.dateTo}`;
		return s.common.allDates;
	});

	let hasFilters = $derived(
		Boolean(data.filters.accountId || data.filters.dateFrom || data.filters.dateTo)
	);
</script>

<div class="page-header">
	<div>
		<a class="muted" href={resolve('/tags')}>← {s.tags.backToTags}</a>
		<h1 style="margin-top: 0.25rem;">{data.tag.name}</h1>
	</div>
	<div class="scope-bar" data-testid="tag-scope">
		<span>{s.tags.detailScopePrefix}</span>
		<span class="badge">{selectedAccountName}</span>
		<span class="badge">{dateScopeLabel}</span>
	</div>
</div>

{#if errorMsg}
	<div class="alert alert-error" role="alert">{errorMsg}</div>
{/if}
{#if noticeMsg}
	<div class="alert alert-success" role="status">{noticeMsg}</div>
{/if}

<section class="card" aria-label="Filter tag results">
	<form method="GET" action={`/tags/${data.tag.id}`}>
		<div class="form-grid">
			<div class="field">
				<label for="filter-account">{s.common.account}</label>
				<select id="filter-account" name="accountId" value={data.filters.accountId}>
					<option value="">{s.common.allAccounts}</option>
					{#each data.accounts as acc (acc.id)}
						<option value={acc.id}>
							{formatAccountLabel(acc, data.accounts, s.accountTypes)}
						</option>
					{/each}
				</select>
			</div>
			<div class="field">
				<label for="filter-from">{s.common.fromDate}</label>
				<input id="filter-from" type="date" name="dateFrom" value={data.filters.dateFrom} />
			</div>
			<div class="field">
				<label for="filter-to">{s.common.toDate}</label>
				<input id="filter-to" type="date" name="dateTo" value={data.filters.dateTo} />
			</div>
		</div>
		<div class="actions">
			<button type="submit" class="btn btn-primary btn-sm">{s.common.apply}</button>
			{#if hasFilters}
				<a class="btn btn-sm" href={resolve('/tags/[id]', { id: data.tag.id })}>
					{s.common.reset}
				</a>
			{/if}
		</div>
	</form>
</section>

<section class="card" aria-labelledby="tag-totals-heading">
	<h2 id="tag-totals-heading">{s.register.activityHeading}</h2>
	<div class="summary-grid">
		<div class="stat">
			<div class="stat-label">{s.common.moneyOut}</div>
			<div class="stat-value num" data-testid="tag-money-out">
				{formatCny(data.summary.moneyOut)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.moneyIn}</div>
			<div class="stat-value num" data-testid="tag-money-in">
				{formatCny(data.summary.moneyIn)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.signedNet}</div>
			<div
				class={`stat-value num ${data.summary.net > 0 ? 'positive' : data.summary.net < 0 ? 'negative' : ''}`}
				data-testid="tag-net"
			>
				{formatSignedCny(data.summary.net)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.lines} / {s.common.transactions}</div>
			<div class="stat-value num" data-testid="tag-counts">
				{data.summary.count} / {data.summary.transactionCount}
			</div>
		</div>
	</div>
	<p class="muted" style="margin: 0.65rem 0 0;">{s.tags.activityExclusionNote}</p>
</section>

<section class="card" aria-labelledby="tag-txns-heading">
	<h2 id="tag-txns-heading">{s.common.transactions}</h2>
	{#if data.transactions.length === 0}
		<p class="muted">{s.tags.noMatchingTransactions}</p>
	{:else}
		<div class="table-wrap">
			<table class="txn-table">
				<thead>
					<tr>
						<th style="width: 1%; white-space: nowrap;" title={s.register.clearedColTitle}
							><span class="muted">{s.register.clearedCol}</span></th
						>
						<th class="col-date">{s.common.date}</th>
						<th class="col-account">{s.common.account}</th>
						<th class="col-payee">{s.common.payee}</th>
						<th class="num col-amount">{s.common.amount}</th>
						<th class="col-actions">{s.common.actions}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.transactions as txn (txn.id)}
						<tr
							oncontextmenu={(e) => {
								e.preventDefault();
								ctxMenu = { txn, x: e.clientX, y: e.clientY };
							}}
						>
							<td>
								<button
									type="button"
									class={`status-pill ${txn.cleared === 'reconciled' ? 'status-r' : txn.cleared === 'cleared' ? 'status-c' : 'status-u'}`}
									style={`cursor: ${txn.kind === 'opening_balance' ? 'default' : 'pointer'};`}
									title={s.reconcile.clearedStates[txn.cleared]}
									aria-label={`${s.reconcile.clearedStates[txn.cleared]} — toggle cleared`}
									disabled={txn.kind === 'opening_balance'}
									onclick={() => toggleCleared(txn)}
								>
									{txn.cleared === 'reconciled' ? 'R' : txn.cleared === 'cleared' ? 'C' : 'U'}
								</button>
							</td>
							<td class="num col-date">{formatDisplayDate(txn.date)}</td>
							<td class="col-account">
								<div>
									<a
										href={resolve('/accounts/[id]', { id: txn.accountId })}
										style="color: var(--text); font-weight: 500;"
									>
										{txn.accountName}
									</a>
								</div>
								<div class="muted" style="font-size: 0.76rem;">
									{s.accountTypes[txn.accountType]}
								</div>
							</td>
							<td class="col-payee">
								<div class="payee-cell-line">
									{#if txn.kind === 'transfer' && txn.counterpartAccountName}
										{@const cpLabel = txn.counterpartAccountType
											? `${txn.counterpartAccountName} (${s.accountTypes[txn.counterpartAccountType]})`
											: txn.counterpartAccountName}
										<span>
											{txn.amount < 0
												? s.register.transferToLabel(cpLabel)
												: s.register.transferFromLabel(cpLabel)}
										</span>
										<span class="badge">{s.transactionKinds.transfer}</span>
									{:else}
										<span>{txn.payeeName ?? s.transactionKinds[txn.kind]}</span>
										{#if txn.kind !== 'ordinary'}
											<span class="badge">{s.transactionKinds[txn.kind]}</span>
										{/if}
									{/if}
								</div>
								{#if txn.notes}
									<div><NoteIndicator note={txn.notes} /></div>
								{/if}
							</td>
							<td
								class={`num col-amount ${txn.amount > 0 ? 'positive' : txn.amount < 0 ? 'negative' : ''}`}
							>
								{formatSignedCny(txn.amount)}
							</td>
							<td class="col-actions">
								{#if txn.kind === 'ordinary' || (txn.kind === 'transfer' && txn.transferId)}
									<div class="tag-row">
										<button
											type="button"
											class="btn btn-sm"
											onclick={() => {
												inlineEditTxnId = inlineEditTxnId === txn.id ? null : txn.id;
											}}
										>
											{inlineEditTxnId === txn.id ? s.common.cancel : s.common.edit}
										</button>
										<button type="button" class="btn btn-sm" onclick={() => handleDelete(txn)}>
											{s.common.delete}
										</button>
									</div>
								{:else if txn.kind !== 'opening_balance'}
									<button type="button" class="btn btn-sm" onclick={() => handleDelete(txn)}>
										{s.common.delete}
									</button>
								{/if}
							</td>
						</tr>

						{#if inlineEditTxnId === txn.id}
							<tr class="inline-edit-row">
								<td colspan="6">
									<TransactionInlineEditor
										{txn}
										accounts={data.accounts}
										categories={data.categories}
										payees={data.payees}
										tags={data.tags}
										allTags={data.allTags}
										locale={data.locale}
										onSaved={async (msg) => {
											inlineEditTxnId = null;
											noticeMsg = msg;
											await invalidateAll();
										}}
										onCancel={() => {
											inlineEditTxnId = null;
										}}
									/>
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<RowContextMenu
	txn={ctxMenu?.txn ?? null}
	x={ctxMenu?.x ?? 0}
	y={ctxMenu?.y ?? 0}
	locale={data.locale}
	onEdit={(t) => {
		inlineEditTxnId = t.id;
	}}
	onToggleCleared={(t) => toggleCleared(t)}
	onDelete={(t) => handleDelete(t)}
	onClose={() => {
		ctxMenu = null;
	}}
/>
