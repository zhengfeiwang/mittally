<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatAccountLabel, formatCny, formatSignedCny } from '$lib/format';
	import { getStrings } from '$lib/strings';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let s = $derived(getStrings(data.locale));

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
			<table>
				<thead>
					<tr>
						<th>{s.common.date}</th>
						<th>{s.common.account}</th>
						<th>{s.common.payee}</th>
						<th class="num">{s.common.amount}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.transactions as txn (txn.id)}
						<tr>
							<td class="num">{txn.date}</td>
							<td>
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
							<td>
								<div>
									{txn.payeeName ?? s.transactionKinds[txn.kind]}
									{#if txn.kind !== 'ordinary'}
										<span class="badge">{s.transactionKinds[txn.kind]}</span>
									{/if}
								</div>
								{#if txn.notes}
									<div class="muted">{txn.notes}</div>
								{/if}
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
