<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { formatAccountBalance, formatCny } from '$lib/format';
	import { en } from '$lib/strings/en';
	import {
		ACCOUNT_TYPES_BY_CLASS,
		type AccountClass,
		type AccountSummary,
		type AccountType
	} from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let cashAccounts = $derived(data.accounts.filter((a) => a.class === 'cash'));
	let creditAccounts = $derived(data.accounts.filter((a) => a.class === 'credit'));

	let name = $state('');
	let accountClass = $state<AccountClass>('cash');
	let accountType = $state<AccountType>('debit_card');
	let openingDate = $state('');
	let openingBalance = $state('0.00');

	let saving = $state(false);
	let formError = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});
	let createdNotice = $state<string | null>(null);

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
		createdNotice = null;

		try {
			await apiRequest<{ account: AccountSummary }>('/api/accounts', {
				method: 'POST',
				body: {
					name,
					class: accountClass,
					type: accountType,
					openingDate,
					openingBalance
				}
			});

			name = '';
			openingBalance = '0.00';
			createdNotice = en.accounts.createdNotice;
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
</script>

<div class="page-header">
	<h1>{en.accounts.title}</h1>
</div>

<section class="card" aria-labelledby="combined-balance-heading">
	<h2 id="combined-balance-heading">{en.accounts.combinedBalance}</h2>
	<div class="stat-value num" style="font-size: 1.5rem;">{formatCny(data.combinedBalance)}</div>
	<p class="muted" style="margin: 0.35rem 0 0;">{en.accounts.combinedScopeNote}</p>
</section>

<section class="card" aria-labelledby="create-account-heading">
	<h2 id="create-account-heading">{en.accounts.createTitle}</h2>

	{#if formError}
		<div class="alert alert-error" role="alert">{formError}</div>
	{/if}
	{#if createdNotice}
		<div class="alert alert-success" role="status">{createdNotice}</div>
	{/if}

	<form onsubmit={handleSubmit} novalidate>
		<div class="form-grid">
			<div class="field">
				<label for="acc-name">{en.accounts.nameLabel}</label>
				<input
					id="acc-name"
					type="text"
					placeholder={en.accounts.namePlaceholder}
					bind:value={name}
					aria-invalid={fieldErrors.name ? 'true' : undefined}
				/>
				{#if fieldErrors.name}
					<p class="field-error">{fieldErrors.name}</p>
				{/if}
			</div>

			<div class="field">
				<span class="field-label" id="acc-class-label">{en.accounts.classLabel}</span>
				<div class="segmented" role="radiogroup" aria-labelledby="acc-class-label">
					<label>
						<input
							type="radio"
							name="accountClass"
							value="cash"
							checked={accountClass === 'cash'}
							onchange={() => handleClassChange('cash')}
						/>
						<span>{en.accountClasses.cash}</span>
					</label>
					<label>
						<input
							type="radio"
							name="accountClass"
							value="credit"
							checked={accountClass === 'credit'}
							onchange={() => handleClassChange('credit')}
						/>
						<span>{en.accountClasses.credit}</span>
					</label>
				</div>
				<p class="field-hint">{en.accountClassDescriptions[accountClass]}</p>
			</div>

			<div class="field">
				<label for="acc-type">{en.accounts.typeLabel}</label>
				<select
					id="acc-type"
					bind:value={accountType}
					aria-invalid={fieldErrors.type ? 'true' : undefined}
				>
					{#each validTypes as typeOption (typeOption)}
						<option value={typeOption}>{en.accountTypes[typeOption]}</option>
					{/each}
				</select>
				{#if fieldErrors.type}
					<p class="field-error">{fieldErrors.type}</p>
				{/if}
			</div>

			<div class="field">
				<label for="acc-opening-date">{en.accounts.openingDateLabel}</label>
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
				<label for="acc-opening-balance">{en.accounts.openingBalanceLabel}</label>
				<input
					id="acc-opening-balance"
					type="text"
					inputmode="decimal"
					bind:value={openingBalance}
					aria-invalid={fieldErrors.openingBalance ? 'true' : undefined}
				/>
				<p class="field-hint">{en.accounts.openingBalanceHint}</p>
				{#if fieldErrors.openingBalance}
					<p class="field-error">{fieldErrors.openingBalance}</p>
				{/if}
			</div>
		</div>

		<div class="actions">
			<button type="submit" class="btn btn-primary" disabled={saving}>
				{saving ? en.common.saving : en.accounts.createButton}
			</button>
		</div>
	</form>
</section>

{#if data.accounts.length === 0}
	<section class="card">
		<p class="muted">{en.accounts.empty}</p>
	</section>
{:else}
	{#each [{ key: 'cash' as const, items: cashAccounts }, { key: 'credit' as const, items: creditAccounts }] as group (group.key)}
		<section class="card" aria-labelledby={`group-${group.key}`}>
			<h2 id={`group-${group.key}`}>{en.accountClasses[group.key]}</h2>
			<p class="muted" style="margin: -0.4rem 0 0.75rem;">
				{en.accountClassDescriptions[group.key]}
			</p>
			{#if group.items.length === 0}
				<p class="muted">{en.accounts.noGroupAccounts}</p>
			{:else}
				<div class="table-wrap">
					<table>
						<thead>
							<tr>
								<th>{en.accounts.nameLabel}</th>
								<th>{en.accounts.typeLabel}</th>
								<th>{en.accounts.openingDateLabel}</th>
								<th class="num">Balance</th>
							</tr>
						</thead>
						<tbody>
							{#each group.items as acc (acc.id)}
								<tr>
									<td>
										{acc.name}
										{#if acc.archived}
											<span class="badge">{en.common.archived}</span>
										{/if}
									</td>
									<td>{en.accountTypes[acc.type]}</td>
									<td class="num">{acc.openingDate ?? en.common.none}</td>
									<td class={`num ${acc.balance < 0 ? 'negative' : ''}`}>
										{formatAccountBalance(acc.balance, acc.class)}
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
