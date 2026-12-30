<script lang="ts">
	import { ApiClientError, apiRequest } from '$lib/api';
	import Combobox, { type ComboboxOption } from '$lib/components/Combobox.svelte';
	import { todayShanghai } from '$lib/dates';
	import { formatAccountLabel, formatSignedCny, parseFenInput } from '$lib/format';
	import { getStrings, type Locale } from '$lib/strings';
	import type {
		AccountSummary,
		CategorySummary,
		MoneyDirection,
		PayeeSummary,
		TagRef
	} from '$lib/types';

	interface Props {
		accounts: AccountSummary[];
		categories: CategorySummary[];
		payees: PayeeSummary[];
		tags: TagRef[];
		allTags: TagRef[];
		locale: Locale;
		defaultAccountId?: string;
		onSaved: (notice: string, keepOpen: boolean) => void;
		onCancel: () => void;
	}

	let {
		accounts,
		categories,
		payees,
		tags,
		allTags,
		locale,
		defaultAccountId = '',
		onSaved,
		onCancel
	}: Props = $props();

	let s = $derived(getStrings(locale));

	let activeAccounts = $derived(accounts.filter((a) => !a.archived));
	let cashAccounts = $derived(activeAccounts.filter((a) => a.class === 'cash'));
	let creditAccounts = $derived(activeAccounts.filter((a) => a.class === 'credit'));
	let activeCategories = $derived(categories.filter((c) => !c.archived));
	let activeCategoryIds = $derived(new Set(activeCategories.map((c) => c.id)));
	let activePayees = $derived(payees.filter((p) => !p.archived));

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

	let entryMode = $state<'transaction' | 'transfer'>('transaction');
	let idempotencyKey = $state<string>(crypto.randomUUID());

	let accountId = $state('');
	let date = $state('');
	let userEditedDate = $state(false);
	let direction = $state<MoneyDirection>('out');
	let amount = $state('');
	let payee = $state('');
	let transferPayeeAccountId = $state<string | null>(null);
	let notes = $state('');
	let categoryId = $state('');
	let userPickedCategory = $state(false);
	let selectedTagIds = $state<string[]>([]);
	let pendingNewTags = $state<string[]>([]);
	let tagDraft = $state('');
	let markCleared = $state(false);

	let isSplit = $state(false);
	let splitLines = $state<SplitLineDraft[]>([]);

	let fromAccountId = $state('');
	let toAccountId = $state('');

	let saving = $state(false);
	let formError = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});

	let initialized = $state(false);
	$effect(() => {
		if (initialized) return;
		initialized = true;
		date = todayShanghai();
		if (defaultAccountId && activeAccounts.some((a) => a.id === defaultAccountId)) {
			accountId = defaultAccountId;
			fromAccountId = defaultAccountId;
			const other = activeAccounts.find((a) => a.id !== defaultAccountId);
			toAccountId = other?.id ?? '';
		} else {
			accountId = '';
			fromAccountId = activeAccounts[0]?.id ?? '';
			toAccountId = activeAccounts[1]?.id ?? '';
		}
	});

	$effect(() => {
		const syncTodayIfUntouched = () => {
			if (document.visibilityState === 'hidden' || userEditedDate) return;
			const currentToday = todayShanghai();
			if (date !== currentToday) {
				date = currentToday;
			}
		};
		document.addEventListener('visibilitychange', syncTodayIfUntouched);
		window.addEventListener('focus', syncTodayIfUntouched);
		return () => {
			document.removeEventListener('visibilitychange', syncTodayIfUntouched);
			window.removeEventListener('focus', syncTodayIfUntouched);
		};
	});

	let accountOptions = $derived<ComboboxOption[]>([
		...cashAccounts.map((acc) => ({
			value: acc.id,
			label: formatAccountLabel(acc, accounts, s.accountTypes),
			group: s.accountClasses.cash
		})),
		...creditAccounts.map((acc) => ({
			value: acc.id,
			label: formatAccountLabel(acc, accounts, s.accountTypes),
			group: s.accountClasses.credit
		}))
	]);

	let categoryOptions = $derived<ComboboxOption[]>([
		{ value: '', label: s.common.uncategorized },
		...activeCategories.map((c) => ({ value: c.id, label: c.name }))
	]);

	const TRANSFER_PREFIX = '__transfer__:';

	let payeeOptions = $derived.by<ComboboxOption[]>(() => {
		const payeeItems: ComboboxOption[] = activePayees.map((p) => ({
			value: `payee:${p.name}`,
			label: p.name,
			sublabel:
				p.lastCategoryId && activeCategoryIds.has(p.lastCategoryId)
					? (p.lastCategoryName ?? undefined)
					: undefined,
			group: s.register.payeeGroupPayees
		}));
		const transferItems: ComboboxOption[] = activeAccounts
			.filter((a) => a.id !== accountId)
			.map((a) => {
				const accLabel = formatAccountLabel(a, accounts, s.accountTypes);
				return {
					value: `${TRANSFER_PREFIX}${a.id}`,
					label: s.register.payeeTransferPrefix(accLabel),
					group: s.register.payeeGroupTransfers
				};
			});
		return [...payeeItems, ...transferItems];
	});

	let payeeDisplayValue = $derived.by(() => {
		if (transferPayeeAccountId) {
			const acc = activeAccounts.find((a) => a.id === transferPayeeAccountId);
			if (acc) {
				return s.register.payeeTransferPrefix(formatAccountLabel(acc, accounts, s.accountTypes));
			}
		}
		return payee;
	});

	let isTransferViaPayee = $derived(entryMode === 'transaction' && transferPayeeAccountId !== null);

	function handlePayeeSelect(val: string): void {
		if (val.startsWith(TRANSFER_PREFIX)) {
			const targetId = val.slice(TRANSFER_PREFIX.length);
			transferPayeeAccountId = targetId;
			payee = '';
			isSplit = false;
			splitLines = [];
			categoryId = '';
		} else if (val.startsWith('payee:')) {
			transferPayeeAccountId = null;
			payee = val.slice('payee:'.length);
		} else {
			transferPayeeAccountId = null;
			payee = val;
		}
	}

	function handlePayeeTextChange(text: string): void {
		transferPayeeAccountId = null;
		payee = text;
	}

	function handleAccountSelect(nextId: string): void {
		accountId = nextId;
		if (transferPayeeAccountId && transferPayeeAccountId === nextId) {
			transferPayeeAccountId = null;
		}
	}

	$effect(() => {
		if (entryMode !== 'transaction' || isSplit || userPickedCategory || transferPayeeAccountId) {
			return;
		}
		const trimmed = payee.trim().normalize('NFC').toLowerCase();
		if (!trimmed) return;
		const match = activePayees.find(
			(p) => p.name.trim().normalize('NFC').toLowerCase() === trimmed
		);
		if (match?.lastCategoryId && activeCategoryIds.has(match.lastCategoryId)) {
			categoryId = match.lastCategoryId;
		}
	});

	let matchedExistingTag = $derived.by(() => {
		const trimmed = tagDraft.trim();
		if (!trimmed) return null;
		const norm = trimmed.normalize('NFC').toLowerCase();
		return allTags.find((t) => t.name.normalize('NFC').toLowerCase() === norm) ?? null;
	});

	function addTagFromDraft(): void {
		const trimmed = tagDraft.trim();
		if (!trimmed) return;
		if (matchedExistingTag) {
			if (!selectedTagIds.includes(matchedExistingTag.id)) {
				selectedTagIds = [...selectedTagIds, matchedExistingTag.id];
			}
		} else {
			const norm = trimmed.normalize('NFC').toLowerCase();
			if (!pendingNewTags.some((n) => n.normalize('NFC').toLowerCase() === norm)) {
				pendingNewTags = [...pendingNewTags, trimmed];
			}
		}
		tagDraft = '';
	}

	function toggleExistingTag(id: string): void {
		if (selectedTagIds.includes(id)) {
			selectedTagIds = selectedTagIds.filter((t) => t !== id);
		} else {
			selectedTagIds = [...selectedTagIds, id];
		}
	}

	function removePendingTag(name: string): void {
		pendingNewTags = pendingNewTags.filter((n) => n !== name);
	}

	function enableSplit(): void {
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
	}

	function disableSplit(): void {
		isSplit = false;
		if (splitLines.length > 0) {
			categoryId = splitLines[0].categoryId;
			selectedTagIds = [...splitLines[0].tagIds];
			pendingNewTags = [...splitLines[0].newTagNames];
		}
		splitLines = [];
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

	function addSplitLineTag(lineKey: string): void {
		const idx = splitLines.findIndex((l) => l.key === lineKey);
		if (idx < 0) return;
		const line = splitLines[idx];
		const trimmed = line.tagDraft.trim();
		if (!trimmed) return;
		const norm = trimmed.normalize('NFC').toLowerCase();
		const existing = allTags.find((t) => t.name.normalize('NFC').toLowerCase() === norm);
		const updated = { ...line, tagDraft: '' };
		if (existing) {
			if (!updated.tagIds.includes(existing.id)) {
				updated.tagIds = [...updated.tagIds, existing.id];
			}
		} else if (!updated.newTagNames.some((n) => n.normalize('NFC').toLowerCase() === norm)) {
			updated.newTagNames = [...updated.newTagNames, trimmed];
		}
		splitLines = splitLines.map((l, i) => (i === idx ? updated : l));
	}

	function toggleSplitLineExistingTag(lineKey: string, tagId: string): void {
		splitLines = splitLines.map((l) => {
			if (l.key !== lineKey) return l;
			const has = l.tagIds.includes(tagId);
			return {
				...l,
				tagIds: has ? l.tagIds.filter((t) => t !== tagId) : [...l.tagIds, tagId]
			};
		});
	}

	function removeSplitLinePendingTag(lineKey: string, name: string): void {
		splitLines = splitLines.map((l) =>
			l.key === lineKey ? { ...l, newTagNames: l.newTagNames.filter((n) => n !== name) } : l
		);
	}

	let splitRemainingFen = $derived.by(() => {
		if (!isSplit) return null;
		const headerAbs = parseFenInput(amount);
		if (headerAbs === null) return null;
		const headerSigned = direction === 'out' ? -headerAbs : headerAbs;
		let lineSum = 0;
		for (const l of splitLines) {
			const v = parseFenInput(l.amount);
			if (v === null) continue;
			lineSum += l.direction === 'out' ? -v : v;
		}
		return headerSigned - lineSum;
	});

	function resetForAnother(): void {
		idempotencyKey = crypto.randomUUID();
		if (!userEditedDate) {
			date = todayShanghai();
		}
		amount = '';
		payee = '';
		transferPayeeAccountId = null;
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

	async function submitEntry(keepOpen: boolean): Promise<void> {
		if (saving) return;
		if (tagDraft.trim()) addTagFromDraft();

		formError = null;
		fieldErrors = {};

		if (entryMode === 'transaction' && !accountId) {
			fieldErrors = { accountId: s.register.selectAccountRequired };
			return;
		}

		saving = true;
		try {
			if (entryMode === 'transfer') {
				await apiRequest('/api/transfers', {
					method: 'POST',
					headers: { 'Idempotency-Key': idempotencyKey },
					body: {
						fromAccountId,
						toAccountId,
						date,
						amount,
						notes,
						tagIds: selectedTagIds,
						newTagNames: pendingNewTags,
						cleared: markCleared ? 'cleared' : 'uncleared'
					}
				});
				if (keepOpen) resetForAnother();
				onSaved(s.register.transferSavedNotice, keepOpen);
			} else if (transferPayeeAccountId) {
				const transferFrom = direction === 'out' ? accountId : transferPayeeAccountId;
				const transferTo = direction === 'out' ? transferPayeeAccountId : accountId;
				await apiRequest('/api/transfers', {
					method: 'POST',
					headers: { 'Idempotency-Key': idempotencyKey },
					body: {
						fromAccountId: transferFrom,
						toAccountId: transferTo,
						date,
						amount,
						notes,
						tagIds: selectedTagIds,
						newTagNames: pendingNewTags,
						cleared: markCleared ? 'cleared' : 'uncleared'
					}
				});
				if (keepOpen) resetForAnother();
				onSaved(s.register.transferSavedNotice, keepOpen);
			} else {
				const payload = isSplit
					? {
							accountId,
							date,
							direction,
							amount,
							payee,
							notes,
							cleared: markCleared ? 'cleared' : 'uncleared',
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
							cleared: markCleared ? 'cleared' : 'uncleared',
							categoryId: categoryId || null,
							tagIds: selectedTagIds,
							newTagNames: pendingNewTags
						};

				await apiRequest('/api/transactions', {
					method: 'POST',
					headers: { 'Idempotency-Key': idempotencyKey },
					body: payload
				});
				if (keepOpen) resetForAnother();
				onSaved(s.register.savedNotice, keepOpen);
			}
		} catch (err) {
			if (err instanceof ApiClientError) {
				formError = err.message;
				fieldErrors = err.fieldErrors ?? {};
			} else {
				formError = s.common.genericError;
			}
		} finally {
			saving = false;
		}
	}

	function handleFormSubmit(event: SubmitEvent): void {
		event.preventDefault();
		void submitEntry(false);
	}
</script>

<div class="inline-edit-panel" role="region" aria-label={s.register.newEntryTitle}>
	<div class="page-header" style="margin-bottom: 0.65rem;">
		<strong style="font-size: 0.92rem;">
			{entryMode === 'transfer' ? s.register.newTransferTitle : s.register.newEntryTitle}
		</strong>
		<div class="segmented" role="tablist" aria-label="Entry mode">
			<button
				type="button"
				role="tab"
				aria-selected={entryMode === 'transaction'}
				class={`btn btn-sm ${entryMode === 'transaction' ? 'btn-primary' : ''}`}
				style="border: none;"
				onclick={() => {
					entryMode = 'transaction';
					formError = null;
					fieldErrors = {};
				}}
			>
				{s.register.modeTransaction}
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={entryMode === 'transfer'}
				class={`btn btn-sm ${entryMode === 'transfer' ? 'btn-primary' : ''}`}
				style="border: none;"
				disabled={activeAccounts.length < 2}
				onclick={() => {
					entryMode = 'transfer';
					isSplit = false;
					formError = null;
					fieldErrors = {};
				}}
			>
				{s.register.modeTransfer}
			</button>
		</div>
	</div>

	{#if formError}
		<div class="alert alert-error" role="alert">{formError}</div>
	{/if}

	<form onsubmit={handleFormSubmit} novalidate>
		{#if entryMode === 'transfer'}
			<div class="form-grid">
				<div class="field">
					<label for="new-tr-from">{s.register.fromAccount}</label>
					<Combobox
						id="new-tr-from"
						options={accountOptions}
						value={fromAccountId}
						placeholder={s.register.selectAccount}
						noMatchesLabel={s.register.comboboxNoMatches}
						ariaInvalid={Boolean(fieldErrors.fromAccountId)}
						onSelect={(opt) => {
							if (opt) fromAccountId = opt.value;
						}}
					/>
					{#if fieldErrors.fromAccountId}
						<p class="field-error">{fieldErrors.fromAccountId}</p>
					{/if}
				</div>

				<div class="field">
					<label for="new-tr-to">{s.register.toAccount}</label>
					<Combobox
						id="new-tr-to"
						options={accountOptions}
						value={toAccountId}
						placeholder={s.register.selectAccount}
						noMatchesLabel={s.register.comboboxNoMatches}
						ariaInvalid={Boolean(fieldErrors.toAccountId)}
						onSelect={(opt) => {
							if (opt) toAccountId = opt.value;
						}}
					/>
					{#if fieldErrors.toAccountId}
						<p class="field-error">{fieldErrors.toAccountId}</p>
					{/if}
				</div>

				<div class="field">
					<label for="new-tr-date">{s.common.date}</label>
					<input
						id="new-tr-date"
						type="date"
						bind:value={date}
						oninput={() => (userEditedDate = true)}
					/>
					{#if fieldErrors.date}
						<p class="field-error">{fieldErrors.date}</p>
					{/if}
				</div>

				<div class="field">
					<label for="new-tr-amount">{s.common.amount}</label>
					<input
						id="new-tr-amount"
						type="text"
						inputmode="decimal"
						placeholder={s.register.amountPlaceholder}
						bind:value={amount}
					/>
					{#if fieldErrors.amount}
						<p class="field-error">{fieldErrors.amount}</p>
					{/if}
				</div>

				<div class="field" style="grid-column: 1 / -1;">
					<label for="new-tr-notes">{s.common.notes}</label>
					<input
						id="new-tr-notes"
						type="text"
						placeholder={s.register.notesPlaceholder}
						bind:value={notes}
					/>
				</div>
			</div>
		{:else}
			<div class="form-grid">
				<div class="field">
					<label for="new-txn-account">{s.common.account}</label>
					<Combobox
						id="new-txn-account"
						options={accountOptions}
						value={accountId}
						placeholder={s.register.selectAccount}
						noMatchesLabel={s.register.comboboxNoMatches}
						ariaInvalid={Boolean(fieldErrors.accountId)}
						onSelect={(opt) => handleAccountSelect(opt?.value ?? '')}
					/>
					{#if fieldErrors.accountId}
						<p class="field-error">{fieldErrors.accountId}</p>
					{/if}
				</div>

				<div class="field">
					<label for="new-txn-date">{s.common.date}</label>
					<input
						id="new-txn-date"
						type="date"
						bind:value={date}
						oninput={() => (userEditedDate = true)}
						aria-invalid={fieldErrors.date ? 'true' : undefined}
					/>
					{#if fieldErrors.date}
						<p class="field-error">{fieldErrors.date}</p>
					{/if}
				</div>

				<div class="field">
					<span class="field-label" id="new-txn-dir-label">{s.common.direction}</span>
					<div class="segmented" role="radiogroup" aria-labelledby="new-txn-dir-label">
						<label>
							<input
								type="radio"
								name="new-txn-dir"
								value="out"
								checked={direction === 'out'}
								onchange={() => (direction = 'out')}
							/>
							<span>{s.common.moneyOut}</span>
						</label>
						<label>
							<input
								type="radio"
								name="new-txn-dir"
								value="in"
								checked={direction === 'in'}
								onchange={() => (direction = 'in')}
							/>
							<span>{s.common.moneyIn}</span>
						</label>
					</div>
				</div>

				<div class="field">
					<label for="new-txn-amount">{s.common.amount}</label>
					<input
						id="new-txn-amount"
						type="text"
						inputmode="decimal"
						placeholder={s.register.amountPlaceholder}
						bind:value={amount}
						aria-invalid={fieldErrors.amount ? 'true' : undefined}
					/>
					{#if fieldErrors.amount}
						<p class="field-error">{fieldErrors.amount}</p>
					{/if}
				</div>

				<div class="field">
					<label for="new-txn-payee">{s.common.payee}</label>
					<Combobox
						id="new-txn-payee"
						options={payeeOptions}
						value={transferPayeeAccountId ? `${TRANSFER_PREFIX}${transferPayeeAccountId}` : ''}
						text={payeeDisplayValue}
						creatable={true}
						clearable={true}
						placeholder={s.register.payeePlaceholder}
						createLabel={s.register.payeeCreateOption}
						noMatchesLabel={s.register.comboboxNoMatches}
						ariaInvalid={Boolean(fieldErrors.payee)}
						onSelect={(opt) => handlePayeeSelect(opt?.value ?? '')}
						onCreate={(text) => handlePayeeSelect(text)}
						onTextChange={handlePayeeTextChange}
					/>
					{#if fieldErrors.payee}
						<p class="field-error">{fieldErrors.payee}</p>
					{/if}
				</div>

				{#if !isSplit}
					<div class="field">
						<label for="new-txn-cat">{s.common.category}</label>
						<Combobox
							id="new-txn-cat"
							options={categoryOptions}
							value={isTransferViaPayee ? '' : categoryId}
							placeholder={isTransferViaPayee
								? s.register.transferCategoryNotApplicable
								: s.common.uncategorized}
							noMatchesLabel={s.register.comboboxNoMatches}
							disabled={isTransferViaPayee}
							onSelect={(opt) => {
								categoryId = opt?.value ?? '';
								userPickedCategory = true;
							}}
						/>
					</div>
				{/if}

				<div class="field" style="grid-column: 1 / -1;">
					<label for="new-txn-notes">{s.common.notes}</label>
					<input
						id="new-txn-notes"
						type="text"
						placeholder={s.register.notesPlaceholder}
						bind:value={notes}
					/>
				</div>
			</div>
		{/if}

		<!-- Tags (single-line transaction or transfer) -->
		{#if !isSplit}
			<div class="field" style="margin-top: 0.7rem;">
				<label for="new-txn-tag">{s.register.tagsLabel}</label>
				<div style="display: flex; gap: 0.5rem;">
					<input
						id="new-txn-tag"
						type="text"
						placeholder={s.register.tagInputPlaceholder}
						bind:value={tagDraft}
						onkeydown={(e) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								addTagFromDraft();
							}
						}}
					/>
					<button type="button" class="btn btn-sm" onclick={addTagFromDraft}>
						{s.register.addTagButton}
					</button>
				</div>
				{#if matchedExistingTag}
					<p class="field-hint">{s.register.selectExistingTagHint(matchedExistingTag.name)}</p>
				{/if}

				{#if tags.length > 0 || pendingNewTags.length > 0}
					<div class="tag-row" style="margin-top: 0.4rem;">
						{#each tags as tag (tag.id)}
							{@const active = selectedTagIds.includes(tag.id)}
							<button
								type="button"
								class={`tag-pill ${active ? 'tag-pill-selected' : 'tag-pill-muted'}`}
								aria-pressed={active}
								onclick={() => toggleExistingTag(tag.id)}
							>
								{tag.name}
							</button>
						{/each}
						{#each pendingNewTags as name (name)}
							<button
								type="button"
								class="tag-pill tag-pill-selected"
								onclick={() => removePendingTag(name)}
							>
								+ {name} ×
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		<!-- Split lines editor -->
		{#if entryMode === 'transaction' && !isTransferViaPayee}
			<div style="margin-top: 0.7rem;">
				{#if !isSplit}
					<button type="button" class="btn btn-sm" onclick={enableSplit}>
						{s.register.splitToggle}
					</button>
				{:else}
					<div class="page-header" style="margin-bottom: 0.5rem;">
						<button type="button" class="btn btn-sm" onclick={disableSplit}>
							{s.register.singleLineToggle}
						</button>
						{#if splitRemainingFen !== null}
							<span class={splitRemainingFen === 0 ? 'positive' : 'negative'}>
								{s.register.remainingUnassigned}: {formatSignedCny(splitRemainingFen)}
							</span>
						{/if}
					</div>

					{#if fieldErrors.lines}
						<p class="field-error" style="margin-bottom: 0.5rem;">{fieldErrors.lines}</p>
					{/if}

					<div style="display: flex; flex-direction: column; gap: 0.6rem;">
						{#each splitLines as line, idx (line.key)}
							<div
								style="border: 1px solid var(--border); border-radius: 6px; padding: 0.65rem; background: var(--surface);"
							>
								<div class="form-grid">
									<div class="field">
										<span class="field-label">Line {idx + 1} {s.common.direction}</span>
										<div class="segmented">
											<label>
												<input
													type="radio"
													name={`new-split-dir-${line.key}`}
													value="out"
													checked={line.direction === 'out'}
													onchange={() => (line.direction = 'out')}
												/>
												<span>{s.common.moneyOut}</span>
											</label>
											<label>
												<input
													type="radio"
													name={`new-split-dir-${line.key}`}
													value="in"
													checked={line.direction === 'in'}
													onchange={() => (line.direction = 'in')}
												/>
												<span>{s.common.moneyIn}</span>
											</label>
										</div>
									</div>

									<div class="field">
										<label for={`new-split-amt-${line.key}`}>Line {idx + 1} {s.common.amount}</label
										>
										<input
											id={`new-split-amt-${line.key}`}
											type="text"
											inputmode="decimal"
											placeholder="0.00"
											bind:value={line.amount}
										/>
									</div>

									<div class="field">
										<label for={`new-split-cat-${line.key}`}>{s.common.category}</label>
										<Combobox
											id={`new-split-cat-${line.key}`}
											options={categoryOptions}
											value={line.categoryId}
											placeholder={s.common.uncategorized}
											noMatchesLabel={s.register.comboboxNoMatches}
											onSelect={(opt) => (line.categoryId = opt?.value ?? '')}
										/>
									</div>

									<div class="field">
										<label for={`new-split-memo-${line.key}`}>{s.common.memo}</label>
										<input id={`new-split-memo-${line.key}`} type="text" bind:value={line.memo} />
									</div>
								</div>

								<div class="field" style="margin-top: 0.45rem;">
									<div style="display: flex; gap: 0.5rem;">
										<input
											type="text"
											aria-label={`Line ${idx + 1} new tag`}
											placeholder={s.register.tagInputPlaceholder}
											bind:value={line.tagDraft}
											onkeydown={(e) => {
												if (e.key === 'Enter') {
													e.preventDefault();
													addSplitLineTag(line.key);
												}
											}}
										/>
										<button
											type="button"
											class="btn btn-sm"
											onclick={() => addSplitLineTag(line.key)}
										>
											{s.register.addTagButton}
										</button>
										{#if splitLines.length > 2}
											<button
												type="button"
												class="btn btn-sm"
												onclick={() => removeSplitLine(line.key)}
											>
												{s.register.removeLineButton}
											</button>
										{/if}
									</div>
									{#if tags.length > 0 || line.newTagNames.length > 0}
										<div class="tag-row" style="margin-top: 0.35rem;">
											{#each tags as tag (tag.id)}
												{@const active = line.tagIds.includes(tag.id)}
												<button
													type="button"
													class={`tag-pill ${active ? 'tag-pill-selected' : 'tag-pill-muted'}`}
													aria-pressed={active}
													onclick={() => toggleSplitLineExistingTag(line.key, tag.id)}
												>
													{tag.name}
												</button>
											{/each}
											{#each line.newTagNames as name (name)}
												<button
													type="button"
													class="tag-pill tag-pill-selected"
													onclick={() => removeSplitLinePendingTag(line.key, name)}
												>
													+ {name} ×
												</button>
											{/each}
										</div>
									{/if}
								</div>
							</div>
						{/each}
					</div>

					<div class="actions" style="margin-top: 0.45rem;">
						<button type="button" class="btn btn-sm" onclick={addSplitLine}>
							+ {s.register.addLineButton}
						</button>
					</div>
				{/if}
			</div>
		{/if}

		<div class="actions" style="align-items: center; margin-top: 0.8rem;">
			<button type="submit" class="btn btn-primary btn-sm" disabled={saving}>
				{#if saving}
					{s.common.saving}
				{:else if entryMode === 'transfer' || isTransferViaPayee}
					{s.register.saveTransferButton}
				{:else}
					{s.register.saveButton}
				{/if}
			</button>
			<button type="button" class="btn btn-sm" disabled={saving} onclick={() => submitEntry(true)}>
				{s.register.saveAndAddAnother}
			</button>
			<button type="button" class="btn btn-sm" onclick={onCancel}>
				{s.common.cancel}
			</button>
			<label
				style="display: inline-flex; align-items: center; gap: 0.4rem; margin-left: 0.5rem; font-size: 0.85rem; color: var(--text-secondary); cursor: pointer;"
			>
				<input type="checkbox" bind:checked={markCleared} />
				<span class="status-pill status-c">C</span>
				<span>{s.register.markClearedLabel}</span>
			</label>
		</div>
	</form>
</div>
