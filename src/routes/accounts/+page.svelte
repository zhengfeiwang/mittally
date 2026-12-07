<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { ApiClientError, apiRequest } from '$lib/api';
	import {
		fenToDecimalString,
		formatAccountBalance,
		formatCny,
		formatSignedCny,
		parseFenInput
	} from '$lib/format';
	import { getStrings } from '$lib/strings';
	import {
		ACCOUNT_TYPES_BY_CLASS,
		type AccountClass,
		type AccountSummary,
		type AccountType,
		type ReconcilePreview,
		type ReconcileResult,
		type ReconciliationRecord
	} from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let s = $derived(getStrings(data.locale));

	let cashAccounts = $derived(data.accounts.filter((a) => a.class === 'cash'));
	let creditAccounts = $derived(data.accounts.filter((a) => a.class === 'credit'));

	let name = $state('');
	let accountClass = $state<AccountClass>('cash');
	let accountType = $state<AccountType>('debit_card');
	let notes = $state('');
	let openingDate = $state('');
	let openingBalance = $state('0.00');

	let saving = $state(false);
	let formError = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});
	let notice = $state<string | null>(null);

	let renamingId = $state<string | null>(null);
	let renameValue = $state('');
	let editNotesValue = $state('');
	let editBalanceValue = $state('');

	let createExpanded = $state<boolean | null>(null);
	let isCreateOpen = $derived(createExpanded ?? data.accounts.length === 0);

	let editingOpeningId = $state<string | null>(null);
	let editOpeningDate = $state('');
	let editOpeningBalance = $state('0.00');

	// Reconcile flow state (REC-01..07)
	let reconcilePreview = $state<ReconcilePreview | null>(null);
	let reconcileHistory = $state<ReconciliationRecord[]>([]);
	let reconcileEnteringActual = $state(false);
	let reconcileActualInput = $state('');

	let reconcileDiffFen = $derived.by(() => {
		if (!reconcilePreview) return null;
		const parsed = parseFenInput(reconcileActualInput);
		if (parsed === null) return null;
		return parsed - reconcilePreview.clearedBalance;
	});

	let validTypes = $derived(ACCOUNT_TYPES_BY_CLASS[accountClass]);

	$effect(() => {
		if (!openingDate && data.today) {
			openingDate = data.today;
		}
	});

	function handleClassChange(nextClass: AccountClass): void {
		accountClass = nextClass;
		if (!ACCOUNT_TYPES_BY_CLASS[nextClass].includes(accountType)) {
			accountType = ACCOUNT_TYPES_BY_CLASS[nextClass][0];
		}
	}

	async function handleSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (saving) return;

		saving = true;
		formError = null;
		fieldErrors = {};
		notice = null;

		try {
			await apiRequest<{ account: AccountSummary }>('/api/accounts', {
				method: 'POST',
				body: {
					name,
					class: accountClass,
					type: accountType,
					notes,
					openingDate,
					openingBalance
				}
			});

			name = '';
			notes = '';
			openingBalance = '0.00';
			notice = s.accounts.createdNotice;
			await invalidateAll();
		} catch (err) {
			if (err instanceof ApiClientError) {
				formError = err.message;
				fieldErrors = err.fieldErrors;
			} else {
				formError = s.common.genericError;
			}
		} finally {
			saving = false;
		}
	}

	async function commitRename(acc: AccountSummary): Promise<void> {
		saving = true;
		formError = null;
		notice = null;
		try {
			await apiRequest(`/api/accounts/${acc.id}`, {
				method: 'PATCH',
				body: { name: renameValue, notes: editNotesValue }
			});

			let adjustmentAmount: number | null = null;
			if (!acc.archived) {
				const parsedTarget = parseFenInput(editBalanceValue);
				if (parsedTarget === null) {
					formError = 'Invalid balance amount';
					return;
				}
				if (parsedTarget !== acc.balance) {
					const res = await apiRequest<{
						adjustment: { amount: number } | null;
						account: AccountSummary;
					}>(`/api/accounts/${acc.id}/adjust-balance`, {
						method: 'POST',
						body: { targetBalance: editBalanceValue }
					});
					adjustmentAmount = res.adjustment?.amount ?? null;
				}
			}

			renamingId = null;
			notice =
				adjustmentAmount !== null
					? s.accounts.adjustedNotice(formatSignedCny(adjustmentAmount))
					: s.accounts.updatedNotice;
			await invalidateAll();
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			saving = false;
		}
	}

	function startEditOpening(acc: AccountSummary): void {
		editingOpeningId = acc.id;
		editOpeningDate = acc.openingDate ?? data.today;
		editOpeningBalance = fenToDecimalString(acc.openingBalance);
		renamingId = null;
		formError = null;
	}

	async function commitOpening(id: string): Promise<void> {
		saving = true;
		formError = null;
		notice = null;
		try {
			await apiRequest(`/api/accounts/${id}/opening-balance`, {
				method: 'PUT',
				body: { openingDate: editOpeningDate, openingBalance: editOpeningBalance }
			});
			editingOpeningId = null;
			notice = 'Opening balance updated.';
			await invalidateAll();
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			saving = false;
		}
	}

	async function toggleArchive(acc: AccountSummary): Promise<void> {
		if (
			!acc.archived &&
			acc.balance !== 0 &&
			!confirm(
				`"${acc.name}" has a nonzero balance (${formatAccountBalance(acc.balance, acc.class)}). Archiving hides it from new entries without zeroing the balance. Continue?`
			)
		) {
			return;
		}
		saving = true;
		formError = null;
		notice = null;
		try {
			const res = await apiRequest<{ account: AccountSummary; warning?: string }>(
				`/api/accounts/${acc.id}/${acc.archived ? 'restore' : 'archive'}`,
				{ method: 'POST' }
			);
			notice = res.warning ?? (acc.archived ? 'Account restored.' : 'Account archived.');
			await invalidateAll();
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			saving = false;
		}
	}

	async function removeAccount(acc: AccountSummary): Promise<void> {
		if (!confirm(`Delete account "${acc.name}"?`)) return;
		saving = true;
		formError = null;
		notice = null;
		try {
			await apiRequest(`/api/accounts/${acc.id}`, { method: 'DELETE' });
			await invalidateAll();
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			saving = false;
		}
	}

	async function openReconcile(acc: AccountSummary): Promise<void> {
		saving = true;
		formError = null;
		notice = null;
		reconcileEnteringActual = false;
		try {
			const [preview, hist] = await Promise.all([
				apiRequest<ReconcilePreview>(`/api/accounts/${acc.id}/reconcile/preview`),
				apiRequest<{ reconciliations: ReconciliationRecord[] }>(
					`/api/accounts/${acc.id}/reconciliations`
				)
			]);
			reconcilePreview = preview;
			reconcileHistory = hist.reconciliations;
			reconcileActualInput = fenToDecimalString(preview.clearedBalance);
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			saving = false;
		}
	}

	async function handleClearThroughToday(): Promise<void> {
		if (!reconcilePreview || saving) return;
		saving = true;
		formError = null;
		try {
			const res = await apiRequest<{ clearedCount: number; preview: ReconcilePreview }>(
				`/api/accounts/${reconcilePreview.account.id}/clear-through-today`,
				{ method: 'POST' }
			);
			reconcilePreview = res.preview;
			reconcileActualInput = fenToDecimalString(res.preview.clearedBalance);
			notice = `Marked ${res.clearedCount} entries through today as cleared.`;
			await invalidateAll();
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			saving = false;
		}
	}

	async function submitReconcile(createAdjustment: boolean): Promise<void> {
		if (!reconcilePreview || saving) return;
		saving = true;
		formError = null;
		notice = null;
		try {
			const actualBalance = createAdjustment
				? reconcileActualInput
				: fenToDecimalString(reconcilePreview.clearedBalance);
			const res = await apiRequest<ReconcileResult>(
				`/api/accounts/${reconcilePreview.account.id}/reconcile`,
				{
					method: 'POST',
					body: { actualBalance, createAdjustment }
				}
			);
			notice = res.adjustment
				? `${s.reconcile.doneNotice} Posted adjustment of ${formatSignedCny(res.adjustment.amount)}.`
				: `${s.reconcile.doneNotice} Marked ${res.reconciledCount} cleared entries as reconciled.`;
			reconcilePreview = null;
			reconcileEnteringActual = false;
			await invalidateAll();
		} catch (err) {
			formError = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			saving = false;
		}
	}
</script>

<div class="page-header">
	<h1>{s.accounts.title}</h1>
	<button
		type="button"
		class={isCreateOpen ? 'btn' : 'btn btn-primary'}
		aria-expanded={isCreateOpen}
		onclick={() => (createExpanded = !isCreateOpen)}
	>
		{isCreateOpen ? s.common.cancel : `+ ${s.accounts.createTitle}`}
	</button>
</div>

{#if formError}
	<div class="alert alert-error" role="alert">{formError}</div>
{/if}
{#if notice}
	<div class="alert alert-success" role="status">{notice}</div>
{/if}

<section class="card" aria-labelledby="combined-balance-heading">
	<h2 id="combined-balance-heading">{s.accounts.combinedBalance}</h2>
	<div class="stat-value num" style="font-size: 1.5rem;">{formatCny(data.combinedBalance)}</div>
	<p class="muted" style="margin: 0.35rem 0 0;">{s.accounts.combinedScopeNote}</p>
</section>

{#if isCreateOpen}
	<section class="card" aria-labelledby="create-account-heading">
		<h2 id="create-account-heading">{s.accounts.createTitle}</h2>

		<form onsubmit={handleSubmit} novalidate>
			<div class="form-grid">
				<div class="field">
					<label for="acc-name">{s.accounts.nameLabel}</label>
					<input
						id="acc-name"
						type="text"
						placeholder={s.accounts.namePlaceholder}
						bind:value={name}
						aria-invalid={fieldErrors.name ? 'true' : undefined}
					/>
					{#if fieldErrors.name}
						<p class="field-error">{fieldErrors.name}</p>
					{/if}
				</div>

				<div class="field">
					<span class="field-label" id="acc-class-label">{s.accounts.classLabel}</span>
					<div class="segmented" role="radiogroup" aria-labelledby="acc-class-label">
						<label>
							<input
								type="radio"
								name="accountClass"
								value="cash"
								checked={accountClass === 'cash'}
								onchange={() => handleClassChange('cash')}
							/>
							<span>{s.accountClasses.cash}</span>
						</label>
						<label>
							<input
								type="radio"
								name="accountClass"
								value="credit"
								checked={accountClass === 'credit'}
								onchange={() => handleClassChange('credit')}
							/>
							<span>{s.accountClasses.credit}</span>
						</label>
					</div>
					<p class="field-hint">{s.accountClassDescriptions[accountClass]}</p>
				</div>

				<div class="field">
					<label for="acc-type">{s.accounts.typeLabel}</label>
					<select
						id="acc-type"
						bind:value={accountType}
						aria-invalid={fieldErrors.type ? 'true' : undefined}
					>
						{#each validTypes as typeOption (typeOption)}
							<option value={typeOption}>{s.accountTypes[typeOption]}</option>
						{/each}
					</select>
					{#if fieldErrors.type}
						<p class="field-error">{fieldErrors.type}</p>
					{/if}
				</div>

				<div class="field">
					<label for="acc-opening-date">{s.accounts.openingDateLabel}</label>
					<input
						id="acc-opening-date"
						type="date"
						bind:value={openingDate}
						aria-invalid={fieldErrors.openingDate ? 'true' : undefined}
					/>
					{#if fieldErrors.openingDate}
						<p class="field-error">{fieldErrors.openingDate}</p>
					{/if}
				</div>

				<div class="field">
					<label for="acc-opening-balance">{s.accounts.openingBalanceLabel}</label>
					<input
						id="acc-opening-balance"
						type="text"
						inputmode="decimal"
						bind:value={openingBalance}
						aria-invalid={fieldErrors.openingBalance ? 'true' : undefined}
					/>
					<p class="field-hint">{s.accounts.openingBalanceHint}</p>
					{#if fieldErrors.openingBalance}
						<p class="field-error">{fieldErrors.openingBalance}</p>
					{/if}
				</div>

				<div class="field field-full">
					<label for="acc-notes">{s.common.notes}</label>
					<input
						id="acc-notes"
						type="text"
						placeholder={s.accounts.notesPlaceholder}
						bind:value={notes}
					/>
				</div>
			</div>

			<div class="actions">
				<button type="submit" class="btn btn-primary" disabled={saving}>
					{saving ? s.common.saving : s.accounts.createButton}
				</button>
			</div>
		</form>
	</section>
{/if}

{#if reconcilePreview}
	<section class="card" aria-labelledby="reconcile-heading" style="border-color: var(--accent);">
		<h2 id="reconcile-heading">
			{s.reconcile.button}: {reconcilePreview.account.name}
		</h2>
		<p style="font-size: 1.05rem; font-weight: 600; margin: 0 0 0.5rem;">
			{s.reconcile.question(
				formatAccountBalance(
					reconcilePreview.clearedBalance,
					reconcilePreview.account.class,
					s.common.owedPrefix
				)
			)}
		</p>
		<p class="muted" style="margin: 0 0 0.75rem;">
			{reconcilePreview.clearedCount} cleared · {reconcilePreview.unclearedCount} uncleared
		</p>

		{#if reconcilePreview.unclearedCount > 0}
			<div style="margin-bottom: 0.75rem;">
				<button
					type="button"
					class="btn btn-sm"
					disabled={saving}
					onclick={handleClearThroughToday}
				>
					{s.reconcile.clearThroughToday}
				</button>
			</div>
		{/if}

		{#if !reconcileEnteringActual}
			<div class="actions" style="margin-top: 0;">
				<button
					type="button"
					class="btn btn-primary"
					disabled={saving}
					onclick={() => submitReconcile(false)}
				>
					{s.reconcile.yesButton}
				</button>
				<button
					type="button"
					class="btn"
					disabled={saving}
					onclick={() => (reconcileEnteringActual = true)}
				>
					{s.reconcile.noButton}
				</button>
				<button type="button" class="btn" onclick={() => (reconcilePreview = null)}>
					{s.common.cancel}
				</button>
			</div>
		{:else}
			<div class="form-grid">
				<div class="field">
					<label for="rec-actual">{s.reconcile.actualBalanceLabel}</label>
					<input
						id="rec-actual"
						type="text"
						inputmode="decimal"
						bind:value={reconcileActualInput}
					/>
				</div>
				<div class="field">
					<span class="field-label">{s.reconcile.differenceLabel}</span>
					<div class="stat-value num">
						{reconcileDiffFen === null ? s.common.none : formatSignedCny(reconcileDiffFen)}
					</div>
				</div>
			</div>
			<div class="actions">
				<button
					type="button"
					class="btn btn-primary"
					disabled={saving || reconcileDiffFen === null}
					onclick={() => submitReconcile(reconcileDiffFen !== 0)}
				>
					{reconcileDiffFen === 0 ? s.reconcile.yesButton : s.reconcile.createAdjustmentButton}
				</button>
				<button type="button" class="btn" onclick={() => (reconcileEnteringActual = false)}>
					{s.common.cancel}
				</button>
			</div>
		{/if}

		{#if reconcileHistory.length > 0}
			<div style="margin-top: 1rem;">
				<h3 style="margin: 0 0 0.4rem; font-size: 0.95rem;">{s.reconcile.historyTitle}</h3>
				<table>
					<thead>
						<tr>
							<th>{s.common.date}</th>
							<th class="num">{s.reconcile.confirmedBalance}</th>
							<th class="num">{s.reconcile.adjustment}</th>
						</tr>
					</thead>
					<tbody>
						{#each reconcileHistory.slice(0, 5) as rec (rec.id)}
							<tr>
								<td class="num">{rec.date}</td>
								<td class="num">{formatCny(rec.confirmedBalance)}</td>
								<td class="num">
									{rec.adjustmentAmount !== null
										? formatSignedCny(rec.adjustmentAmount)
										: s.common.none}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
{/if}

{#if data.accounts.length === 0}
	<section class="card">
		<p class="muted">{s.accounts.empty}</p>
	</section>
{:else}
	{#each [{ key: 'cash' as const, items: cashAccounts }, { key: 'credit' as const, items: creditAccounts }] as group (group.key)}
		<section class="card" aria-labelledby={`group-${group.key}`}>
			<h2 id={`group-${group.key}`}>{s.accountClasses[group.key]}</h2>
			<p class="muted" style="margin: -0.4rem 0 0.75rem;">
				{s.accountClassDescriptions[group.key]}
			</p>
			{#if group.items.length === 0}
				<p class="muted">{s.accounts.noGroupAccounts}</p>
			{:else}
				<div class="table-wrap">
					<table>
						<thead>
							<tr>
								<th>{s.accounts.nameLabel}</th>
								<th>{s.accounts.typeLabel}</th>
								<th>{s.accounts.openingDateLabel}</th>
								<th class="num">{s.reconcile.clearedBalance}</th>
								<th class="num">{s.common.balance}</th>
								<th>{s.common.actions}</th>
							</tr>
						</thead>
						<tbody>
							{#each group.items as acc (acc.id)}
								<tr>
									<td>
										{#if renamingId === acc.id}
											{@const parsedEditBalance = parseFenInput(editBalanceValue)}
											{@const editBalanceDiff =
												!acc.archived && parsedEditBalance !== null
													? parsedEditBalance - acc.balance
													: 0}
											<div style="display: flex; flex-direction: column; gap: 0.4rem;">
												<input type="text" aria-label="New account name" bind:value={renameValue} />
												<input
													type="text"
													aria-label={s.common.notes}
													placeholder={s.accounts.notesPlaceholder}
													bind:value={editNotesValue}
												/>
												{#if !acc.archived}
													<div class="field" style="gap: 0.2rem;">
														<label
															for={`edit-bal-${acc.id}`}
															style="font-size: 0.78rem; color: var(--text-muted);"
															>{s.accounts.currentBalanceLabel}</label
														>
														<input
															id={`edit-bal-${acc.id}`}
															type="text"
															inputmode="decimal"
															bind:value={editBalanceValue}
														/>
														{#if editBalanceDiff !== 0}
															<p class="field-hint">
																{s.accounts.balanceAdjustmentHint(formatSignedCny(editBalanceDiff))}
															</p>
														{/if}
													</div>
												{/if}
												<div class="tag-row">
													<button
														type="button"
														class="btn btn-primary btn-sm"
														disabled={saving}
														onclick={() => commitRename(acc)}
													>
														{s.common.save}
													</button>
													<button
														type="button"
														class="btn btn-sm"
														onclick={() => (renamingId = null)}
													>
														{s.common.cancel}
													</button>
												</div>
											</div>
										{:else}
											<div>
												{acc.name}
												{#if acc.archived}
													<span class="badge">{s.common.archived}</span>
												{/if}
											</div>
											{#if acc.notes}
												<div class="muted">{acc.notes}</div>
											{/if}
										{/if}

										{#if editingOpeningId === acc.id}
											<div class="form-grid" style="margin-top: 0.5rem;">
												<input type="date" aria-label="Opening date" bind:value={editOpeningDate} />
												<input
													type="text"
													inputmode="decimal"
													aria-label="Opening balance"
													bind:value={editOpeningBalance}
												/>
												<div class="tag-row">
													<button
														type="button"
														class="btn btn-primary btn-sm"
														disabled={saving}
														onclick={() => commitOpening(acc.id)}
													>
														{s.common.save}
													</button>
													<button
														type="button"
														class="btn btn-sm"
														onclick={() => (editingOpeningId = null)}
													>
														{s.common.cancel}
													</button>
												</div>
											</div>
										{/if}
									</td>
									<td>{s.accountTypes[acc.type]}</td>
									<td class="num">{acc.openingDate ?? s.common.none}</td>
									<td class="num">
										{formatAccountBalance(acc.clearedBalance, acc.class, s.common.owedPrefix)}
									</td>
									<td class={`num ${acc.balance < 0 ? 'negative' : ''}`}>
										{formatAccountBalance(acc.balance, acc.class, s.common.owedPrefix)}
									</td>
									<td>
										<div class="tag-row">
											{#if !acc.archived}
												<button
													type="button"
													class="btn btn-primary btn-sm"
													disabled={saving}
													onclick={() => openReconcile(acc)}
												>
													{s.reconcile.button}
												</button>
											{/if}
											<button
												type="button"
												class="btn btn-sm"
												disabled={saving}
												onclick={() => {
													renamingId = acc.id;
													renameValue = acc.name;
													editNotesValue = acc.notes ?? '';
													editBalanceValue = fenToDecimalString(acc.balance);
													editingOpeningId = null;
												}}
											>
												{s.common.edit}
											</button>
											{#if !acc.archived}
												<button
													type="button"
													class="btn btn-sm"
													disabled={saving}
													onclick={() => startEditOpening(acc)}
												>
													{s.accounts.editOpeningButton}
												</button>
											{/if}
											<button
												type="button"
												class="btn btn-sm"
												disabled={saving}
												onclick={() => toggleArchive(acc)}
											>
												{acc.archived ? s.common.restore : s.common.archive}
											</button>
											<button
												type="button"
												class="btn btn-sm"
												disabled={saving}
												onclick={() => removeAccount(acc)}
											>
												{s.common.delete}
											</button>
										</div>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	{/each}
{/if}
