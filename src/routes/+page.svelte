<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiClientError, apiRequest } from '$lib/api';
	import Combobox, { type ComboboxOption } from '$lib/components/Combobox.svelte';
	import NoteIndicator from '$lib/components/NoteIndicator.svelte';
	import RowContextMenu from '$lib/components/RowContextMenu.svelte';
	import TransactionInlineCreator from '$lib/components/TransactionInlineCreator.svelte';
	import TransactionInlineEditor from '$lib/components/TransactionInlineEditor.svelte';
	import { formatAccountLabel, formatCny, formatDisplayDate, formatSignedCny } from '$lib/format';
	import { getStrings } from '$lib/strings';
	import type { ClearedState, TransactionsResponse, TransactionView } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let s = $derived(getStrings(data.locale));

	let activeAccounts = $derived(data.accounts.filter((a) => !a.archived));

	// Alerts & inline creation/editing state
	let formError = $state<string | null>(null);
	let savedNotice = $state<string | null>(null);
	let isAddingNew = $state(false);
	let inlineEditTxnId = $state<string | null>(null);
	let ctxMenu = $state<{ txn: TransactionView; x: number; y: number } | null>(null);

	// Register UI state: pagination, expanded splits, bulk selection
	let loadedMoreTransactions = $state<TransactionView[]>([]);
	let currentNextCursor = $state<string | null>(null);
	let currentHasMore = $state(false);
	let loadingMore = $state(false);
	let displayedTransactions = $derived([...data.transactions, ...loadedMoreTransactions]);

	let expandedTxnIds = $state<string[]>([]);
	let bulkSelectedIds = $state<string[]>([]);
	let bulkTagId = $state('');
	let bulkAction = $state<'add' | 'remove'>('add');
	let bulkBusy = $state(false);

	// Filter state (collapsible)
	let fAccountId = $state('');
	let fCategoryId = $state('');
	let fPayeeId = $state('');
	let fDirection = $state('');
	let fDateFrom = $state('');
	let fDateTo = $state('');
	let fQuery = $state('');
	let fTagIds = $state<string[]>([]);
	let fTagMode = $state<'any' | 'all'>('any');
	let fUntagged = $state(false);

	let activeFilterCount = $derived.by(() => {
		let count = 0;
		if (data.filters.accountId) count++;
		if (data.filters.categoryId) count++;
		if (data.filters.payeeId) count++;
		if (data.filters.direction) count++;
		if (data.filters.dateFrom || data.filters.dateTo) count++;
		if (data.filters.q) count++;
		if (data.filters.untagged || data.filters.tagIds.length > 0) count++;
		return count;
	});

	let hasActiveFilters = $derived(activeFilterCount > 0);
	let filtersExpanded = $state<boolean | null>(null);
	let isFiltersOpen = $derived(filtersExpanded ?? hasActiveFilters);

	$effect(() => {
		fAccountId = data.filters.accountId;
		fCategoryId = data.filters.categoryId;
		fPayeeId = data.filters.payeeId;
		fDirection = data.filters.direction;
		fDateFrom = data.filters.dateFrom;
		fDateTo = data.filters.dateTo;
		fQuery = data.filters.q;
		fTagIds = [...data.filters.tagIds];
		fTagMode = data.filters.tagMode;
		fUntagged = data.filters.untagged;
		loadedMoreTransactions = [];
		currentNextCursor = data.nextCursor;
		currentHasMore = data.hasMore;
	});

	let allAccountFilterOptions = $derived<ComboboxOption[]>(
		data.accounts.map((acc) => ({
			value: acc.id,
			label: `${formatAccountLabel(acc, data.accounts, s.accountTypes)}${acc.archived ? ` (${s.common.archived})` : ''}`,
			group: acc.class === 'cash' ? s.accountClasses.cash : s.accountClasses.credit
		}))
	);

	let filterCategoryOptions = $derived<ComboboxOption[]>([
		{ value: 'uncategorized', label: s.common.uncategorized },
		...data.categories.map((c) => ({
			value: c.id,
			label: `${c.name}${c.archived ? ` (${s.common.archived})` : ''}`
		}))
	]);

	let filterPayeeOptions = $derived<ComboboxOption[]>(
		data.payees.map((p) => ({
			value: p.id,
			label: `${p.name}${p.archived ? ` (${s.common.archived})` : ''}`
		}))
	);

	async function loadMore(): Promise<void> {
		if (!currentNextCursor || loadingMore) return;
		loadingMore = true;
		formError = null;
		try {
			const pairs: [string, string][] = [
				['limit', '50'],
				['cursor', currentNextCursor]
			];
			if (data.filters.accountId) pairs.push(['accountId', data.filters.accountId]);
			if (data.filters.categoryId) pairs.push(['categoryId', data.filters.categoryId]);
			if (data.filters.payeeId) pairs.push(['payeeId', data.filters.payeeId]);
			if (data.filters.direction) pairs.push(['direction', data.filters.direction]);
			if (data.filters.dateFrom) pairs.push(['dateFrom', data.filters.dateFrom]);
			if (data.filters.dateTo) pairs.push(['dateTo', data.filters.dateTo]);
			if (data.filters.q) pairs.push(['q', data.filters.q]);
			if (data.filters.untagged) {
				pairs.push(['untagged', 'true']);
			} else {
				for (const tid of data.filters.tagIds) pairs.push(['tagId', tid]);
				if (data.filters.tagIds.length > 0 && data.filters.tagMode === 'all') {
					pairs.push(['tagMode', 'all']);
				}
			}
			const qs = pairs
				.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
				.join('&');
			const res = await apiRequest<TransactionsResponse>(`/api/transactions?${qs}`);
			loadedMoreTransactions = [...loadedMoreTransactions, ...res.transactions];
			currentNextCursor = res.nextCursor;
			currentHasMore = res.hasMore;
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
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
		formError = null;
		try {
			await apiRequest(`/api/transactions/${txn.id}/cleared`, {
				method: 'PATCH',
				body: { cleared: next }
			});
			await invalidateAll();
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		}
	}

	async function handleDelete(txn: TransactionView): Promise<void> {
		const isTransfer = txn.kind === 'transfer' && txn.transferId;
		const prompt = isTransfer
			? 'Delete this transfer? Both linked sides will be removed.'
			: `Delete this ${txn.payeeName ?? 'transaction'} (${formatSignedCny(txn.amount)})?`;
		if (!confirm(prompt)) return;

		formError = null;
		savedNotice = null;
		const baseUrl = isTransfer ? `/api/transfers/${txn.transferId}` : `/api/transactions/${txn.id}`;
		try {
			await apiRequest(baseUrl, { method: 'DELETE' });
			bulkSelectedIds = bulkSelectedIds.filter((id) => id !== txn.id);
			if (inlineEditTxnId === txn.id) inlineEditTxnId = null;
			savedNotice = s.register.deletedNotice;
			await invalidateAll();
		} catch (err) {
			if (err instanceof ApiClientError && err.code === 'RECONCILED_CONFIRMATION_REQUIRED') {
				if (confirm(err.message)) {
					try {
						await apiRequest(`${baseUrl}?confirmReconciled=true`, { method: 'DELETE' });
						bulkSelectedIds = bulkSelectedIds.filter((id) => id !== txn.id);
						if (inlineEditTxnId === txn.id) inlineEditTxnId = null;
						savedNotice = s.register.deletedNotice;
						await invalidateAll();
					} catch (retryErr) {
						formError =
							retryErr instanceof ApiClientError ? retryErr.message : s.common.genericError;
					}
				}
			} else {
				formError = err instanceof ApiClientError ? err.message : s.common.genericError;
			}
		}
	}

	function toggleExpanded(id: string): void {
		expandedTxnIds = expandedTxnIds.includes(id)
			? expandedTxnIds.filter((item) => item !== id)
			: [...expandedTxnIds, id];
	}

	function toggleBulkSelect(id: string): void {
		bulkSelectedIds = bulkSelectedIds.includes(id)
			? bulkSelectedIds.filter((item) => item !== id)
			: [...bulkSelectedIds, id];
	}

	async function applyBulkTags(): Promise<void> {
		if (!bulkTagId || bulkSelectedIds.length === 0 || bulkBusy) return;
		bulkBusy = true;
		formError = null;
		try {
			await apiRequest('/api/tags/bulk', {
				method: 'POST',
				body: {
					transactionIds: bulkSelectedIds,
					addTagIds: bulkAction === 'add' ? [bulkTagId] : [],
					removeTagIds: bulkAction === 'remove' ? [bulkTagId] : []
				}
			});
			bulkSelectedIds = [];
			await invalidateAll();
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			bulkBusy = false;
		}
	}

	function toggleFilterTag(id: string): void {
		fUntagged = false;
		fTagIds = fTagIds.includes(id) ? fTagIds.filter((x) => x !== id) : [...fTagIds, id];
	}

	function applyFilters(event: SubmitEvent): void {
		event.preventDefault();
		const pairs: [string, string][] = [];
		if (fAccountId) pairs.push(['accountId', fAccountId]);
		if (fCategoryId) pairs.push(['categoryId', fCategoryId]);
		if (fPayeeId) pairs.push(['payeeId', fPayeeId]);
		if (fDirection) pairs.push(['direction', fDirection]);
		if (fDateFrom) pairs.push(['dateFrom', fDateFrom]);
		if (fDateTo) pairs.push(['dateTo', fDateTo]);
		if (fQuery.trim()) pairs.push(['q', fQuery.trim()]);
		if (fUntagged) {
			pairs.push(['untagged', 'true']);
		} else {
			for (const tid of fTagIds) pairs.push(['tagId', tid]);
			if (fTagIds.length > 0 && fTagMode === 'all') pairs.push(['tagMode', 'all']);
		}
		const qs = pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
		const target = qs ? `${resolve('/')}?${qs}` : resolve('/');
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		void goto(target);
	}

	function uniqueTags(txn: TransactionView) {
		const list: { id: string; name: string }[] = [];
		for (const line of txn.lines) {
			for (const tag of line.tags) {
				if (!list.some((existing) => existing.id === tag.id)) {
					list.push({ id: tag.id, name: tag.name });
				}
			}
		}
		return list;
	}
</script>

<div class="page-header">
	<h1>{s.register.title}</h1>
	{#if activeAccounts.length > 0}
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
		</div>
	{/if}
</div>

{#if activeAccounts.length === 0}
	<section class="card">
		<p class="muted">{s.register.noAccountsPrompt}</p>
		<div class="actions">
			<a class="btn btn-primary" href={resolve('/accounts')}>{s.register.goToAccounts}</a>
		</div>
	</section>
{/if}

{#if formError}
	<div class="alert alert-error" role="alert">{formError}</div>
{/if}
{#if savedNotice}
	<div class="alert alert-success" role="status">{savedNotice}</div>
{/if}

<!-- Collapsible Filters -->
{#if isFiltersOpen}
	<section class="card" aria-labelledby="filters-heading">
		<h2 id="filters-heading">{s.register.filtersHeading}</h2>
		<form onsubmit={applyFilters}>
			<div class="form-grid">
				<div class="field">
					<label for="f-account">{s.common.account}</label>
					<Combobox
						id="f-account"
						options={allAccountFilterOptions}
						value={fAccountId}
						emptyLabel={s.common.allAccounts}
						noMatchesLabel={s.register.comboboxNoMatches}
						clearable={true}
						onSelect={(opt) => {
							fAccountId = opt?.value ?? '';
						}}
					/>
				</div>

				<div class="field">
					<label for="f-category">{s.common.category}</label>
					<Combobox
						id="f-category"
						options={filterCategoryOptions}
						value={fCategoryId}
						emptyLabel={s.common.allCategories}
						noMatchesLabel={s.register.comboboxNoMatches}
						clearable={true}
						onSelect={(opt) => {
							fCategoryId = opt?.value ?? '';
						}}
					/>
				</div>

				<div class="field">
					<label for="f-payee">{s.common.payee}</label>
					<Combobox
						id="f-payee"
						options={filterPayeeOptions}
						value={fPayeeId}
						emptyLabel={s.common.allPayees}
						noMatchesLabel={s.register.comboboxNoMatches}
						clearable={true}
						onSelect={(opt) => {
							fPayeeId = opt?.value ?? '';
						}}
					/>
				</div>

				<div class="field">
					<label for="f-direction">{s.common.direction}</label>
					<select id="f-direction" bind:value={fDirection}>
						<option value="">{s.common.allDirections}</option>
						<option value="out">{s.common.moneyOut}</option>
						<option value="in">{s.common.moneyIn}</option>
					</select>
				</div>

				<div class="field">
					<label for="f-from">{s.common.fromDate}</label>
					<input id="f-from" type="date" bind:value={fDateFrom} />
				</div>

				<div class="field">
					<label for="f-to">{s.common.toDate}</label>
					<input id="f-to" type="date" bind:value={fDateTo} />
				</div>

				<div class="field">
					<label for="f-query">{s.common.search}</label>
					<input
						id="f-query"
						type="text"
						placeholder={s.common.searchPlaceholder}
						bind:value={fQuery}
					/>
				</div>
			</div>

			{#if data.allTags.length > 0}
				<div class="field" style="margin-top: 0.75rem;">
					<span class="field-label">{s.common.tags}</span>
					<div class="tag-row">
						{#each data.allTags as tag (tag.id)}
							{@const on = !fUntagged && fTagIds.includes(tag.id)}
							<button
								type="button"
								class={`tag-pill ${on ? 'tag-pill-selected' : 'tag-pill-muted'}`}
								onclick={() => toggleFilterTag(tag.id)}
							>
								{tag.name}
							</button>
						{/each}
					</div>
					<div class="tag-row" style="margin-top: 0.4rem;">
						<label
							style="display: inline-flex; gap: 0.35rem; align-items: center; font-weight: 500;"
						>
							<input
								type="radio"
								name="fTagMode"
								value="any"
								disabled={fUntagged}
								bind:group={fTagMode}
							/>
							<span>{s.register.tagModeAny}</span>
						</label>
						<label
							style="display: inline-flex; gap: 0.35rem; align-items: center; font-weight: 500;"
						>
							<input
								type="radio"
								name="fTagMode"
								value="all"
								disabled={fUntagged}
								bind:group={fTagMode}
							/>
							<span>{s.register.tagModeAll}</span>
						</label>
						<label
							style="display: inline-flex; gap: 0.35rem; align-items: center; font-weight: 500;"
						>
							<input
								type="checkbox"
								checked={fUntagged}
								onchange={(e) => {
									fUntagged = (e.currentTarget as HTMLInputElement).checked;
									if (fUntagged) fTagIds = [];
								}}
							/>
							<span>{s.register.untaggedOnly}</span>
						</label>
					</div>
				</div>
			{/if}

			<div class="actions">
				<button type="submit" class="btn btn-primary btn-sm">{s.common.apply}</button>
				{#if hasActiveFilters}
					<a class="btn btn-sm" href={resolve('/')}>{s.common.reset}</a>
				{/if}
			</div>
		</form>
	</section>
{/if}

<section class="card" aria-labelledby="activity-summary-heading">
	<h2 id="activity-summary-heading">{s.register.activityHeading}</h2>
	<div class="summary-grid">
		<div class="stat">
			<div class="stat-label">{s.common.moneyOut}</div>
			<div class="stat-value num">{formatCny(data.summary.moneyOut)}</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.moneyIn}</div>
			<div class="stat-value num">{formatCny(data.summary.moneyIn)}</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.signedNet}</div>
			<div
				class={`stat-value num ${data.summary.net > 0 ? 'positive' : data.summary.net < 0 ? 'negative' : ''}`}
			>
				{formatSignedCny(data.summary.net)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{s.common.lines} / {s.common.transactions}</div>
			<div class="stat-value num">{data.summary.count} / {data.summary.transactionCount}</div>
		</div>
	</div>
	<p class="muted" style="margin: 0.65rem 0 0;">{s.register.activityExclusionNote}</p>
</section>

<section class="card" aria-labelledby="register-list-heading">
	<div class="page-header" style="margin-bottom: 0.75rem;">
		<h2 id="register-list-heading" style="margin: 0;">{s.common.transactions}</h2>
		{#if bulkSelectedIds.length > 0 && data.tags.length > 0}
			<div class="tag-row">
				<span class="badge">{s.register.bulkSelected(bulkSelectedIds.length)}</span>
				<select aria-label="Bulk tag action" bind:value={bulkAction} style="width: auto;">
					<option value="add">{s.register.bulkAddTag}</option>
					<option value="remove">{s.register.bulkRemoveTag}</option>
				</select>
				<select aria-label="Bulk tag" bind:value={bulkTagId} style="width: auto;">
					<option value="">{s.common.selectTagPlaceholder}</option>
					{#each data.tags as t (t.id)}
						<option value={t.id}>{t.name}</option>
					{/each}
				</select>
				<button
					type="button"
					class="btn btn-primary btn-sm"
					disabled={bulkBusy || !bulkTagId}
					onclick={applyBulkTags}
				>
					{s.register.bulkApply}
				</button>
			</div>
		{/if}
	</div>

	{#if !isAddingNew && displayedTransactions.length === 0 && data.upcomingSchedules.length === 0}
		<p class="muted">{s.register.empty}</p>
	{:else}
		{#if data.upcomingSchedules.length > 0}
			<p class="muted" style="margin: 0 0 0.6rem;">
				{s.schedules.upcomingRegisterNote}
				<a href={resolve('/schedules')}>{s.nav.schedules}</a>
			</p>
		{/if}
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
						<th style="width: 1%; white-space: nowrap;"
							><span class="muted">{s.register.selectCol}</span></th
						>
						<th style="width: 1%; white-space: nowrap;" title={s.register.clearedColTitle}
							><span class="muted">{s.register.clearedCol}</span></th
						>
						<th class="col-date">{s.common.date}</th>
						<th class="col-account">{s.common.account}</th>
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
							<td colspan="9">
								<TransactionInlineCreator
									accounts={data.accounts}
									categories={data.categories}
									payees={data.payees}
									tags={data.tags}
									allTags={data.allTags}
									locale={data.locale}
									defaultAccountId={data.filters.accountId || ''}
									onSaved={async (msg, keepOpen) => {
										savedNotice = msg;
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

					{#each data.upcomingSchedules as occ (`up-${occ.scheduleId}-${occ.occurrenceIndex}`)}
						<tr class="scheduled-row">
							<td></td>
							<td><span class="badge">⏱</span></td>
							<td class="num col-date">{formatDisplayDate(occ.effectiveDate)}</td>
							<td class="col-account">
								{occ.scheduleKind === 'transfer'
									? `${occ.accountName} → ${occ.toAccountName}`
									: occ.accountName}
							</td>
							<td class="col-payee">
								{occ.payeeName ?? s.transactionKinds[occ.scheduleKind]}
								<span class="badge">{s.schedules.scheduledBadge}</span>
							</td>
							<td class="col-category">{occ.lines[0]?.categoryName ?? s.common.none}</td>
							<td></td>
							<td class="num col-amount">
								{occ.scheduleKind === 'transfer'
									? formatCny(occ.amount)
									: formatSignedCny(occ.amount)}
							</td>
							<td class="col-actions">
								<a class="btn btn-sm" href={resolve('/schedules')}>{s.nav.schedules}</a>
							</td>
						</tr>
					{/each}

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
								{#if txn.kind === 'ordinary' || txn.kind === 'transfer'}
									<input
										type="checkbox"
										aria-label={`Select ${txn.payeeName ?? txn.kind}`}
										checked={bulkSelectedIds.includes(txn.id)}
										onchange={() => toggleBulkSelect(txn.id)}
									/>
								{/if}
							</td>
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
									{#if isMultiLine}
										<button
											type="button"
											class="badge"
											style="border: none; cursor: pointer;"
											onclick={() => toggleExpanded(txn.id)}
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
									<span class="muted">{s.common.multiple}</span>
								{:else}
									{txn.lines[0]?.categoryName ?? s.common.none}
								{/if}
							</td>
							<td>
								<div class="tag-row">
									{#each tags as tag (tag.id)}
										<a class="tag-pill" href={resolve('/tags/[id]', { id: tag.id })}>{tag.name}</a>
									{/each}
								</div>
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
												if (inlineEditTxnId) isAddingNew = false;
											}}
										>
											{inlineEditTxnId === txn.id ? s.common.cancel : s.common.edit}
										</button>
										<button type="button" class="btn btn-sm" onclick={() => handleDelete(txn)}>
											{s.common.delete}
										</button>
									</div>
								{/if}
							</td>
						</tr>

						{#if inlineEditTxnId === txn.id}
							<tr class="inline-edit-row">
								<td colspan="9">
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
											savedNotice = msg;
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
									<td></td>
									<td></td>
									<td class="muted">{line.memo ?? `Line ${line.position + 1}`}</td>
									<td>{line.categoryName ?? s.common.uncategorized}</td>
									<td>
										<div class="tag-row">
											{#each line.tags as tag (tag.id)}
												<a class="tag-pill" href={resolve('/tags/[id]', { id: tag.id })}>
													{tag.name}
												</a>
											{/each}
										</div>
									</td>
									<td
										class={`num ${line.amount > 0 ? 'positive' : line.amount < 0 ? 'negative' : ''}`}
									>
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
			<div class="actions">
				<button type="button" class="btn btn-sm" disabled={loadingMore} onclick={loadMore}>
					{loadingMore
						? s.common.loading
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
	onEdit={(t) => {
		isAddingNew = false;
		inlineEditTxnId = t.id;
	}}
	onToggleCleared={(t) => toggleCleared(t)}
	onDelete={(t) => handleDelete(t)}
	onClose={() => {
		ctxMenu = null;
	}}
/>
