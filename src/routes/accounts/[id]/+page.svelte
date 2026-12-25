<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiClientError, apiRequest } from '$lib/api';
	import NoteIndicator from '$lib/components/NoteIndicator.svelte';
	import RowContextMenu from '$lib/components/RowContextMenu.svelte';
	import TransactionInlineCreator from '$lib/components/TransactionInlineCreator.svelte';
	import TransactionInlineEditor from '$lib/components/TransactionInlineEditor.svelte';
	import { formatAccountBalance, formatCny, formatDisplayDate, formatSignedCny } from '$lib/format';
	import { getStrings } from '$lib/strings';
	import type { ClearedState, TagRef, TransactionsResponse, TransactionView } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let s = $derived(getStrings(data.locale));

	let fDateFrom = $state('');
	let fDateTo = $state('');
	let fCleared = $state('');
	let fQuery = $state('');

	let loadedMore = $state<TransactionView[]>([]);
	let currentNextCursor = $state<string | null>(null);
	let currentHasMore = $state(false);
	let loadingMore = $state(false);
	let expandedTxnIds = $state<string[]>([]);
	let isAddingNew = $state(false);
	let inlineEditTxnId = $state<string | null>(null);
	let ctxMenu = $state<{ txn: TransactionView; x: number; y: number } | null>(null);
	let errorMsg = $state<string | null>(null);
	let noticeMsg = $state<string | null>(null);

	let activeFilterCount = $derived.by(() => {
		let count = 0;
		if (data.filters.dateFrom || data.filters.dateTo) count++;
		if (data.filters.cleared) count++;
		if (data.filters.q) count++;
		return count;
	});
	let filtersExpanded = $state<boolean | null>(null);
	let isFiltersOpen = $derived(filtersExpanded ?? activeFilterCount > 0);

	let displayedTransactions = $derived([...data.transactions, ...loadedMore]);

	let lastAccountId = $state('');
	$effect(() => {
		fDateFrom = data.filters.dateFrom;
		fDateTo = data.filters.dateTo;
		fCleared = data.filters.cleared;
		fQuery = data.filters.q;
		loadedMore = [];
		currentNextCursor = data.nextCursor;
		currentHasMore = data.hasMore;
		if (lastAccountId && lastAccountId !== data.account.id) {
			isAddingNew = false;
			inlineEditTxnId = null;
		}
		lastAccountId = data.account.id;
	});

	function uniqueTags(txn: TransactionView): TagRef[] {
		const seen: string[] = [];
		const out: TagRef[] = [];
		for (const line of txn.lines) {
			for (const tg of line.tags) {
				if (!seen.includes(tg.id)) {
					seen.push(tg.id);
					out.push(tg);
				}
			}
		}
		return out;
	}

	function toggleExpand(id: string): void {
		if (expandedTxnIds.includes(id)) {
			expandedTxnIds = expandedTxnIds.filter((x) => x !== id);
		} else {
			expandedTxnIds = [...expandedTxnIds, id];
		}
	}

	async function applyFilters(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const pairs: [string, string][] = [];
		if (fDateFrom) pairs.push(['dateFrom', fDateFrom]);
		if (fDateTo) pairs.push(['dateTo', fDateTo]);
		if (fCleared) pairs.push(['cleared', fCleared]);
		if (fQuery.trim()) pairs.push(['q', fQuery.trim()]);
		const qs = pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
		const base = resolve('/accounts/[id]', { id: data.account.id });
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		await goto(qs ? `${base}?${qs}` : base);
	}

	async function resetFilters(): Promise<void> {
		await goto(resolve('/accounts/[id]', { id: data.account.id }));
	}

	async function loadMore(): Promise<void> {
		if (!currentNextCursor || loadingMore) return;
		loadingMore = true;
		errorMsg = null;
		try {
			const pairs: [string, string][] = [
				['accountId', data.account.id],
				['limit', '50'],
				['cursor', currentNextCursor]
			];
			if (data.filters.dateFrom) pairs.push(['dateFrom', data.filters.dateFrom]);
			if (data.filters.dateTo) pairs.push(['dateTo', data.filters.dateTo]);
			if (data.filters.cleared) pairs.push(['cleared', data.filters.cleared]);
			if (data.filters.q) pairs.push(['q', data.filters.q]);
			const qs = pairs
				.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
				.join('&');
			const res = await apiRequest<TransactionsResponse>(`/api/transactions?${qs}`);
			loadedMore = [...loadedMore, ...res.transactions];
			currentNextCursor = res.nextCursor;
			currentHasMore = res.hasMore;
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			loadingMore = false;
		}
	}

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
</script>

<div class="page-header">
	<div>
		<p class="muted" style="margin: 0 0 0.25rem;">
			<a href={resolve('/accounts')}>← {s.accounts.backToAccounts}</a>
		</p>
		<div style="display: flex; align-items: center; gap: 0.55rem; flex-wrap: wrap;">
			<h1>{data.account.name}</h1>
			<span class="badge">{s.accountTypes[data.account.type]}</span>
			{#if data.account.archived}
				<span class="badge">{s.common.archived}</span>
			{/if}
			<span class="muted" style="font-size: 0.82rem;">
				{s.accounts.openingDateLabel}: {data.account.openingDate ?? data.account.createdDate}
			</span>
		</div>
		{#if data.account.notes}
			<p class="muted" style="margin: 0.25rem 0 0;">{data.account.notes}</p>
		{/if}
	</div>
	<div class="tag-row">
		<button
			type="button"
			class="btn"
			aria-expanded={isFiltersOpen}
			onclick={() => (filtersExpanded = !isFiltersOpen)}
		>
			{activeFilterCount > 0
				? s.register.activeFiltersCount(activeFilterCount)
				: s.register.filtersToggle}
		</button>
		{#if !data.account.archived}
			<button
				type="button"
				class={isAddingNew ? 'btn' : 'btn btn-primary'}
				aria-expanded={isAddingNew}
				onclick={() => {
					isAddingNew = !isAddingNew;
					if (isAddingNew) inlineEditTxnId = null;
				}}
			>
				{isAddingNew ? s.common.cancel : `+ ${s.register.addTransactionButton}`}
			</button>
		{/if}
	</div>
</div>

{#if errorMsg}
	<div class="alert alert-error" role="alert">{errorMsg}</div>
{/if}
{#if noticeMsg}
	<div class="alert alert-success" role="status">{noticeMsg}</div>
{/if}

<section class="card" aria-labelledby="account-overview-heading">
	<h2 id="account-overview-heading">{s.accounts.title}</h2>
	<div class="summary-grid">
		<div class="stat">
			<div class="stat-label">{s.common.balance}</div>
			<div
				class={`stat-value num ${data.account.balance > 0 ? 'positive' : data.account.balance < 0 ? 'negative' : ''}`}
			>
				{formatAccountBalance(data.account.balance)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.reconcile.clearedBalance}</div>
			<div
				class={`stat-value num ${data.account.clearedBalance > 0 ? 'positive' : data.account.clearedBalance < 0 ? 'negative' : ''}`}
			>
				{formatAccountBalance(data.account.clearedBalance)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.moneyIn}</div>
			<div class="stat-value num positive">{formatCny(data.summary.moneyIn)}</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.moneyOut}</div>
			<div class="stat-value num negative">{formatCny(data.summary.moneyOut)}</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.signedNet}</div>
			<div
				class={`stat-value num ${data.summary.net > 0 ? 'positive' : data.summary.net < 0 ? 'negative' : ''}`}
			>
				{formatSignedCny(data.summary.net)}
			</div>
		</div>
	</div>
	<p class="muted" style="margin: 0.65rem 0 0;">{s.register.activityExclusionNote}</p>
</section>

{#if isFiltersOpen}
	<section class="card" aria-labelledby="account-filters-heading">
		<h2 id="account-filters-heading">{s.register.filtersHeading}</h2>
		<form onsubmit={applyFilters}>
			<div class="form-grid">
				<div class="field">
					<label for="af-from">{s.common.fromDate}</label>
					<input id="af-from" type="date" bind:value={fDateFrom} />
				</div>
				<div class="field">
					<label for="af-to">{s.common.toDate}</label>
					<input id="af-to" type="date" bind:value={fDateTo} />
				</div>
				<div class="field">
					<label for="af-clr">{s.register.clearedColTitle}</label>
					<select id="af-clr" bind:value={fCleared}>
						<option value="">{s.common.allDirections}</option>
						<option value="uncleared">{s.reconcile.clearedStates.uncleared} (U)</option>
						<option value="cleared">{s.reconcile.clearedStates.cleared} (C)</option>
						<option value="reconciled">{s.reconcile.clearedStates.reconciled} (R)</option>
					</select>
				</div>
				<div class="field">
					<label for="af-q">{s.common.search}</label>
					<input
						id="af-q"
						type="text"
						placeholder={s.common.searchPlaceholder}
						bind:value={fQuery}
					/>
				</div>
			</div>
			<div class="actions">
				<button type="submit" class="btn btn-primary btn-sm">{s.common.apply}</button>
				<button type="button" class="btn btn-sm" onclick={resetFilters}>
					{s.common.reset}
				</button>
			</div>
		</form>
	</section>
{/if}

<section class="card" aria-labelledby="account-txns-heading">
	<div class="page-header" style="margin-bottom: 0.75rem;">
		<h2 id="account-txns-heading" style="margin: 0;">
			{s.common.transactions} ({data.totalCount})
		</h2>
	</div>

	{#if !isAddingNew && displayedTransactions.length === 0}
		<p class="muted">{s.accounts.noAccountTransactions}</p>
	{:else}
		<p
			class="muted"
			style="margin: 0 0 0.7rem; display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; font-size: 0.82rem;"
		>
			<span style="display: inline-flex; align-items: center; gap: 0.35rem;"
				><span class="status-pill status-u">U</span> {s.reconcile.clearedStates.uncleared}</span
			>
			<span style="display: inline-flex; align-items: center; gap: 0.35rem;"
				><span class="status-pill status-c">C</span> {s.reconcile.clearedStates.cleared}</span
			>
			<span style="display: inline-flex; align-items: center; gap: 0.35rem;"
				><span class="status-pill status-r">R</span> {s.reconcile.clearedStates.reconciled}</span
			>
		</p>
		<div class="table-wrap">
			<table class="txn-table">
				<thead>
					<tr>
						<th style="width: 1%; white-space: nowrap;" title={s.register.clearedColTitle}
							><span class="muted">{s.register.clearedCol}</span></th
						>
						<th class="col-date">{s.common.date}</th>
						<th class="col-payee">{s.common.payee}</th>
						<th class="col-category">{s.common.category}</th>
						<th>{s.common.tags}</th>
						<th class="num col-amount">{s.common.amount}</th>
						<th class="col-actions">{s.common.actions}</th>
					</tr>
				</thead>
				<tbody>
					{#if isAddingNew}
						<tr class="inline-edit-row">
							<td colspan="7">
								<TransactionInlineCreator
									accounts={data.accounts}
									categories={data.categories}
									payees={data.payees}
									tags={data.tags}
									allTags={data.allTags}
									locale={data.locale}
									defaultAccountId={data.account.id}
									onSaved={async (msg, keepOpen) => {
										noticeMsg = msg;
										if (!keepOpen) isAddingNew = false;
										await invalidateAll();
									}}
									onCancel={() => {
										isAddingNew = false;
									}}
								/>
							</td>
						</tr>
					{/if}
					{#each displayedTransactions as txn (txn.id)}
						{@const tags = uniqueTags(txn)}
						{@const isMultiLine = txn.lines.length > 1}
						{@const isExpanded = expandedTxnIds.includes(txn.id)}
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
									{#if isMultiLine}
										<button
											type="button"
											class="badge"
											style="cursor: pointer;"
											onclick={() => toggleExpand(txn.id)}
										>
											{s.register.splitBadge(txn.lines.length)}
											{isExpanded ? '▾' : '▸'}
										</button>
									{/if}
								</div>
								{#if txn.notes}
									<div><NoteIndicator note={txn.notes} /></div>
								{/if}
							</td>
							<td class="col-category">
								{#if isMultiLine}
									<span class="muted">{s.register.splitBadge(txn.lines.length)}</span>
								{:else}
									{txn.lines[0]?.categoryName ?? s.common.none}
								{/if}
							</td>
							<td>
								{#if tags.length > 0}
									<div class="tag-row">
										{#each tags as tag (tag.id)}
											<a
												class={`tag-pill ${tag.archived ? 'tag-pill-muted' : ''}`}
												href={resolve('/tags/[id]', { id: tag.id })}
											>
												{tag.name}
											</a>
										{/each}
									</div>
								{:else}
									<span class="muted">{s.common.none}</span>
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
								<td colspan="7">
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

						{#if isMultiLine && isExpanded}
							{#each txn.lines as line (line.id)}
								<tr style="background: var(--surface-muted);">
									<td></td>
									<td></td>
									<td class="muted">↳ {line.memo ?? `Line ${line.position + 1}`}</td>
									<td>{line.categoryName ?? s.common.uncategorized}</td>
									<td>
										{#if line.tags.length > 0}
											<div class="tag-row">
												{#each line.tags as tag (tag.id)}
													<a class="tag-pill" href={resolve('/tags/[id]', { id: tag.id })}>
														{tag.name}
													</a>
												{/each}
											</div>
										{:else}
											<span class="muted">{s.common.none}</span>
										{/if}
									</td>
									<td class={`num ${line.amount > 0 ? 'positive' : 'negative'}`}>
										{formatSignedCny(line.amount)}
									</td>
									<td></td>
								</tr>
							{/each}
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
		{#if currentHasMore}
			<div class="actions" style="justify-content: center;">
				<button type="button" class="btn" disabled={loadingMore} onclick={loadMore}>
					{loadingMore
						? s.common.saving
						: s.register.loadMore(displayedTransactions.length, data.totalCount)}
				</button>
			</div>
		{/if}
	{/if}
</section>

<RowContextMenu
	txn={ctxMenu?.txn ?? null}
	x={ctxMenu?.x ?? 0}
	y={ctxMenu?.y ?? 0}
	locale={data.locale}
	showViewAccount={false}
	onEdit={(t) => {
		inlineEditTxnId = t.id;
	}}
	onToggleCleared={(t) => toggleCleared(t)}
	onDelete={(t) => handleDelete(t)}
	onClose={() => {
		ctxMenu = null;
	}}
/>
