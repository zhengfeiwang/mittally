<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { formatCny, formatSignedCny } from '$lib/format';
	import { en } from '$lib/strings/en';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let fAccountId = $state('');
	let fDateFrom = $state('');
	let fDateTo = $state('');
	let fTagIds = $state<string[]>([]);
	let fTagMode = $state<'any' | 'all'>('any');
	let fUntagged = $state(false);

	$effect(() => {
		fAccountId = data.filters.accountId;
		fDateFrom = data.filters.dateFrom;
		fDateTo = data.filters.dateTo;
		fTagIds = [...data.filters.tagIds];
		fTagMode = data.filters.tagMode;
		fUntagged = data.filters.untagged;
	});

	function buildQuery(pairs: [string, string][]): string {
		return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
	}

	function navigateWith(overrides?: {
		dateFrom?: string;
		dateTo?: string;
		allDates?: boolean;
	}): void {
		const pairs: [string, string][] = [];
		const df = overrides?.allDates ? '' : (overrides?.dateFrom ?? fDateFrom);
		const dt = overrides?.allDates ? '' : (overrides?.dateTo ?? fDateTo);
		if (overrides?.allDates) {
			pairs.push(['allDates', 'true']);
		} else {
			if (df) pairs.push(['dateFrom', df]);
			if (dt) pairs.push(['dateTo', dt]);
		}
		if (fAccountId) pairs.push(['accountId', fAccountId]);
		if (fUntagged) {
			pairs.push(['untagged', 'true']);
		} else {
			for (const tid of fTagIds) pairs.push(['tagId', tid]);
			if (fTagIds.length > 0 && fTagMode === 'all') pairs.push(['tagMode', 'all']);
		}
		const qs = buildQuery(pairs);
		const target = qs ? `${resolve('/reports')}?${qs}` : resolve('/reports');
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		void goto(target);
	}

	function applySubmit(event: SubmitEvent): void {
		event.preventDefault();
		navigateWith();
	}

	function pad2(n: number): string {
		return String(n).padStart(2, '0');
	}

	function lastDayOfMonth(year: number, month: number): number {
		return new Date(Date.UTC(year, month, 0)).getUTCDate();
	}

	function presetThisMonth(): void {
		const today = data.today;
		navigateWith({ dateFrom: `${today.slice(0, 7)}-01`, dateTo: today });
	}

	function presetLastMonth(): void {
		const [y, m] = data.today.split('-').map(Number);
		const prevY = m === 1 ? y - 1 : y;
		const prevM = m === 1 ? 12 : m - 1;
		const ym = `${prevY}-${pad2(prevM)}`;
		navigateWith({ dateFrom: `${ym}-01`, dateTo: `${ym}-${pad2(lastDayOfMonth(prevY, prevM))}` });
	}

	function presetThisYear(): void {
		const y = data.today.slice(0, 4);
		navigateWith({ dateFrom: `${y}-01-01`, dateTo: data.today });
	}

	function presetLast30Days(): void {
		const [y, m, d] = data.today.split('-').map(Number);
		const dt = new Date(Date.UTC(y, m - 1, d - 29));
		const from = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
		navigateWith({ dateFrom: from, dateTo: data.today });
	}

	function toggleFilterTag(id: string): void {
		fUntagged = false;
		fTagIds = fTagIds.includes(id) ? fTagIds.filter((x) => x !== id) : [...fTagIds, id];
	}

	function drilldownHref(extra: {
		dateFrom?: string;
		dateTo?: string;
		categoryId?: string;
		tagId?: string;
	}): string {
		const pairs: [string, string][] = [];
		const df = extra.dateFrom ?? data.filters.dateFrom;
		const dt = extra.dateTo ?? data.filters.dateTo;
		if (df) pairs.push(['dateFrom', df]);
		if (dt) pairs.push(['dateTo', dt]);
		if (data.filters.accountId) pairs.push(['accountId', data.filters.accountId]);
		if (extra.categoryId) pairs.push(['categoryId', extra.categoryId]);

		if (extra.tagId) {
			pairs.push(['tagId', extra.tagId]);
		} else if (data.filters.untagged) {
			pairs.push(['untagged', 'true']);
		} else {
			for (const tid of data.filters.tagIds) pairs.push(['tagId', tid]);
			if (data.filters.tagIds.length > 0 && data.filters.tagMode === 'all') {
				pairs.push(['tagMode', 'all']);
			}
		}
		const qs = buildQuery(pairs);
		return qs ? `${resolve('/')}?${qs}` : resolve('/');
	}

	function monthRange(ym: string): { dateFrom: string; dateTo: string } {
		const [y, m] = ym.split('-').map(Number);
		return {
			dateFrom: `${ym}-01`,
			dateTo: `${ym}-${pad2(lastDayOfMonth(y, m))}`
		};
	}
</script>

<div class="page-header">
	<h1>{en.reports.title}</h1>
	<div class="scope-bar">
		<span class="badge">
			{data.filters.dateFrom || data.filters.dateTo
				? `${data.filters.dateFrom || '…'} – ${data.filters.dateTo || '…'}`
				: en.common.allDates}
		</span>
	</div>
</div>

<!-- Filter & Date Presets -->
<section class="card" aria-labelledby="report-filters-heading">
	<h2 id="report-filters-heading">{en.register.filtersHeading}</h2>
	<div class="tag-row" style="margin-bottom: 0.75rem;">
		<button type="button" class="btn btn-sm" onclick={presetThisMonth}>
			{en.reports.presets.thisMonth}
		</button>
		<button type="button" class="btn btn-sm" onclick={presetLastMonth}>
			{en.reports.presets.lastMonth}
		</button>
		<button type="button" class="btn btn-sm" onclick={presetThisYear}>
			{en.reports.presets.thisYear}
		</button>
		<button type="button" class="btn btn-sm" onclick={presetLast30Days}>
			{en.reports.presets.last30Days}
		</button>
		<button type="button" class="btn btn-sm" onclick={() => navigateWith({ allDates: true })}>
			{en.reports.presets.allDates}
		</button>
	</div>

	<form onsubmit={applySubmit}>
		<div class="form-grid">
			<div class="field">
				<label for="r-from">{en.common.fromDate}</label>
				<input id="r-from" type="date" bind:value={fDateFrom} />
			</div>
			<div class="field">
				<label for="r-to">{en.common.toDate}</label>
				<input id="r-to" type="date" bind:value={fDateTo} />
			</div>
			<div class="field">
				<label for="r-account">{en.common.account}</label>
				<select id="r-account" bind:value={fAccountId}>
					<option value="">{en.common.allAccounts}</option>
					{#each data.accounts as acc (acc.id)}
						<option value={acc.id}>{acc.name}</option>
					{/each}
				</select>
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
							name="rTagMode"
							value="any"
							disabled={fUntagged}
							bind:group={fTagMode}
						/>
						<span>{en.register.tagModeAny}</span>
					</label>
					<label style="display: inline-flex; gap: 0.35rem; align-items: center; font-weight: 500;">
						<input
							type="radio"
							name="rTagMode"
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
			<a class="btn btn-sm" href={resolve('/reports')}>{en.common.reset}</a>
		</div>
	</form>
</section>

<!-- Overview -->
<section class="card" aria-labelledby="overview-heading">
	<h2 id="overview-heading">{en.reports.overviewHeading}</h2>
	<div class="summary-grid">
		<div class="stat">
			<div class="stat-label">{en.accounts.combinedBalance}</div>
			<div class="stat-value num" data-testid="report-combined-balance">
				{formatCny(data.overview.combinedBalance)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{en.common.moneyOut}</div>
			<div class="stat-value num" data-testid="report-money-out">
				{formatCny(data.overview.activity.moneyOut)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{en.common.moneyIn}</div>
			<div class="stat-value num" data-testid="report-money-in">
				{formatCny(data.overview.activity.moneyIn)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{en.common.signedNet}</div>
			<div
				class={`stat-value num ${data.overview.activity.net > 0 ? 'positive' : data.overview.activity.net < 0 ? 'negative' : ''}`}
				data-testid="report-net"
			>
				{formatSignedCny(data.overview.activity.net)}
			</div>
		</div>
		<div class="stat">
			<div class="stat-label">{en.reports.adjustmentsLabel}</div>
			<div class="stat-value num" data-testid="report-adjustments">
				{formatSignedCny(data.overview.adjustmentsTotal)}
			</div>
			<div class="muted">{data.overview.adjustmentsCount} entries</div>
		</div>
	</div>
	<p class="muted" style="margin: 0.65rem 0 0;">{en.reports.exclusionNote}</p>
</section>

<!-- Monthly Activity -->
<section class="card" aria-labelledby="monthly-heading">
	<h2 id="monthly-heading">{en.reports.monthlyHeading}</h2>
	{#if data.monthly.rows.length === 0}
		<p class="muted">{en.reports.empty}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>Month</th>
						<th class="num">{en.common.lines} / {en.common.transactions}</th>
						<th class="num">{en.common.moneyOut}</th>
						<th class="num">{en.common.moneyIn}</th>
						<th class="num">{en.common.signedNet}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.monthly.rows as row (row.month)}
						{@const range = monthRange(row.month)}
						<tr>
							<td>
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
								<a href={drilldownHref(range)}>{row.month}</a>
							</td>
							<td class="num">{row.summary.count} / {row.summary.transactionCount}</td>
							<td class="num">{formatCny(row.summary.moneyOut)}</td>
							<td class="num">{formatCny(row.summary.moneyIn)}</td>
							<td
								class={`num ${row.summary.net > 0 ? 'positive' : row.summary.net < 0 ? 'negative' : ''}`}
							>
								{formatSignedCny(row.summary.net)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<!-- Category Summary -->
<section class="card" aria-labelledby="category-report-heading">
	<h2 id="category-report-heading">{en.reports.categoryHeading}</h2>
	{#if data.categories.rows.length === 0}
		<p class="muted">{en.reports.empty}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>{en.common.category}</th>
						<th class="num">{en.common.lines} / {en.common.transactions}</th>
						<th class="num">{en.common.moneyOut}</th>
						<th class="num">{en.common.moneyIn}</th>
						<th class="num">{en.common.signedNet}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.categories.rows as row (row.categoryId ?? 'uncategorized')}
						<tr>
							<td>
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
								<a href={drilldownHref({ categoryId: row.categoryId ?? 'uncategorized' })}>
									{row.categoryName}
								</a>
								{#if row.archived}
									<span class="badge">{en.common.archived}</span>
								{/if}
							</td>
							<td class="num">{row.summary.count} / {row.summary.transactionCount}</td>
							<td class="num">{formatCny(row.summary.moneyOut)}</td>
							<td class="num">{formatCny(row.summary.moneyIn)}</td>
							<td
								class={`num ${row.summary.net > 0 ? 'positive' : row.summary.net < 0 ? 'negative' : ''}`}
							>
								{formatSignedCny(row.summary.net)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<!-- Tag Summary -->
<section class="card" aria-labelledby="tag-report-heading">
	<h2 id="tag-report-heading">{en.reports.tagHeading}</h2>
	<p class="muted" style="margin: -0.35rem 0 0.75rem;">{en.reports.tagOverlapNote}</p>
	{#if data.tags.rows.length === 0}
		<p class="muted">{en.reports.empty}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>{en.tags.nameLabel}</th>
						<th class="num">{en.common.lines} / {en.common.transactions}</th>
						<th class="num">{en.common.moneyOut}</th>
						<th class="num">{en.common.moneyIn}</th>
						<th class="num">{en.common.signedNet}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.tags.rows as row (row.tagId)}
						<tr>
							<td>
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
								<a href={drilldownHref({ tagId: row.tagId })}>{row.tagName}</a>
								{#if row.archived}
									<span class="badge">{en.common.archived}</span>
								{/if}
							</td>
							<td class="num">{row.summary.count} / {row.summary.transactionCount}</td>
							<td class="num">{formatCny(row.summary.moneyOut)}</td>
							<td class="num">{formatCny(row.summary.moneyIn)}</td>
							<td
								class={`num ${row.summary.net > 0 ? 'positive' : row.summary.net < 0 ? 'negative' : ''}`}
							>
								{formatSignedCny(row.summary.net)}
							</td>
						</tr>
					{/each}
					<tr style="font-weight: 700; background: var(--surface-muted);">
						<td>{en.reports.combinedTagTotal}</td>
						<td class="num">
							{data.tags.combinedSummary.count} / {data.tags.combinedSummary.transactionCount}
						</td>
						<td class="num">{formatCny(data.tags.combinedSummary.moneyOut)}</td>
						<td class="num">{formatCny(data.tags.combinedSummary.moneyIn)}</td>
						<td class="num">{formatSignedCny(data.tags.combinedSummary.net)}</td>
					</tr>
				</tbody>
			</table>
		</div>
	{/if}
</section>
