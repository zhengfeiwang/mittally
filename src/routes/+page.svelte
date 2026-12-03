<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { formatCny, formatSignedCny } from '$lib/format';
	import { en } from '$lib/strings/en';
	import type { MoneyDirection, TransactionView } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let activeAccounts = $derived(data.accounts.filter((a) => !a.archived));
	let cashAccounts = $derived(activeAccounts.filter((a) => a.class === 'cash'));
	let creditAccounts = $derived(activeAccounts.filter((a) => a.class === 'credit'));

	let accountId = $state('');
	let date = $state('');
	let direction = $state<MoneyDirection>('out');
	let amount = $state('');
	let payee = $state('');
	let notes = $state('');
	let selectedTagIds = $state<string[]>([]);
	let pendingNewTags = $state<string[]>([]);
	let tagDraft = $state('');

	let saving = $state(false);
	let formError = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});
	let savedNotice = $state<string | null>(null);

	$effect(() => {
		if (!date && data.today) {
			date = data.today;
		}
		if (!accountId && activeAccounts.length > 0) {
			accountId = activeAccounts[0].id;
		}
	});

	function normalizeLocal(input: string): string {
		return input.trim().normalize('NFC').toLowerCase();
	}

	let matchingExistingTag = $derived.by(() => {
		const norm = normalizeLocal(tagDraft);
		if (!norm) return null;
		return data.tags.find((t) => normalizeLocal(t.name) === norm) ?? null;
	});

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

	async function handleSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (saving) return;

		if (tagDraft.trim()) {
			addTagFromDraft();
		}

		saving = true;
		formError = null;
		fieldErrors = {};
		savedNotice = null;

		try {
			await apiRequest<{ transaction: TransactionView }>('/api/transactions', {
				method: 'POST',
				body: {
					accountId,
					date,
					direction,
					amount,
					payee,
					notes,
					tagIds: selectedTagIds,
					newTagNames: pendingNewTags
				}
			});

			amount = '';
			payee = '';
			notes = '';
			selectedTagIds = [];
			pendingNewTags = [];
			tagDraft = '';
			savedNotice = en.register.savedNotice;
			await invalidateAll();
		} catch (err) {
			if (err instanceof ApiClientError) {
				formError = err.message;
				fieldErrors = err.fieldErrors;
			} else {
				formError = en.common.genericError;
			}
		} finally {
			saving = false;
		}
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
	<h1>{en.register.title}</h1>
</div>

<section class="card" aria-labelledby="new-entry-heading">
	<h2 id="new-entry-heading">{en.register.newEntryTitle}</h2>

	{#if activeAccounts.length === 0}
		<p class="muted">{en.register.noAccountsPrompt}</p>
		<div class="actions">
			<a class="btn btn-primary" href={resolve('/accounts')}>{en.register.goToAccounts}</a>
		</div>
	{:else}
		{#if formError}
			<div class="alert alert-error" role="alert">{formError}</div>
		{/if}
		{#if savedNotice}
			<div class="alert alert-success" role="status">{savedNotice}</div>
		{/if}

		<form onsubmit={handleSubmit} novalidate>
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
						placeholder={en.register.payeePlaceholder}
						bind:value={payee}
						aria-invalid={fieldErrors.payee ? 'true' : undefined}
					/>
					{#if fieldErrors.payee}
						<p class="field-error">{fieldErrors.payee}</p>
					{/if}
				</div>

				<div class="field">
					<label for="txn-notes">{en.common.notes}</label>
					<input
						id="txn-notes"
						type="text"
						placeholder={en.register.notesPlaceholder}
						bind:value={notes}
					/>
				</div>

				<div class="field field-full">
					<label for="txn-tag-input">{en.register.tagsLabel}</label>

					{#if selectedTagIds.length > 0 || pendingNewTags.length > 0}
						<div class="tag-row" aria-label="Selected tags">
							{#each selectedTagIds as id (id)}
								{@const tag = data.tags.find((t) => t.id === id)}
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
			</div>

			<div class="actions">
				<button type="submit" class="btn btn-primary" disabled={saving}>
					{saving ? en.common.saving : en.register.saveButton}
				</button>
			</div>
		</form>
	{/if}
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
	<h2 id="register-list-heading">{en.common.transactions}</h2>
	{#if data.transactions.length === 0}
		<p class="muted">{en.register.empty}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>{en.common.date}</th>
						<th>{en.common.account}</th>
						<th>{en.common.payee}</th>
						<th>{en.common.tags}</th>
						<th class="num">{en.common.amount}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.transactions as txn (txn.id)}
						{@const tags = uniqueTags(txn)}
						<tr>
							<td class="num">{txn.date}</td>
							<td>{txn.accountName}</td>
							<td>
								<div>
									{txn.payeeName ?? en.transactionKinds[txn.kind]}
									{#if txn.kind !== 'ordinary'}
										<span class="badge">{en.transactionKinds[txn.kind]}</span>
									{/if}
								</div>
								{#if txn.notes}
									<div class="muted">{txn.notes}</div>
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
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>
