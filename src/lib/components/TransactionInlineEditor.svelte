<script lang="ts">
	import { ApiClientError, apiRequest } from '$lib/api';
	import Combobox, { type ComboboxOption } from '$lib/components/Combobox.svelte';
	import {
		fenToDecimalString,
		formatAccountLabel,
		formatSignedCny,
		parseFenInput
	} from '$lib/format';
	import { getStrings, type Locale } from '$lib/strings';
	import type {
		AccountSummary,
		CategorySummary,
		MoneyDirection,
		PayeeSummary,
		TagRef,
		TransactionView
	} from '$lib/types';

	interface Props {
		txn: TransactionView;
		accounts: AccountSummary[];
		categories: CategorySummary[];
		payees: PayeeSummary[];
		tags: TagRef[];
		allTags: TagRef[];
		locale: Locale;
		onSaved: (notice: string) => void;
		onCancel: () => void;
	}

	let { txn, accounts, categories, payees, tags, allTags, locale, onSaved, onCancel }: Props =
		$props();

	let s = $derived(getStrings(locale));

	let isTransfer = $derived(txn.kind === 'transfer' && Boolean(txn.transferId));
	let activeAccounts = $derived(accounts.filter((a) => !a.archived));
	let cashAccounts = $derived(activeAccounts.filter((a) => a.class === 'cash'));
	let creditAccounts = $derived(activeAccounts.filter((a) => a.class === 'credit'));
	let activeCategories = $derived(categories.filter((c) => !c.archived));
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

	// Ordinary fields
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
	let isSplit = $state(false);
	let splitLines = $state<SplitLineDraft[]>([]);

	// Transfer fields
	let fromAccountId = $state('');
	let toAccountId = $state('');

	let saving = $state(false);
	let formError = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});

	// Initialize form state from txn whenever txn.id changes
	let initializedForId = $state('');
	$effect(() => {
		if (initializedForId === txn.id) return;
		initializedForId = txn.id;
		date = txn.date;
		amount = fenToDecimalString(Math.abs(txn.amount));
		notes = txn.notes ?? '';
		formError = null;
		fieldErrors = {};
		tagDraft = '';
		pendingNewTags = [];

		if (txn.kind === 'transfer' && txn.transferId) {
			if (txn.amount < 0) {
				fromAccountId = txn.accountId;
				toAccountId = txn.counterpartAccountId ?? '';
			} else {
				fromAccountId = txn.counterpartAccountId ?? '';
				toAccountId = txn.accountId;
			}
			selectedTagIds = txn.lines[0]?.tags.map((t) => t.id) ?? [];
			isSplit = false;
			splitLines = [];
		} else {
			accountId = txn.accountId;
			direction = txn.amount < 0 ? 'out' : 'in';
			payee = txn.payeeName ?? '';
			if (txn.lines.length > 1) {
				isSplit = true;
				categoryId = '';
				selectedTagIds = [];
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
			} else {
				isSplit = false;
				splitLines = [];
				categoryId = txn.lines[0]?.categoryId ?? '';
				userPickedCategory = Boolean(categoryId);
				selectedTagIds = txn.lines[0]?.tags.map((t) => t.id) ?? [];
			}
		}
	});

	function normalizeLocal(input: string): string {
		return input.trim().normalize('NFC').toLowerCase();
	}

	let accountComboboxOptions = $derived.by<ComboboxOption[]>(() => [
		...cashAccounts.map((acc) => ({
			value: acc.id,
			label: formatAccountLabel(acc, accounts, s.accountTypes),
			sublabel: acc.notes ?? undefined,
			group: s.accountClasses.cash,
			keywords: `${acc.name} ${s.accountTypes[acc.type]} ${acc.notes ?? ''}`
		})),
		...creditAccounts.map((acc) => ({
			value: acc.id,
			label: formatAccountLabel(acc, accounts, s.accountTypes),
			sublabel: acc.notes ?? undefined,
			group: s.accountClasses.credit,
			keywords: `${acc.name} ${s.accountTypes[acc.type]} ${acc.notes ?? ''}`
		}))
	]);

	let categoryComboboxOptions = $derived.by<ComboboxOption[]>(() =>
		activeCategories.map((cat) => ({
			value: cat.id,
			label: cat.name
		}))
	);

	let payeeComboboxOptions = $derived.by<ComboboxOption[]>(() =>
		activePayees.map((p) => ({
			value: p.id,
			label: p.name,
			sublabel:
				p.lastCategoryId && activeCategories.some((c) => c.id === p.lastCategoryId)
					? (p.lastCategoryName ?? undefined)
					: undefined
		}))
	);

	let selectedPayeeId = $derived.by(() => {
		const norm = normalizeLocal(payee);
		if (!norm) return '';
		return activePayees.find((p) => normalizeLocal(p.name) === norm)?.id ?? '';
	});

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

	function handlePayeeText(next: string): void {
		payee = next;
		if (isSplit || userPickedCategory) return;
		const norm = normalizeLocal(next);
		if (!norm) return;
		const matched = activePayees.find((p) => normalizeLocal(p.name) === norm);
		if (matched?.lastCategoryId && activeCategories.some((c) => c.id === matched.lastCategoryId)) {
			categoryId = matched.lastCategoryId;
		}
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
		const norm = normalizeLocal(trimmed);
		const existing = tags.find((t) => normalizeLocal(t.name) === norm);
		if (existing) {
			if (!selectedTagIds.includes(existing.id)) {
				selectedTagIds = [...selectedTagIds, existing.id];
			}
		} else if (!pendingNewTags.some((n) => normalizeLocal(n) === norm)) {
			pendingNewTags = [...pendingNewTags, trimmed];
		}
		tagDraft = '';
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
			const existing = tags.find((t) => normalizeLocal(t.name) === norm);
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

	function buildOrdinaryPayload(confirmReconciled = false) {
		return isSplit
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
					...(confirmReconciled ? { confirmReconciled: true } : {})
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
					...(confirmReconciled ? { confirmReconciled: true } : {})
				};
	}

	async function handleSave(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (saving) return;
		if (tagDraft.trim()) addTagFromDraft();

		saving = true;
		formError = null;
		fieldErrors = {};
		try {
			if (isTransfer && txn.transferId) {
				await apiRequest(`/api/transfers/${txn.transferId}`, {
					method: 'PATCH',
					headers: { 'If-Version': String(txn.version) },
					body: {
						fromAccountId,
						toAccountId,
						date,
						amount,
						notes,
						tagIds: selectedTagIds,
						newTagNames: pendingNewTags
					}
				});
			} else {
				await apiRequest(`/api/transactions/${txn.id}`, {
					method: 'PATCH',
					headers: { 'If-Version': String(txn.version) },
					body: buildOrdinaryPayload(false)
				});
			}
			onSaved(s.register.updatedNotice);
		} catch (err) {
			if (err instanceof ApiClientError && err.code === 'RECONCILED_CONFIRMATION_REQUIRED') {
				if (confirm(err.message)) {
					try {
						if (isTransfer && txn.transferId) {
							await apiRequest(`/api/transfers/${txn.transferId}`, {
								method: 'PATCH',
								headers: { 'If-Version': String(txn.version) },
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
						} else {
							await apiRequest(`/api/transactions/${txn.id}`, {
								method: 'PATCH',
								headers: { 'If-Version': String(txn.version) },
								body: buildOrdinaryPayload(true)
							});
						}
						onSaved(s.register.updatedNotice);
					} catch (retryErr) {
						formError =
							retryErr instanceof ApiClientError ? retryErr.message : s.common.genericError;
					}
				}
			} else if (err instanceof ApiClientError) {
				formError = err.message;
				fieldErrors = err.fieldErrors;
			} else {
				formError = s.common.genericError;
			}
		} finally {
			saving = false;
		}
	}
</script>

<div class="inline-edit-panel">
	<div class="page-header" style="margin-bottom: 0.7rem;">
		<strong style="font-size: 0.92rem;">
			{isTransfer ? s.register.editTransferTitle : s.register.editEntryTitle}
		</strong>
	</div>

	{#if formError}
		<div class="alert alert-error" role="alert">{formError}</div>
	{/if}

	<form onsubmit={handleSave} novalidate>
		{#if isTransfer}
			<div class="form-grid">
				<div class="field">
					<label for={`ie-from-${txn.id}`}>{s.register.fromAccount}</label>
					<Combobox
						id={`ie-from-${txn.id}`}
						options={accountComboboxOptions}
						value={fromAccountId}
						noMatchesLabel={s.register.comboboxNoMatches}
						ariaInvalid={Boolean(fieldErrors.fromAccountId)}
						onSelect={(opt) => {
							if (opt) fromAccountId = opt.value;
						}}
					/>
				</div>
				<div class="field">
					<label for={`ie-to-${txn.id}`}>{s.register.toAccount}</label>
					<Combobox
						id={`ie-to-${txn.id}`}
						options={accountComboboxOptions}
						value={toAccountId}
						noMatchesLabel={s.register.comboboxNoMatches}
						ariaInvalid={Boolean(fieldErrors.toAccountId)}
						onSelect={(opt) => {
							if (opt) toAccountId = opt.value;
						}}
					/>
				</div>
				<div class="field">
					<label for={`ie-date-${txn.id}`}>{s.common.date}</label>
					<input id={`ie-date-${txn.id}`} type="date" bind:value={date} />
				</div>
				<div class="field">
					<label for={`ie-amt-${txn.id}`}>{s.common.amount}</label>
					<input id={`ie-amt-${txn.id}`} type="text" inputmode="decimal" bind:value={amount} />
				</div>
				<div class="field field-full">
					<label for={`ie-notes-${txn.id}`}>{s.common.notes}</label>
					<input id={`ie-notes-${txn.id}`} type="text" bind:value={notes} />
				</div>
			</div>
		{:else}
			<div class="form-grid">
				<div class="field">
					<label for={`ie-acc-${txn.id}`}>{s.common.account}</label>
					<Combobox
						id={`ie-acc-${txn.id}`}
						options={accountComboboxOptions}
						value={accountId}
						noMatchesLabel={s.register.comboboxNoMatches}
						onSelect={(opt) => {
							if (opt) accountId = opt.value;
						}}
					/>
				</div>
				<div class="field">
					<label for={`ie-date-${txn.id}`}>{s.common.date}</label>
					<input id={`ie-date-${txn.id}`} type="date" bind:value={date} />
				</div>
				<div class="field">
					<span class="field-label">{s.common.direction}</span>
					<div class="segmented" role="radiogroup" aria-label={s.common.direction}>
						<label>
							<input type="radio" name={`ie-dir-${txn.id}`} value="out" bind:group={direction} />
							<span>{s.common.moneyOut}</span>
						</label>
						<label>
							<input type="radio" name={`ie-dir-${txn.id}`} value="in" bind:group={direction} />
							<span>{s.common.moneyIn}</span>
						</label>
					</div>
				</div>
				<div class="field">
					<label for={`ie-amt-${txn.id}`}>{s.common.amount}</label>
					<input id={`ie-amt-${txn.id}`} type="text" inputmode="decimal" bind:value={amount} />
				</div>
				<div class="field">
					<label for={`ie-payee-${txn.id}`}>{s.common.payee}</label>
					<Combobox
						id={`ie-payee-${txn.id}`}
						options={payeeComboboxOptions}
						value={selectedPayeeId}
						text={payee}
						creatable={true}
						clearable={true}
						noMatchesLabel={s.register.comboboxNoMatches}
						createLabel={s.register.payeeCreateOption}
						onSelect={(opt) => handlePayeeText(opt?.label ?? '')}
						onCreate={handlePayeeText}
						onTextChange={handlePayeeText}
					/>
				</div>
				{#if !isSplit}
					<div class="field">
						<label for={`ie-cat-${txn.id}`}>{s.common.category}</label>
						<Combobox
							id={`ie-cat-${txn.id}`}
							options={categoryComboboxOptions}
							value={categoryId}
							emptyLabel={s.common.uncategorized}
							noMatchesLabel={s.register.comboboxNoMatches}
							clearable={true}
							onSelect={(opt) => {
								categoryId = opt?.value ?? '';
								userPickedCategory = Boolean(categoryId);
							}}
						/>
					</div>
				{/if}
				<div class="field">
					<label for={`ie-notes-${txn.id}`}>{s.common.notes}</label>
					<input id={`ie-notes-${txn.id}`} type="text" bind:value={notes} />
				</div>
			</div>

			<div style="margin-top: 0.65rem;">
				<button type="button" class="btn btn-sm" onclick={toggleSplitMode}>
					{isSplit ? s.register.singleLineToggle : s.register.splitToggle}
				</button>
			</div>
		{/if}

		{#if !isTransfer && isSplit}
			<div style="margin-top: 0.7rem; display: flex; flex-direction: column; gap: 0.55rem;">
				<div class="scope-bar">
					<strong>{s.register.remainingUnassigned}:</strong>
					<span class="num">
						{splitRemainingFen === null ? s.common.none : formatSignedCny(splitRemainingFen)}
					</span>
				</div>
				{#each splitLines as line, idx (line.key)}
					<div class="card" style="padding: 0.7rem; background: var(--bg);">
						<div class="form-grid">
							<div class="field">
								<label for={`ie-l-amt-${line.key}`}>Line {idx + 1} {s.common.amount}</label>
								<input
									id={`ie-l-amt-${line.key}`}
									type="text"
									inputmode="decimal"
									bind:value={line.amount}
								/>
							</div>
							<div class="field">
								<label for={`ie-l-cat-${line.key}`}>{s.common.category}</label>
								<Combobox
									id={`ie-l-cat-${line.key}`}
									options={categoryComboboxOptions}
									value={line.categoryId}
									emptyLabel={s.common.uncategorized}
									noMatchesLabel={s.register.comboboxNoMatches}
									clearable={true}
									onSelect={(opt) => {
										line.categoryId = opt?.value ?? '';
									}}
								/>
							</div>
							<div class="field">
								<label for={`ie-l-memo-${line.key}`}>{s.common.memo}</label>
								<input id={`ie-l-memo-${line.key}`} type="text" bind:value={line.memo} />
							</div>
						</div>
						<div class="tag-row" style="margin-top: 0.45rem;">
							{#each tags as tg (tg.id)}
								{@const on = line.tagIds.includes(tg.id)}
								<button
									type="button"
									class={`tag-pill ${on ? 'tag-pill-selected' : 'tag-pill-muted'}`}
									onclick={() => toggleSplitLineTag(line.key, tg.id)}
								>
									{tg.name}
								</button>
							{/each}
							<input
								type="text"
								style="max-width: 170px;"
								placeholder={s.register.addTagButton}
								bind:value={line.tagDraft}
							/>
							<button
								type="button"
								class="btn btn-sm"
								onclick={() => addSplitLineDraftTag(line.key)}
							>
								{s.register.addTagButton}
							</button>
							{#if splitLines.length > 2}
								<button type="button" class="btn btn-sm" onclick={() => removeSplitLine(line.key)}>
									{s.register.removeLineButton}
								</button>
							{/if}
						</div>
					</div>
				{/each}
				<div>
					<button type="button" class="btn btn-sm" onclick={addSplitLine}>
						{s.register.addLineButton}
					</button>
				</div>
			</div>
		{:else}
			<div class="field" style="margin-top: 0.7rem;">
				<label for={`ie-tag-${txn.id}`}>{s.register.tagsLabel}</label>
				{#if selectedTagIds.length > 0 || pendingNewTags.length > 0}
					<div class="tag-row">
						{#each selectedTagIds as id (id)}
							{@const tg = allTags.find((t) => t.id === id)}
							{#if tg}
								<span class="tag-pill tag-pill-selected">
									{tg.name}
									<button type="button" onclick={() => toggleExistingTag(id)}>×</button>
								</span>
							{/if}
						{/each}
						{#each pendingNewTags as name (name)}
							<span class="tag-pill tag-pill-selected">
								{name}
								<button
									type="button"
									onclick={() => (pendingNewTags = pendingNewTags.filter((n) => n !== name))}
								>
									×
								</button>
							</span>
						{/each}
					</div>
				{/if}
				<div class="tag-input-row">
					<input
						id={`ie-tag-${txn.id}`}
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
				{#if tags.length > 0}
					<div class="tag-row">
						{#each tags as tg (tg.id)}
							{@const selected = selectedTagIds.includes(tg.id)}
							<button
								type="button"
								class={`tag-pill ${selected ? 'tag-pill-selected' : 'tag-pill-muted'}`}
								onclick={() => toggleExistingTag(tg.id)}
							>
								{tg.name}
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		<div class="actions">
			<button
				type="submit"
				class="btn btn-primary btn-sm"
				disabled={saving || (isSplit && splitRemainingFen !== 0)}
			>
				{saving
					? s.common.saving
					: isTransfer
						? s.register.updateTransferButton
						: s.register.updateButton}
			</button>
			<button type="button" class="btn btn-sm" onclick={onCancel}>{s.common.cancel}</button>
		</div>
	</form>
</div>
