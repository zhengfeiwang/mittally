<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { fenToDecimalString, formatAccountLabel, formatCny, formatSignedCny } from '$lib/format';
	import { getStrings } from '$lib/strings';
	import type {
		MoneyDirection,
		ScheduleFrequency,
		ScheduleKind,
		ScheduleOccurrence,
		ScheduleView,
		WorkingDayRule
	} from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let s = $derived(getStrings(data.locale));

	// Create schedule form
	let kind = $state<ScheduleKind>('ordinary');
	let accountId = $state('');
	let toAccountId = $state('');
	let direction = $state<MoneyDirection>('out');
	let amount = $state('');
	let payee = $state('');
	let categoryId = $state('');
	let notes = $state('');
	let selectedTagIds = $state<string[]>([]);
	let frequency = $state<ScheduleFrequency>('monthly');
	let interval = $state('1');
	let anchorDate = $state('');
	let endDate = $state('');
	let endAfterCount = $state('');
	let workingDayRule = $state<WorkingDayRule>('none');

	let busy = $state(false);
	let errorMsg = $state<string | null>(null);
	let noticeMsg = $state<string | null>(null);

	// Inline Edit & approve state
	let editingOccKey = $state<string | null>(null);
	let overrideDate = $state('');
	let overrideAmount = $state('');
	let overrideNotes = $state('');

	$effect(() => {
		if (!anchorDate && data.today) anchorDate = data.today;
		if (!accountId && data.accounts.length > 0) accountId = data.accounts[0].id;
		if (!toAccountId && data.accounts.length > 1) toAccountId = data.accounts[1].id;
	});

	function occKey(occ: ScheduleOccurrence): string {
		return `${occ.scheduleId}:${occ.occurrenceIndex}`;
	}

	function toggleTag(id: string): void {
		selectedTagIds = selectedTagIds.includes(id)
			? selectedTagIds.filter((x) => x !== id)
			: [...selectedTagIds, id];
	}

	async function handleCreate(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		errorMsg = null;
		noticeMsg = null;
		try {
			await apiRequest('/api/schedules', {
				method: 'POST',
				body: {
					kind,
					accountId,
					toAccountId: kind === 'transfer' ? toAccountId : null,
					direction,
					amount,
					payee: kind === 'ordinary' ? payee : undefined,
					categoryId: kind === 'ordinary' ? categoryId || null : null,
					notes,
					tagIds: selectedTagIds,
					frequency,
					interval: Number(interval) || 1,
					anchorDate,
					endDate: endDate || null,
					endAfterCount: endAfterCount ? Number(endAfterCount) : null,
					workingDayRule
				}
			});
			amount = '';
			payee = '';
			notes = '';
			selectedTagIds = [];
			endDate = '';
			endAfterCount = '';
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	function startEditApprove(occ: ScheduleOccurrence): void {
		editingOccKey = occKey(occ);
		overrideDate = occ.effectiveDate;
		overrideAmount = fenToDecimalString(Math.abs(occ.amount));
		overrideNotes = occ.notes ?? '';
		errorMsg = null;
	}

	async function approve(occ: ScheduleOccurrence, withOverrides = false): Promise<void> {
		if (busy) return;
		busy = true;
		errorMsg = null;
		noticeMsg = null;
		try {
			await apiRequest(`/api/schedules/${occ.scheduleId}/approve`, {
				method: 'POST',
				headers: { 'Idempotency-Key': `approve-${occ.scheduleId}-${occ.occurrenceIndex}` },
				body: withOverrides
					? {
							occurrenceIndex: occ.occurrenceIndex,
							date: overrideDate,
							amount: overrideAmount,
							notes: overrideNotes
						}
					: { occurrenceIndex: occ.occurrenceIndex }
			});
			editingOccKey = null;
			noticeMsg = s.schedules.approvedNotice;
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function skip(occ: ScheduleOccurrence): Promise<void> {
		if (busy) return;
		busy = true;
		errorMsg = null;
		noticeMsg = null;
		try {
			await apiRequest(`/api/schedules/${occ.scheduleId}/skip`, {
				method: 'POST',
				body: { occurrenceIndex: occ.occurrenceIndex }
			});
			noticeMsg = s.schedules.skippedNotice;
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function toggleActive(sch: ScheduleView): Promise<void> {
		if (busy) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/schedules/${sch.id}`, {
				method: 'PATCH',
				body: { active: !sch.active }
			});
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function removeSchedule(sch: ScheduleView): Promise<void> {
		if (!confirm(`Delete schedule "${sch.payeeName ?? sch.accountName}"?`)) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/schedules/${sch.id}`, { method: 'DELETE' });
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}
</script>

<div class="page-header">
	<h1>{s.schedules.title}</h1>
	<a class="btn btn-sm" href={resolve('/settings')}>{s.settings.calendarTitle}</a>
</div>

{#if errorMsg}
	<div class="alert alert-error" role="alert">{errorMsg}</div>
{/if}
{#if noticeMsg}
	<div class="alert alert-success" role="status">{noticeMsg}</div>
{/if}

<!-- Needs Approval Queue -->
<section class="card" aria-labelledby="due-heading">
	<h2 id="due-heading">
		{s.schedules.needsApproval}
		{#if data.due.length > 0}
			<span class="nav-badge">{data.due.length}</span>
		{/if}
	</h2>

	{#if data.due.length === 0}
		<p class="muted">{s.schedules.noDue}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>{s.common.date}</th>
						<th>{s.common.account}</th>
						<th>{s.common.payee}</th>
						<th class="num">{s.common.amount}</th>
						<th>{s.common.actions}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.due as occ (occKey(occ))}
						<tr>
							<td class="num">
								<div>{occ.effectiveDate}</div>
								{#if occ.shifted}
									<div class="muted">{s.schedules.shiftedFrom(occ.nominalDate)}</div>
								{/if}
								{#if occ.missingCalendarYear}
									<div class="field-error">{s.schedules.missingCalendarWarning}</div>
								{/if}
							</td>
							<td>
								{occ.scheduleKind === 'transfer'
									? `${occ.accountName} → ${occ.toAccountName}`
									: occ.accountName}
							</td>
							<td>
								<div>{occ.payeeName ?? s.transactionKinds[occ.scheduleKind]}</div>
								{#if occ.notes}
									<div class="muted">{occ.notes}</div>
								{/if}
							</td>
							<td
								class={`num ${occ.scheduleKind === 'transfer' ? '' : occ.amount > 0 ? 'positive' : 'negative'}`}
							>
								{occ.scheduleKind === 'transfer'
									? formatCny(occ.amount)
									: formatSignedCny(occ.amount)}
							</td>
							<td>
								<div class="tag-row">
									<button
										type="button"
										class="btn btn-primary btn-sm"
										disabled={busy}
										onclick={() => approve(occ, false)}
									>
										{s.schedules.approve}
									</button>
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => startEditApprove(occ)}
									>
										{s.schedules.editAndApprove}
									</button>
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => skip(occ)}
									>
										{s.schedules.skip}
									</button>
								</div>
							</td>
						</tr>

						{#if editingOccKey === occKey(occ)}
							<tr style="background: var(--surface-muted);">
								<td colspan="5">
									<div class="form-grid">
										<div class="field">
											<label for="ov-date">{s.common.date}</label>
											<input id="ov-date" type="date" bind:value={overrideDate} />
										</div>
										<div class="field">
											<label for="ov-amt">{s.common.amount}</label>
											<input
												id="ov-amt"
												type="text"
												inputmode="decimal"
												bind:value={overrideAmount}
											/>
										</div>
										<div class="field">
											<label for="ov-notes">{s.common.notes}</label>
											<input id="ov-notes" type="text" bind:value={overrideNotes} />
										</div>
									</div>
									<div class="actions">
										<button
											type="button"
											class="btn btn-primary btn-sm"
											disabled={busy}
											onclick={() => approve(occ, true)}
										>
											{s.schedules.confirmApprove}
										</button>
										<button type="button" class="btn btn-sm" onclick={() => (editingOccKey = null)}>
											{s.common.cancel}
										</button>
									</div>
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<!-- Create Schedule -->
<section class="card" aria-labelledby="create-schedule-heading">
	<h2 id="create-schedule-heading">{s.schedules.createTitle}</h2>

	{#if data.accounts.length === 0}
		<p class="muted">{s.register.noAccountsPrompt}</p>
	{:else}
		<form onsubmit={handleCreate} novalidate>
			<div class="form-grid">
				<div class="field">
					<span class="field-label" id="sch-kind-label"
						>{s.register.modeTransaction} / {s.register.modeTransfer}</span
					>
					<div class="segmented" role="radiogroup" aria-labelledby="sch-kind-label">
						<label>
							<input type="radio" name="schKind" value="ordinary" bind:group={kind} />
							<span>{s.register.modeTransaction}</span>
						</label>
						<label>
							<input type="radio" name="schKind" value="transfer" bind:group={kind} />
							<span>{s.register.modeTransfer}</span>
						</label>
					</div>
				</div>

				<div class="field">
					<label for="sch-account">
						{kind === 'transfer' ? s.register.fromAccount : s.common.account}
					</label>
					<select id="sch-account" bind:value={accountId}>
						{#each data.accounts as acc (acc.id)}
							<option value={acc.id}>
								{formatAccountLabel(acc, data.accounts, s.accountTypes)}
							</option>
						{/each}
					</select>
				</div>

				{#if kind === 'transfer'}
					<div class="field">
						<label for="sch-to-account">{s.register.toAccount}</label>
						<select id="sch-to-account" bind:value={toAccountId}>
							{#each data.accounts as acc (acc.id)}
								<option value={acc.id}>{acc.name}</option>
							{/each}
						</select>
					</div>
				{:else}
					<div class="field">
						<span class="field-label" id="sch-dir-label">{s.common.direction}</span>
						<div class="segmented" role="radiogroup" aria-labelledby="sch-dir-label">
							<label>
								<input type="radio" name="schDir" value="out" bind:group={direction} />
								<span>{s.common.moneyOut}</span>
							</label>
							<label>
								<input type="radio" name="schDir" value="in" bind:group={direction} />
								<span>{s.common.moneyIn}</span>
							</label>
						</div>
					</div>
				{/if}

				<div class="field">
					<label for="sch-amount">{s.common.amount}</label>
					<input
						id="sch-amount"
						type="text"
						inputmode="decimal"
						placeholder="0.00"
						bind:value={amount}
					/>
				</div>

				{#if kind === 'ordinary'}
					<div class="field">
						<label for="sch-payee">{s.common.payee}</label>
						<input
							id="sch-payee"
							type="text"
							list="sch-payee-list"
							placeholder={s.register.payeePlaceholder}
							bind:value={payee}
						/>
						<datalist id="sch-payee-list">
							{#each data.payees as p (p.id)}
								<option value={p.name}></option>
							{/each}
						</datalist>
					</div>

					<div class="field">
						<label for="sch-cat">{s.common.category}</label>
						<select id="sch-cat" bind:value={categoryId}>
							<option value="">{s.common.uncategorized}</option>
							{#each data.categories as cat (cat.id)}
								<option value={cat.id}>{cat.name}</option>
							{/each}
						</select>
					</div>
				{/if}

				<div class="field">
					<label for="sch-freq">{s.schedules.frequency}</label>
					<select id="sch-freq" bind:value={frequency}>
						<option value="monthly">{s.schedules.frequencies.monthly}</option>
						<option value="weekly">{s.schedules.frequencies.weekly}</option>
						<option value="daily">{s.schedules.frequencies.daily}</option>
						<option value="yearly">{s.schedules.frequencies.yearly}</option>
						<option value="once">{s.schedules.frequencies.once}</option>
					</select>
				</div>

				<div class="field">
					<label for="sch-interval">{s.schedules.interval}</label>
					<input id="sch-interval" type="text" inputmode="numeric" bind:value={interval} />
				</div>

				<div class="field">
					<label for="sch-anchor">{s.schedules.anchorDate}</label>
					<input id="sch-anchor" type="date" bind:value={anchorDate} />
				</div>

				<div class="field">
					<label for="sch-wdr">{s.schedules.workingDayRule}</label>
					<select id="sch-wdr" bind:value={workingDayRule}>
						<option value="none">{s.schedules.workingDayRules.none}</option>
						<option value="previous">{s.schedules.workingDayRules.previous}</option>
						<option value="next">{s.schedules.workingDayRules.next}</option>
					</select>
				</div>

				<div class="field">
					<label for="sch-end-date">{s.schedules.endDate}</label>
					<input id="sch-end-date" type="date" bind:value={endDate} />
				</div>

				<div class="field">
					<label for="sch-end-count">{s.schedules.endAfterCount}</label>
					<input id="sch-end-count" type="text" inputmode="numeric" bind:value={endAfterCount} />
				</div>

				<div class="field field-full">
					<label for="sch-notes">{s.common.notes}</label>
					<input id="sch-notes" type="text" bind:value={notes} />
				</div>

				{#if data.tags.length > 0}
					<div class="field field-full">
						<span class="field-label">{s.common.tags}</span>
						<div class="tag-row">
							{#each data.tags as tag (tag.id)}
								{@const on = selectedTagIds.includes(tag.id)}
								<button
									type="button"
									class={`tag-pill ${on ? 'tag-pill-selected' : 'tag-pill-muted'}`}
									onclick={() => toggleTag(tag.id)}
								>
									{tag.name}
								</button>
							{/each}
						</div>
					</div>
				{/if}
			</div>

			<div class="actions">
				<button type="submit" class="btn btn-primary" disabled={busy}>
					{s.schedules.createButton}
				</button>
			</div>
		</form>
	{/if}
</section>

<!-- Upcoming 30 Days -->
<section class="card" aria-labelledby="upcoming-heading">
	<h2 id="upcoming-heading">{s.schedules.upcomingTitle}</h2>
	{#if data.upcoming.length === 0}
		<p class="muted">{s.schedules.noUpcoming}</p>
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
					{#each data.upcoming as occ (occKey(occ))}
						<tr class="scheduled-row">
							<td class="num">
								<div>{occ.effectiveDate}</div>
								{#if occ.shifted}
									<div class="muted">{s.schedules.shiftedFrom(occ.nominalDate)}</div>
								{/if}
								{#if occ.missingCalendarYear}
									<div class="field-error">{s.schedules.missingCalendarWarning}</div>
								{/if}
							</td>
							<td>
								{occ.scheduleKind === 'transfer'
									? `${occ.accountName} → ${occ.toAccountName}`
									: occ.accountName}
							</td>
							<td>{occ.payeeName ?? s.transactionKinds[occ.scheduleKind]}</td>
							<td class="num">
								{occ.scheduleKind === 'transfer'
									? formatCny(occ.amount)
									: formatSignedCny(occ.amount)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<!-- All Schedule Templates -->
<section class="card" aria-labelledby="all-schedules-heading">
	<h2 id="all-schedules-heading">{s.schedules.activeList}</h2>
	{#if data.schedules.length === 0}
		<p class="muted">{s.schedules.noSchedules}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>{s.common.payee} / {s.common.account}</th>
						<th>{s.schedules.frequency}</th>
						<th>{s.schedules.workingDayRule}</th>
						<th>Next</th>
						<th class="num">{s.common.amount}</th>
						<th>{s.common.actions}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.schedules as sch (sch.id)}
						<tr>
							<td>
								<div>
									{sch.payeeName ?? s.transactionKinds[sch.kind]}
									{#if !sch.active}
										<span class="badge">{s.schedules.paused}</span>
									{/if}
								</div>
								<div class="muted">
									{sch.kind === 'transfer'
										? `${sch.accountName} → ${sch.toAccountName}`
										: sch.accountName}
								</div>
							</td>
							<td>
								{s.schedules.frequencies[sch.frequency]}
								{#if sch.interval > 1}
									(×{sch.interval})
								{/if}
							</td>
							<td>{s.schedules.workingDayRules[sch.workingDayRule]}</td>
							<td class="num">{sch.nextPreview?.effectiveDate ?? s.common.none}</td>
							<td class="num">
								{sch.kind === 'transfer' ? formatCny(sch.amount) : formatSignedCny(sch.amount)}
							</td>
							<td>
								<div class="tag-row">
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => toggleActive(sch)}
									>
										{sch.active ? s.schedules.pause : s.schedules.resume}
									</button>
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => removeSchedule(sch)}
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
