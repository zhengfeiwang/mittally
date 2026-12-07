<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { getStrings } from '$lib/strings';
	import type { CalendarDayType } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let s = $derived(getStrings(data.locale));

	let yearInput = $state('');
	let dayDate = $state('');
	let dayType = $state<CalendarDayType>('holiday');
	let dayName = $state('');

	let busy = $state(false);
	let errorMsg = $state<string | null>(null);
	let noticeMsg = $state<string | null>(null);

	// Backup & Restore state
	let restoreFileText = $state<string | null>(null);
	let restoreFileName = $state('');
	let restoreConfirmText = $state('');

	// Security / Password state
	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');

	async function handlePasswordSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		if (newPassword !== confirmPassword) {
			errorMsg = s.settings.passwordMismatch;
			return;
		}
		busy = true;
		errorMsg = null;
		noticeMsg = null;
		try {
			await apiRequest('/api/auth/password', {
				method: 'POST',
				body: {
					currentPassword: data.passwordConfigured ? currentPassword : undefined,
					newPassword
				}
			});
			currentPassword = '';
			newPassword = '';
			confirmPassword = '';
			noticeMsg = s.settings.passwordUpdatedNotice;
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function handleFileChange(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) {
			restoreFileText = null;
			restoreFileName = '';
			return;
		}
		restoreFileName = file.name;
		restoreFileText = await file.text();
		errorMsg = null;
	}

	async function handleRestore(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy || !restoreFileText) return;
		if (restoreConfirmText.trim() !== s.settings.restoreConfirmWord) {
			errorMsg = s.settings.restoreConfirmLabel;
			return;
		}
		busy = true;
		errorMsg = null;
		noticeMsg = null;
		try {
			let parsed: unknown;
			try {
				parsed = JSON.parse(restoreFileText);
			} catch {
				errorMsg = 'Backup file is not valid JSON.';
				return;
			}
			await apiRequest('/api/restore', {
				method: 'POST',
				body: { confirmReplace: true, backup: parsed }
			});
			restoreConfirmText = '';
			restoreFileText = null;
			restoreFileName = '';
			noticeMsg = s.settings.restoredNotice;
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	$effect(() => {
		if (!yearInput && data.today) yearInput = data.today.slice(0, 4);
		if (!dayDate && data.today) dayDate = data.today;
	});

	async function handleAddYear(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/calendar/${Number(yearInput)}`, {
				method: 'PUT',
				body: { source: 'owner' }
			});
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function handleDeleteYear(year: number): Promise<void> {
		if (!confirm(`Remove calendar data for ${year}?`)) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/calendar/${year}`, { method: 'DELETE' });
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function handleAddDay(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/calendar/days/${dayDate}`, {
				method: 'PUT',
				body: { dayType, name: dayName || null }
			});
			dayName = '';
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function handleDeleteDay(date: string): Promise<void> {
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/calendar/days/${date}`, { method: 'DELETE' });
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}
</script>

<div class="page-header">
	<h1>{s.settings.title}</h1>
</div>

{#if errorMsg}
	<div class="alert alert-error" role="alert">{errorMsg}</div>
{/if}
{#if noticeMsg}
	<div class="alert alert-success" role="status">{noticeMsg}</div>
{/if}

<!-- Backup & Restore (STO-03..05) -->
<section class="card" aria-labelledby="backup-heading">
	<h2 id="backup-heading">{s.settings.backupTitle}</h2>
	<p class="muted" style="margin: -0.25rem 0 0.85rem;">{s.settings.backupDescription}</p>
	<div class="actions" style="margin-top: 0; margin-bottom: 1.25rem;">
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<a class="btn btn-primary" href="/api/export" download>
			{s.settings.exportButton}
		</a>
	</div>

	<h3 style="margin: 0 0 0.4rem; font-size: 0.95rem;">{s.settings.restoreTitle}</h3>
	<p class="muted" style="margin: 0 0 0.75rem;">{s.settings.restoreWarning}</p>

	<form onsubmit={handleRestore}>
		<div class="form-grid">
			<div class="field">
				<label for="restore-file">{s.settings.restoreFileLabel}</label>
				<input
					id="restore-file"
					type="file"
					accept="application/json,.json"
					onchange={handleFileChange}
				/>
				{#if restoreFileName}
					<p class="field-hint">{restoreFileName}</p>
				{/if}
			</div>
			<div class="field">
				<label for="restore-confirm">{s.settings.restoreConfirmLabel}</label>
				<input
					id="restore-confirm"
					type="text"
					placeholder={s.settings.restoreConfirmWord}
					bind:value={restoreConfirmText}
				/>
			</div>
		</div>
		<div class="actions">
			<button
				type="submit"
				class="btn btn-primary btn-sm"
				disabled={busy ||
					!restoreFileText ||
					restoreConfirmText.trim() !== s.settings.restoreConfirmWord}
			>
				{s.settings.restoreButton}
			</button>
		</div>
	</form>
</section>

<section class="card" aria-labelledby="calendar-heading">
	<h2 id="calendar-heading">{s.settings.calendarTitle}</h2>
	<p class="muted" style="margin: -0.25rem 0 0.9rem;">{s.settings.calendarDescription}</p>

	<h3 style="margin: 0 0 0.5rem; font-size: 0.95rem;">{s.settings.loadedYears}</h3>
	{#if data.calendar.years.length === 0}
		<p class="muted">{s.settings.noYears}</p>
	{:else}
		<div class="tag-row" style="margin-bottom: 0.75rem;">
			{#each data.calendar.years as y (y.year)}
				<span class="tag-pill">
					{y.year} ({y.dayCount})
					<button
						type="button"
						aria-label={`Remove ${y.year}`}
						disabled={busy}
						onclick={() => handleDeleteYear(y.year)}
					>
						×
					</button>
				</span>
			{/each}
		</div>
	{/if}

	<form onsubmit={handleAddYear} class="tag-input-row" style="max-width: 320px;">
		<input
			type="text"
			inputmode="numeric"
			aria-label={s.settings.addYearLabel}
			bind:value={yearInput}
		/>
		<button type="submit" class="btn btn-sm" disabled={busy}>
			{s.settings.addYearButton}
		</button>
	</form>
</section>

<section class="card" aria-labelledby="add-day-heading">
	<h2 id="add-day-heading">{s.settings.addDayTitle}</h2>
	<form onsubmit={handleAddDay}>
		<div class="form-grid">
			<div class="field">
				<label for="cal-date">{s.common.date}</label>
				<input id="cal-date" type="date" bind:value={dayDate} />
			</div>
			<div class="field">
				<label for="cal-type">{s.settings.dayType}</label>
				<select id="cal-type" bind:value={dayType}>
					<option value="holiday">{s.settings.dayTypes.holiday}</option>
					<option value="workday">{s.settings.dayTypes.workday}</option>
				</select>
			</div>
			<div class="field">
				<label for="cal-name">{s.settings.dayNameLabel}</label>
				<input
					id="cal-name"
					type="text"
					placeholder={s.settings.dayNamePlaceholder}
					bind:value={dayName}
				/>
			</div>
		</div>
		<div class="actions">
			<button type="submit" class="btn btn-primary btn-sm" disabled={busy}>
				{s.settings.addDayButton}
			</button>
		</div>
	</form>
</section>

<section class="card" aria-labelledby="days-list-heading">
	<h2 id="days-list-heading">{s.settings.overrideDaysTitle}</h2>
	{#if data.calendar.days.length === 0}
		<p class="muted">{s.settings.noDays}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>{s.common.date}</th>
						<th>{s.settings.dayType}</th>
						<th>{s.settings.dayNameLabel}</th>
						<th>{s.common.actions}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.calendar.days as d (d.date)}
						<tr>
							<td class="num">{d.date}</td>
							<td>
								<span class="badge">{s.settings.dayTypes[d.dayType]}</span>
							</td>
							<td>{d.name ?? s.common.none}</td>
							<td>
								<button
									type="button"
									class="btn btn-sm"
									disabled={busy}
									onclick={() => handleDeleteDay(d.date)}
								>
									{s.common.delete}
								</button>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<section class="card" aria-labelledby="security-heading">
	<h2 id="security-heading">{s.settings.securityTitle}</h2>
	<p class="muted" style="margin: -0.35rem 0 0.85rem;">
		{data.passwordConfigured
			? s.settings.securityChangeDescription
			: s.settings.securitySetDescription}
	</p>
	<form onsubmit={handlePasswordSubmit} novalidate>
		<div class="form-grid">
			{#if data.passwordConfigured}
				<div class="field">
					<label for="sec-current-pw">{s.settings.currentPasswordLabel}</label>
					<input
						id="sec-current-pw"
						type="password"
						autocomplete="current-password"
						bind:value={currentPassword}
					/>
				</div>
			{/if}
			<div class="field">
				<label for="sec-new-pw">{s.settings.newPasswordLabel}</label>
				<input
					id="sec-new-pw"
					type="password"
					autocomplete="new-password"
					bind:value={newPassword}
				/>
			</div>
			<div class="field">
				<label for="sec-confirm-pw">{s.settings.confirmPasswordLabel}</label>
				<input
					id="sec-confirm-pw"
					type="password"
					autocomplete="new-password"
					bind:value={confirmPassword}
				/>
			</div>
		</div>
		<div class="actions">
			<button type="submit" class="btn btn-primary btn-sm" disabled={busy || !newPassword}>
				{data.passwordConfigured ? s.settings.changePasswordButton : s.settings.setPasswordButton}
			</button>
		</div>
	</form>
</section>
