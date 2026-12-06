<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { fenToDecimalString, formatCny, formatSignedCny, parseFenInput } from '$lib/format';
	import { en } from '$lib/strings/en';
	import type {
		ClearedState,
		MoneyDirection,
		TransactionsResponse,
		TransactionView,
		TransferView
	} from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let activeAccounts = $derived(data.accounts.filter((a) => !a.archived));
	let cashAccounts = $derived(activeAccounts.filter((a) => a.class === 'cash'));
	let creditAccounts = $derived(activeAccounts.filter((a) => a.class === 'credit'));
	let activeCategories = $derived(data.categories.filter((c) => !c.archived));
	let activePayees = $derived(data.payees.filter((p) => !p.archived));

	// Entry form mode
	let entryMode = $state<'transaction' | 'transfer'>('transaction');
	let editingTxnId = $state<string | null>(null);
	let editingTransferId = $state<string | null>(null);
	let editingVersion = $state<number>(1);
	let idempotencyKey = $state<string>(crypto.randomUUID());

	// Transaction fields
	let accountId = $state('');
	let date = $state('');
	let direction = $state<MoneyDirection>('out');
	let amount = $state('');
	let payee = $state('');
	let notes = $state('');
	let categoryId = $state('');
	let userPickedCategory = $state(false);
	let selectedTagIds = $state<string[]>([]);
	let pendingNewTags = $state<string[]>([]);
	let tagDraft = $state('');

	// Split lines state
	interface SplitLineDraft {
		key: string;
		direction: MoneyDirection;
		amount: string;
		categoryId: string;
		memo: string;
		tagIds: string[];
		newTagNames: string[];
		tagDraft: string;
	}
	let isSplit = $state(false);
	let splitLines = $state<SplitLineDraft[]>([]);

	// Transfer fields
	let fromAccountId = $state('');
	let toAccountId = $state('');

	// Form status
	let saving = $state(false);
	let formError = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});
	let savedNotice = $state<string | null>(null);

	// Register UI state: pagination, expanded splits + bulk selection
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

	// Filter form local state (initialized from URL-backed data.filters)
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

	$effect(() => {
		if (!date && data.today) date = data.today;
		if (!accountId && activeAccounts.length > 0) accountId = activeAccounts[0].id;
		if (!fromAccountId && activeAccounts.length > 0) fromAccountId = activeAccounts[0].id;
		if (!toAccountId && activeAccounts.length > 1) toAccountId = activeAccounts[1].id;
	});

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

	function normalizeLocal(input: string): string {
		return input.trim().normalize('NFC').toLowerCase();
	}

	let matchingExistingTag = $derived.by(() => {
		const norm = normalizeLocal(tagDraft);
		if (!norm) return null;
		return data.tags.find((t) => normalizeLocal(t.name) === norm) ?? null;
	});

	// Live remaining unassigned amount for split editor (SPL-02)
	let splitRemainingFen = $derived.by(() => {
		if (!isSplit) return 0;
		const totalRaw = parseFenInput(amount);
		if (totalRaw === null || totalRaw <= 0) return null;
		const signedTotal = direction === 'out' ? -totalRaw : totalRaw;
		let sum = 0;
		for (const line of splitLines) {
			const val = parseFenInput(line.amount);
			if (val === null || val <= 0) continue;
			sum += line.direction === 'out' ? -val : val;
		}
		return signedTotal - sum;
	});

	function handlePayeeInput(): void {
		// PAY-03: Prefill last-used category on single-line entries without overwriting chosen category.
		if (isSplit || userPickedCategory) return;
		const norm = normalizeLocal(payee);
		if (!norm) return;
		const matched = activePayees.find((p) => normalizeLocal(p.name) === norm);
		if (matched?.lastCategoryId) {
			const stillActive = activeCategories.some((c) => c.id === matched.lastCategoryId);
			if (stillActive) categoryId = matched.lastCategoryId;
		}
	}

	function toggleSplitMode(): void {
		if (!isSplit) {
			isSplit = true;
			splitLines = [
				{
					key: crypto.randomUUID(),
					direction,
					amount: amount || '',
					categoryId,
					memo: '',
					tagIds: [...selectedTagIds],
					newTagNames: [...pendingNewTags],
					tagDraft: ''
				},
				{
					key: crypto.randomUUID(),
					direction,
					amount: '',
					categoryId: '',
					memo: '',
					tagIds: [],
					newTagNames: [],
					tagDraft: ''
				}
			];
		} else {
			isSplit = false;
			if (splitLines.length > 0) {
				categoryId = splitLines[0].categoryId;
				selectedTagIds = [...splitLines[0].tagIds];
				pendingNewTags = [...splitLines[0].newTagNames];
			}
			splitLines = [];
		}
	}

	function addSplitLine(): void {
		splitLines = [
			...splitLines,
			{
				key: crypto.randomUUID(),
				direction,
				amount: '',
				categoryId: '',
				memo: '',
				tagIds: [],
				newTagNames: [],
				tagDraft: ''
			}
		];
	}

	function removeSplitLine(key: string): void {
		if (splitLines.length <= 2) return;
		splitLines = splitLines.filter((l) => l.key !== key);
	}

	function toggleSplitLineTag(lineKey: string, tagId: string): void {
		splitLines = splitLines.map((l) => {
			if (l.key !== lineKey) return l;
			const exists = l.tagIds.includes(tagId);
			return {
				...l,
				tagIds: exists ? l.tagIds.filter((id) => id !== tagId) : [...l.tagIds, tagId]
			};
		});
	}

	function addSplitLineDraftTag(lineKey: string): void {
		splitLines = splitLines.map((l) => {
			if (l.key !== lineKey) return l;
			const trimmed = l.tagDraft.trim();
			if (!trimmed) return l;
			const norm = normalizeLocal(trimmed);
			const existing = data.tags.find((t) => normalizeLocal(t.name) === norm);
			if (existing) {
				return {
					...l,
					tagIds: l.tagIds.includes(existing.id) ? l.tagIds : [...l.tagIds, existing.id],
					tagDraft: ''
				};
			}
			const alreadyNew = l.newTagNames.some((n) => normalizeLocal(n) === norm);
			return {
				...l,
				newTagNames: alreadyNew ? l.newTagNames : [...l.newTagNames, trimmed],
				tagDraft: ''
			};
		});
	}

	function removeSplitLineNewTag(lineKey: string, name: string): void {
		splitLines = splitLines.map((l) =>
			l.key === lineKey ? { ...l, newTagNames: l.newTagNames.filter((n) => n !== name) } : l
		);
	}

	function toggleExistingTag(id: string): void {
		if (selectedTagIds.includes(id)) {
			selectedTagIds = selectedTagIds.filter((item) => item !== id);
		} else {
			selectedTagIds = [...selectedTagIds, id];
		}
	}

	function addTagFromDraft(): void {
		const trimmed = tagDraft.trim();
		if (!trimmed) return;
		const existing = matchingExistingTag;
		if (existing) {
			if (!selectedTagIds.includes(existing.id)) {
				selectedTagIds = [...selectedTagIds, existing.id];
			}
		} else {
			const norm = normalizeLocal(trimmed);
			if (!pendingNewTags.some((name) => normalizeLocal(name) === norm)) {
				pendingNewTags = [...pendingNewTags, trimmed];
			}
		}
		tagDraft = '';
	}

	function removePendingTag(name: string): void {
		pendingNewTags = pendingNewTags.filter((item) => item !== name);
	}

	function handleTagKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter') {
			event.preventDefault();
			addTagFromDraft();
		}
	}

	function resetForm(): void {
		editingTxnId = null;
		editingTransferId = null;
		editingVersion = 1;
		idempotencyKey = crypto.randomUUID();
		amount = '';
		payee = '';
		notes = '';
		categoryId = '';
		userPickedCategory = false;
		selectedTagIds = [];
		pendingNewTags = [];
		tagDraft = '';
		isSplit = false;
		splitLines = [];
		formError = null;
		fieldErrors = {};
	}

	function startEditTransaction(txn: TransactionView): void {
		entryMode = 'transaction';
		editingTxnId = txn.id;
		editingTransferId = null;
		editingVersion = txn.version;
		accountId = txn.accountId;
		date = txn.date;
		direction = txn.amount < 0 ? 'out' : 'in';
		amount = fenToDecimalString(Math.abs(txn.amount));
		payee = txn.payeeName ?? '';
		notes = txn.notes ?? '';
		formError = null;
		fieldErrors = {};
		savedNotice = null;

		if (txn.lines.length > 1) {
			isSplit = true;
			splitLines = txn.lines.map((l) => ({
				key: l.id,
				direction: l.amount < 0 ? 'out' : 'in',
				amount: fenToDecimalString(Math.abs(l.amount)),
				categoryId: l.categoryId ?? '',
				memo: l.memo ?? '',
				tagIds: l.tags.map((t) => t.id),
				newTagNames: [],
				tagDraft: ''
			}));
			categoryId = '';
			selectedTagIds = [];
			pendingNewTags = [];
		} else {
			isSplit = false;
			splitLines = [];
			const line = txn.lines[0];
			categoryId = line?.categoryId ?? '';
			userPickedCategory = Boolean(categoryId);
			selectedTagIds = line ? line.tags.map((t) => t.id) : [];
			pendingNewTags = [];
		}
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}

	async function startEditTransfer(transferId: string): Promise<void> {
		formError = null;
		savedNotice = null;
		try {
			const { transfer } = await apiRequest<{ transfer: TransferView }>(
				`/api/transfers/${transferId}`
			);
			entryMode = 'transfer';
			editingTransferId = transfer.transferId;
			editingTxnId = null;
			editingVersion = transfer.version;
			fromAccountId = transfer.fromAccountId;
			toAccountId = transfer.toAccountId;
			date = transfer.date;
			amount = fenToDecimalString(transfer.amount);
			notes = transfer.notes ?? '';
			selectedTagIds = transfer.tags.map((t) => t.id);
			pendingNewTags = [];
			tagDraft = '';
			window.scrollTo({ top: 0, behavior: 'smooth' });
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : en.common.genericError;
		}
	}

	async function handleSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (saving) return;

		if (tagDraft.trim()) addTagFromDraft();

		saving = true;
		formError = null;
		fieldErrors = {};
		savedNotice = null;

		try {
			if (entryMode === 'transfer') {
				const payload = {
					fromAccountId,
					toAccountId,
					date,
					amount,
					notes,
					tagIds: selectedTagIds,
					newTagNames: pendingNewTags
				};
				if (editingTransferId) {
					await apiRequest(`/api/transfers/${editingTransferId}`, {
						method: 'PATCH',
						headers: { 'If-Version': String(editingVersion) },
						body: payload
					});
					resetForm();
					savedNotice = en.register.updatedNotice;
				} else {
					await apiRequest('/api/transfers', {
						method: 'POST',
						headers: { 'Idempotency-Key': idempotencyKey },
						body: payload
					});
					resetForm();
					savedNotice = en.register.transferSavedNotice;
				}
			} else {
				const payload = isSplit
					? {
							accountId,
							date,
							direction,
							amount,
							payee,
							notes,
							lines: splitLines.map((l) => ({
								direction: l.direction,
								amount: l.amount,
								categoryId: l.categoryId || null,
								memo: l.memo || null,
								tagIds: l.tagIds,
								newTagNames: l.newTagNames
							}))
						}
					: {
							accountId,
							date,
							direction,
							amount,
							payee,
							notes,
							categoryId: categoryId || null,
							tagIds: selectedTagIds,
							newTagNames: pendingNewTags
						};

				if (editingTxnId) {
					await apiRequest(`/api/transactions/${editingTxnId}`, {
						method: 'PATCH',
						headers: { 'If-Version': String(editingVersion) },
						body: payload
					});
					resetForm();
					savedNotice = en.register.updatedNotice;
				} else {
					await apiRequest('/api/transactions', {
						method: 'POST',
						headers: { 'Idempotency-Key': idempotencyKey },
						body: payload
					});
					resetForm();
					savedNotice = en.register.savedNotice;
				}
			}

			await invalidateAll();
		} catch (err) {
			if (err instanceof ApiClientError && err.code === 'RECONCILED_CONFIRMATION_REQUIRED') {
				if (confirm(err.message)) {
					try {
						if (entryMode === 'transfer' && editingTransferId) {
							await apiRequest(`/api/transfers/${editingTransferId}`, {
								method: 'PATCH',
								headers: { 'If-Version': String(editingVersion) },
								body: {
									fromAccountId,
									toAccountId,
									date,
									amount,
									notes,
									tagIds: selectedTagIds,
									newTagNames: pendingNewTags,
									confirmReconciled: true
								}
							});
						} else if (editingTxnId) {
							const retryPayload = isSplit
								? {
										accountId,
										date,
										direction,
										amount,
										payee,
										notes,
										lines: splitLines.map((l) => ({
											direction: l.direction,
											amount: l.amount,
											categoryId: l.categoryId || null,
											memo: l.memo || null,
											tagIds: l.tagIds,
											newTagNames: l.newTagNames
										})),
										confirmReconciled: true
									}
								: {
										accountId,
										date,
										direction,
										amount,
										payee,
										notes,
										categoryId: categoryId || null,
										tagIds: selectedTagIds,
										newTagNames: pendingNewTags,
										confirmReconciled: true
									};
							await apiRequest(`/api/transactions/${editingTxnId}`, {
								method: 'PATCH',
								headers: { 'If-Version': String(editingVersion) },
								body: retryPayload
							});
						}
						resetForm();
						savedNotice = en.register.updatedNotice;
						await invalidateAll();
					} catch (retryErr) {
						formError =
							retryErr instanceof ApiClientError ? retryErr.message : en.common.genericError;
					}
				}
			} else if (err instanceof ApiClientError) {
				formError = err.message;
				fieldErrors = err.fieldErrors;
			} else {
				formError = en.common.genericError;
			}
		} finally {
			saving = false;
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
			formError = err instanceof ApiClientError ? err.message : en.common.genericError;
		}
	}

	async function loadMore(): Promise<void> {
		if (!currentNextCursor || loadingMore) return;
		loadingMore = true;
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
		} finally {
			loadingMore = false;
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
			savedNotice = en.register.deletedNotice;
			await invalidateAll();
		} catch (err) {
			if (err instanceof ApiClientError && err.code === 'RECONCILED_CONFIRMATION_REQUIRED') {
				if (confirm(err.message)) {
					try {
						await apiRequest(`${baseUrl}?confirmReconciled=true`, { method: 'DELETE' });
						bulkSelectedIds = bulkSelectedIds.filter((id) => id !== txn.id);
						savedNotice = en.register.deletedNotice;
						await invalidateAll();
					} catch (retryErr) {
						formError =
							retryErr instanceof ApiClientError ? retryErr.message : en.common.genericError;
					}
				}
			} else {
				formError = err instanceof ApiClientError ? err.message : en.common.genericError;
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
			formError = err instanceof ApiClientError ? err.message : en.common.genericError;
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

	let hasActiveFilters = $derived(
		Boolean(
			data.filters.accountId ||
			data.filters.categoryId ||
			data.filters.payeeId ||
			data.filters.direction ||
			data.filters.dateFrom ||
			data.filters.dateTo ||
			data.filters.q ||
			data.filters.untagged ||
			data.filters.tagIds.length > 0
		)
	);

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
	<h1>{en.register.title}</h1>
</div>

<section class="card" aria-labelledby="new-entry-heading">
	<div class="page-header" style="margin-bottom: 0.75rem;">
		<h2 id="new-entry-heading" style="margin: 0;">
			{#if editingTxnId}
				{en.register.editEntryTitle}
			{:else if editingTransferId}
				{en.register.editTransferTitle}
			{:else if entryMode === 'transfer'}
				{en.register.newTransferTitle}
			{:else}
				{en.register.newEntryTitle}
			{/if}
		</h2>

		{#if !editingTxnId && !editingTransferId && activeAccounts.length > 0}
			<div class="segmented" style="width: 240px;" role="radiogroup" aria-label="Entry type">
				<label>
					<input type="radio" name="entryMode" value="transaction" bind:group={entryMode} />
					<span>{en.register.modeTransaction}</span>
				</label>
				<label>
					<input type="radio" name="entryMode" value="transfer" bind:group={entryMode} />
					<span>{en.register.modeTransfer}</span>
				</label>
			</div>
		{/if}
	</div>

	{#if activeAccounts.length === 0}
		<p class="muted">{en.register.noAccountsPrompt}</p>
		<div class="actions">
			<a class="btn btn-primary" href={resolve('/accounts')}>{en.register.goToAccounts}</a>
		</div>
	{:else if entryMode === 'transfer' && activeAccounts.length < 2}
		<p class="muted">{en.register.needTwoAccountsPrompt}</p>
	{:else}
		{#if formError}
			<div class="alert alert-error" role="alert">{formError}</div>
		{/if}
		{#if savedNotice}
			<div class="alert alert-success" role="status">{savedNotice}</div>
		{/if}

		<form onsubmit={handleSubmit} novalidate>
			{#if entryMode === 'transfer'}
				<div class="form-grid">
					<div class="field">
						<label for="trf-from">{en.register.fromAccount}</label>
						<select
							id="trf-from"
							bind:value={fromAccountId}
							aria-invalid={fieldErrors.fromAccountId ? 'true' : undefined}
						>
							{#each activeAccounts as acc (acc.id)}
								<option value={acc.id}>{acc.name}</option>
							{/each}
						</select>
						{#if fieldErrors.fromAccountId}
							<p class="field-error">{fieldErrors.fromAccountId}</p>
						{/if}
					</div>

					<div class="field">
						<label for="trf-to">{en.register.toAccount}</label>
						<select
							id="trf-to"
							bind:value={toAccountId}
							aria-invalid={fieldErrors.toAccountId ? 'true' : undefined}
						>
							{#each activeAccounts as acc (acc.id)}
								<option value={acc.id}>{acc.name}</option>
							{/each}
						</select>
						{#if fieldErrors.toAccountId}
							<p class="field-error">{fieldErrors.toAccountId}</p>
						{/if}
					</div>

					<div class="field">
						<label for="trf-date">{en.common.date}</label>
						<input
							id="trf-date"
							type="date"
							bind:value={date}
							aria-invalid={fieldErrors.date ? 'true' : undefined}
						/>
						{#if fieldErrors.date}
							<p class="field-error">{fieldErrors.date}</p>
						{/if}
					</div>

					<div class="field">
						<label for="trf-amount">{en.common.amount}</label>
						<input
							id="trf-amount"
							type="text"
							inputmode="decimal"
							placeholder={en.register.amountPlaceholder}
							bind:value={amount}
							aria-invalid={fieldErrors.amount ? 'true' : undefined}
						/>
						{#if fieldErrors.amount}
							<p class="field-error">{fieldErrors.amount}</p>
						{/if}
					</div>

					<div class="field field-full">
						<label for="trf-notes">{en.common.notes}</label>
						<input id="trf-notes" type="text" bind:value={notes} />
					</div>
				</div>
			{:else}
				<div class="form-grid">
					<div class="field">
						<label for="txn-account">{en.common.account}</label>
						<select
							id="txn-account"
							bind:value={accountId}
							aria-invalid={fieldErrors.accountId ? 'true' : undefined}
						>
							{#if cashAccounts.length > 0}
								<optgroup label={en.accountClasses.cash}>
									{#each cashAccounts as acc (acc.id)}
										<option value={acc.id}>{acc.name}</option>
									{/each}
								</optgroup>
							{/if}
							{#if creditAccounts.length > 0}
								<optgroup label={en.accountClasses.credit}>
									{#each creditAccounts as acc (acc.id)}
										<option value={acc.id}>{acc.name}</option>
									{/each}
								</optgroup>
							{/if}
						</select>
						{#if fieldErrors.accountId}
							<p class="field-error">{fieldErrors.accountId}</p>
						{/if}
					</div>

					<div class="field">
						<label for="txn-date">{en.common.date}</label>
						<input
							id="txn-date"
							type="date"
							bind:value={date}
							aria-invalid={fieldErrors.date ? 'true' : undefined}
						/>
						{#if fieldErrors.date}
							<p class="field-error">{fieldErrors.date}</p>
						{/if}
					</div>

					<div class="field">
						<span class="field-label" id="direction-label">{en.common.direction}</span>
						<div class="segmented" role="radiogroup" aria-labelledby="direction-label">
							<label>
								<input type="radio" name="direction" value="out" bind:group={direction} />
								<span>{en.common.moneyOut}</span>
							</label>
							<label>
								<input type="radio" name="direction" value="in" bind:group={direction} />
								<span>{en.common.moneyIn}</span>
							</label>
						</div>
					</div>

					<div class="field">
						<label for="txn-amount">{en.common.amount}</label>
						<input
							id="txn-amount"
							type="text"
							inputmode="decimal"
							placeholder={en.register.amountPlaceholder}
							bind:value={amount}
							aria-invalid={fieldErrors.amount ? 'true' : undefined}
						/>
						{#if fieldErrors.amount}
							<p class="field-error">{fieldErrors.amount}</p>
						{/if}
					</div>

					<div class="field">
						<label for="txn-payee">{en.common.payee}</label>
						<input
							id="txn-payee"
							type="text"
							list="payee-suggestions"
							placeholder={en.register.payeePlaceholder}
							bind:value={payee}
							oninput={handlePayeeInput}
							onchange={handlePayeeInput}
							aria-invalid={fieldErrors.payee ? 'true' : undefined}
						/>
						<datalist id="payee-suggestions">
							{#each activePayees as p (p.id)}
								<option value={p.name}></option>
							{/each}
						</datalist>
						{#if fieldErrors.payee}
							<p class="field-error">{fieldErrors.payee}</p>
						{/if}
					</div>

					{#if !isSplit}
						<div class="field">
							<label for="txn-category">{en.common.category}</label>
							<select
								id="txn-category"
								bind:value={categoryId}
								onchange={() => (userPickedCategory = Boolean(categoryId))}
							>
								<option value="">{en.common.uncategorized}</option>
								{#each activeCategories as cat (cat.id)}
									<option value={cat.id}>{cat.name}</option>
								{/each}
							</select>
						</div>
					{/if}

					<div class="field">
						<label for="txn-notes">{en.common.notes}</label>
						<input
							id="txn-notes"
							type="text"
							placeholder={en.register.notesPlaceholder}
							bind:value={notes}
						/>
					</div>
				</div>

				<div style="margin-top: 0.75rem;">
					<button type="button" class="btn btn-sm" onclick={toggleSplitMode}>
						{isSplit ? 'Use single line' : en.register.splitToggle}
					</button>
				</div>
			{/if}

			{#if entryMode === 'transaction' && isSplit}
				<div style="margin-top: 0.85rem; display: flex; flex-direction: column; gap: 0.65rem;">
					<div class="scope-bar">
						<strong>{en.register.remainingUnassigned}:</strong>
						<span class="num">
							{splitRemainingFen === null ? en.common.none : formatSignedCny(splitRemainingFen)}
						</span>
					</div>
					{#if fieldErrors.lines}
						<p class="field-error">{fieldErrors.lines}</p>
					{/if}

					{#each splitLines as line, idx (line.key)}
						<div class="card" style="padding: 0.75rem; background: var(--surface-muted);">
							<div class="form-grid">
								<div class="field">
									<label for={`line-amt-${line.key}`}>Line {idx + 1} {en.common.amount}</label>
									<input
										id={`line-amt-${line.key}`}
										type="text"
										inputmode="decimal"
										placeholder="0.00"
										bind:value={line.amount}
									/>
								</div>
								<div class="field">
									<label for={`line-cat-${line.key}`}>{en.common.category}</label>
									<select id={`line-cat-${line.key}`} bind:value={line.categoryId}>
										<option value="">{en.common.uncategorized}</option>
										{#each activeCategories as cat (cat.id)}
											<option value={cat.id}>{cat.name}</option>
										{/each}
									</select>
								</div>
								<div class="field">
									<label for={`line-memo-${line.key}`}>{en.common.memo}</label>
									<input id={`line-memo-${line.key}`} type="text" bind:value={line.memo} />
								</div>
							</div>

							<div class="field" style="margin-top: 0.5rem;">
								<span class="field-label">Line {idx + 1} {en.common.tags}</span>
								<div class="tag-row">
									{#each data.tags as tag (tag.id)}
										{@const on = line.tagIds.includes(tag.id)}
										<button
											type="button"
											class={`tag-pill ${on ? 'tag-pill-selected' : 'tag-pill-muted'}`}
											onclick={() => toggleSplitLineTag(line.key, tag.id)}
										>
											{tag.name}
										</button>
									{/each}
									{#each line.newTagNames as name (name)}
										<span class="tag-pill tag-pill-selected">
											{name}
											<button
												type="button"
												aria-label={`Remove ${name}`}
												onclick={() => removeSplitLineNewTag(line.key, name)}
											>
												×
											</button>
										</span>
									{/each}
								</div>
								<div class="tag-input-row" style="margin-top: 0.35rem;">
									<input
										type="text"
										aria-label={`Line ${idx + 1} new tag`}
										placeholder="Add tag to this line"
										bind:value={line.tagDraft}
									/>
									<button
										type="button"
										class="btn btn-sm"
										onclick={() => addSplitLineDraftTag(line.key)}
									>
										{en.register.addTagButton}
									</button>
									{#if splitLines.length > 2}
										<button
											type="button"
											class="btn btn-sm"
											onclick={() => removeSplitLine(line.key)}
										>
											{en.register.removeLineButton}
										</button>
									{/if}
								</div>
							</div>
						</div>
					{/each}

					<div>
						<button type="button" class="btn btn-sm" onclick={addSplitLine}>
							{en.register.addLineButton}
						</button>
					</div>
				</div>
			{:else}
				<!-- Single-line or Transfer tags -->
				<div class="field field-full" style="margin-top: 0.85rem;">
					<label for="txn-tag-input">{en.register.tagsLabel}</label>

					{#if selectedTagIds.length > 0 || pendingNewTags.length > 0}
						<div class="tag-row" aria-label="Selected tags">
							{#each selectedTagIds as id (id)}
								{@const tag = data.allTags.find((t) => t.id === id)}
								{#if tag}
									<span class="tag-pill tag-pill-selected">
										{tag.name}
										<button
											type="button"
											aria-label={`Remove ${tag.name}`}
											onclick={() => toggleExistingTag(id)}
										>
											×
										</button>
									</span>
								{/if}
							{/each}
							{#each pendingNewTags as name (name)}
								<span class="tag-pill tag-pill-selected">
									{name}
									<button
										type="button"
										aria-label={`Remove ${name}`}
										onclick={() => removePendingTag(name)}
									>
										×
									</button>
								</span>
							{/each}
						</div>
					{/if}

					<div class="tag-input-row">
						<input
							id="txn-tag-input"
							type="text"
							placeholder={en.register.tagInputPlaceholder}
							bind:value={tagDraft}
							onkeydown={handleTagKeydown}
							aria-invalid={fieldErrors.tags ? 'true' : undefined}
						/>
						<button type="button" class="btn" onclick={addTagFromDraft}>
							{en.register.addTagButton}
						</button>
					</div>

					{#if matchingExistingTag}
						<p class="field-hint">{en.register.selectExistingTagHint(matchingExistingTag.name)}</p>
					{/if}
					{#if fieldErrors.tags}
						<p class="field-error">{fieldErrors.tags}</p>
					{/if}

					{#if data.tags.length > 0}
						<div class="tag-row" aria-label="Existing tags">
							{#each data.tags as tag (tag.id)}
								{@const selected = selectedTagIds.includes(tag.id)}
								<button
									type="button"
									class={`tag-pill ${selected ? 'tag-pill-selected' : 'tag-pill-muted'}`}
									aria-pressed={selected}
									onclick={() => toggleExistingTag(tag.id)}
								>
									{tag.name}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			{/if}

			<div class="actions">
				<button
					type="submit"
					class="btn btn-primary"
					disabled={saving || (isSplit && splitRemainingFen !== 0)}
				>
					{#if saving}
						{en.common.saving}
					{:else if editingTxnId}
						{en.register.updateButton}
					{:else if editingTransferId}
						{en.register.updateTransferButton}
					{:else if entryMode === 'transfer'}
						{en.register.saveTransferButton}
					{:else}
						{en.register.saveButton}
					{/if}
				</button>
				{#if editingTxnId || editingTransferId}
					<button type="button" class="btn" onclick={resetForm}>{en.common.cancel}</button>
				{/if}
			</div>
		</form>
	{/if}
</section>

<!-- Filters -->
<section class="card" aria-labelledby="filters-heading">
	<h2 id="filters-heading">{en.register.filtersHeading}</h2>
	<form onsubmit={applyFilters}>
		<div class="form-grid">
			<div class="field">
				<label for="f-account">{en.common.account}</label>
				<select id="f-account" bind:value={fAccountId}>
					<option value="">{en.common.allAccounts}</option>
					{#each data.accounts as acc (acc.id)}
						<option value={acc.id}>{acc.name}</option>
					{/each}
				</select>
			</div>

			<div class="field">
				<label for="f-category">{en.common.category}</label>
				<select id="f-category" bind:value={fCategoryId}>
					<option value="">{en.common.allCategories}</option>
					<option value="uncategorized">{en.common.uncategorized}</option>
					{#each data.categories as cat (cat.id)}
						<option value={cat.id}>{cat.name}</option>
					{/each}
				</select>
			</div>

			<div class="field">
				<label for="f-payee">{en.common.payee}</label>
				<select id="f-payee" bind:value={fPayeeId}>
					<option value="">{en.common.allPayees}</option>
					{#each data.payees as p (p.id)}
						<option value={p.id}>{p.name}</option>
					{/each}
				</select>
			</div>

			<div class="field">
				<label for="f-direction">{en.common.direction}</label>
				<select id="f-direction" bind:value={fDirection}>
					<option value="">{en.common.allDirections}</option>
					<option value="out">{en.common.moneyOut}</option>
					<option value="in">{en.common.moneyIn}</option>
				</select>
			</div>

			<div class="field">
				<label for="f-from">{en.common.fromDate}</label>
				<input id="f-from" type="date" bind:value={fDateFrom} />
			</div>

			<div class="field">
				<label for="f-to">{en.common.toDate}</label>
				<input id="f-to" type="date" bind:value={fDateTo} />
			</div>

			<div class="field">
				<label for="f-query">{en.common.search}</label>
				<input
					id="f-query"
					type="text"
					placeholder={en.common.searchPlaceholder}
					bind:value={fQuery}
				/>
			</div>
		</div>

		{#if data.allTags.length > 0}
			<div class="field" style="margin-top: 0.75rem;">
				<span class="field-label">{en.common.tags}</span>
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
					<label style="display: inline-flex; gap: 0.35rem; align-items: center; font-weight: 500;">
						<input
							type="radio"
							name="fTagMode"
							value="any"
							disabled={fUntagged}
							bind:group={fTagMode}
						/>
						<span>{en.register.tagModeAny}</span>
					</label>
					<label style="display: inline-flex; gap: 0.35rem; align-items: center; font-weight: 500;">
						<input
							type="radio"
							name="fTagMode"
							value="all"
							disabled={fUntagged}
							bind:group={fTagMode}
						/>
						<span>{en.register.tagModeAll}</span>
					</label>
					<label style="display: inline-flex; gap: 0.35rem; align-items: center; font-weight: 500;">
						<input
							type="checkbox"
							checked={fUntagged}
							onchange={(e) => {
								fUntagged = (e.currentTarget as HTMLInputElement).checked;
								if (fUntagged) fTagIds = [];
							}}
						/>
						<span>{en.register.untaggedOnly}</span>
					</label>
				</div>
			</div>
		{/if}

		<div class="actions">
			<button type="submit" class="btn btn-primary btn-sm">{en.common.apply}</button>
			{#if hasActiveFilters}
				<a class="btn btn-sm" href={resolve('/')}>{en.common.reset}</a>
			{/if}
		</div>
	</form>
</section>

<section class="card" aria-labelledby="activity-summary-heading">
	<h2 id="activity-summary-heading">{en.register.activityHeading}</h2>
	<div class="summary-grid">
		<div class="stat">
			<div class="stat-label">{en.common.moneyOut}</div>
			<div class="stat-value num">{formatCny(data.summary.moneyOut)}</div>
		</div>
		<div class="stat">
			<div class="stat-label">{en.common.moneyIn}</div>
			<div class="stat-value num">{formatCny(data.summary.moneyIn)}</div>
		</div>
		<div class="stat">
			<div class="stat-label">{en.common.signedNet}</div>
			<div
				class={`stat-value num ${data.summary.net > 0 ? 'positive' : data.summary.net < 0 ? 'negative' : ''}`}
			>
				{formatSignedCny(data.summary.net)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{en.common.lines} / {en.common.transactions}</div>
			<div class="stat-value num">{data.summary.count} / {data.summary.transactionCount}</div>
		</div>
	</div>
	<p class="muted" style="margin: 0.65rem 0 0;">{en.register.activityExclusionNote}</p>
</section>

<section class="card" aria-labelledby="register-list-heading">
	<div class="page-header" style="margin-bottom: 0.75rem;">
		<h2 id="register-list-heading" style="margin: 0;">{en.common.transactions}</h2>
		{#if bulkSelectedIds.length > 0 && data.tags.length > 0}
			<div class="tag-row">
				<span class="badge">{en.register.bulkSelected(bulkSelectedIds.length)}</span>
				<select aria-label="Bulk tag action" bind:value={bulkAction} style="width: auto;">
					<option value="add">{en.register.bulkAddTag}</option>
					<option value="remove">{en.register.bulkRemoveTag}</option>
				</select>
				<select aria-label="Bulk tag" bind:value={bulkTagId} style="width: auto;">
					<option value="">Select tag…</option>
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
					{en.register.bulkApply}
				</button>
			</div>
		{/if}
	</div>

	{#if displayedTransactions.length === 0}
		<p class="muted">{en.register.empty}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th style="width: 28px;"><span class="muted">Sel</span></th>
						<th style="width: 34px;" title="Cleared state"><span class="muted">Clr</span></th>
						<th>{en.common.date}</th>
						<th>{en.common.account}</th>
						<th>{en.common.payee}</th>
						<th>{en.common.category}</th>
						<th>{en.common.tags}</th>
						<th class="num">{en.common.amount}</th>
						<th>{en.common.actions}</th>
					</tr>
				</thead>
				<tbody>
					{#each displayedTransactions as txn (txn.id)}
						{@const tags = uniqueTags(txn)}
						{@const isMultiLine = txn.lines.length > 1}
						{@const isExpanded = expandedTxnIds.includes(txn.id)}
						<tr>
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
									class="badge"
									style={`border: none; cursor: ${txn.kind === 'opening_balance' ? 'default' : 'pointer'};`}
									title={en.reconcile.clearedStates[txn.cleared]}
									aria-label={`${en.reconcile.clearedStates[txn.cleared]} — toggle cleared`}
									disabled={txn.kind === 'opening_balance'}
									onclick={() => toggleCleared(txn)}
								>
									{txn.cleared === 'reconciled' ? 'R' : txn.cleared === 'cleared' ? 'C' : 'U'}
								</button>
							</td>
							<td class="num">{txn.date}</td>
							<td>{txn.accountName}</td>
							<td>
								<div>
									{#if txn.kind === 'transfer' && txn.counterpartAccountName}
										{txn.amount < 0
											? `Transfer → ${txn.counterpartAccountName}`
											: `Transfer ← ${txn.counterpartAccountName}`}
										<span class="badge">{en.transactionKinds.transfer}</span>
									{:else}
										{txn.payeeName ?? en.transactionKinds[txn.kind]}
										{#if txn.kind !== 'ordinary'}
											<span class="badge">{en.transactionKinds[txn.kind]}</span>
										{/if}
									{/if}
									{#if isMultiLine}
										<button
											type="button"
											class="badge"
											style="border: none; cursor: pointer;"
											onclick={() => toggleExpanded(txn.id)}
										>
											{en.register.splitBadge(txn.lines.length)}
											{isExpanded ? '▾' : '▸'}
										</button>
									{/if}
								</div>
								{#if txn.notes}
									<div class="muted">{txn.notes}</div>
								{/if}
							</td>
							<td>
								{#if isMultiLine}
									<span class="muted">Multiple</span>
								{:else}
									{txn.lines[0]?.categoryName ?? en.common.none}
								{/if}
							</td>
							<td>
								<div class="tag-row">
									{#each tags as tag (tag.id)}
										<a class="tag-pill" href={resolve('/tags/[id]', { id: tag.id })}>{tag.name}</a>
									{/each}
								</div>
							</td>
							<td class={`num ${txn.amount > 0 ? 'positive' : txn.amount < 0 ? 'negative' : ''}`}>
								{formatSignedCny(txn.amount)}
							</td>
							<td>
								{#if txn.kind === 'ordinary'}
									<div class="tag-row">
										<button
											type="button"
											class="btn btn-sm"
											onclick={() => startEditTransaction(txn)}
										>
											{en.common.edit}
										</button>
										<button type="button" class="btn btn-sm" onclick={() => handleDelete(txn)}>
											{en.common.delete}
										</button>
									</div>
								{:else if txn.kind === 'transfer' && txn.transferId}
									<div class="tag-row">
										<button
											type="button"
											class="btn btn-sm"
											onclick={() => startEditTransfer(txn.transferId!)}
										>
											{en.common.edit}
										</button>
										<button type="button" class="btn btn-sm" onclick={() => handleDelete(txn)}>
											{en.common.delete}
										</button>
									</div>
								{/if}
							</td>
						</tr>

						{#if isMultiLine && isExpanded}
							{#each txn.lines as line (line.id)}
								<tr style="background: var(--surface-muted);">
									<td></td>
									<td></td>
									<td></td>
									<td></td>
									<td class="muted">{line.memo ?? `Line ${line.position + 1}`}</td>
									<td>{line.categoryName ?? en.common.uncategorized}</td>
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
						? en.common.loading
						: `Load more (${displayedTransactions.length} of ${data.totalCount})`}
				</button>
			</div>
		{/if}
	{/if}
</section>
