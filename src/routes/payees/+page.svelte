<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { en } from '$lib/strings/en';
	import type { PayeeSummary } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let newName = $state('');
	let busy = $state(false);
	let errorMsg = $state<string | null>(null);
	let noticeMsg = $state<string | null>(null);

	let renamingId = $state<string | null>(null);
	let renameValue = $state('');

	let mergingId = $state<string | null>(null);
	let mergeTargetId = $state('');

	async function handleCreate(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		errorMsg = null;
		noticeMsg = null;
		try {
			await apiRequest('/api/payees', { method: 'POST', body: { name: newName } });
			newName = '';
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : en.common.genericError;
		} finally {
			busy = false;
		}
	}

	function startRename(p: PayeeSummary): void {
		renamingId = p.id;
		renameValue = p.name;
		mergingId = null;
		errorMsg = null;
	}

	async function commitRename(id: string): Promise<void> {
		if (busy) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/payees/${id}`, { method: 'PATCH', body: { name: renameValue } });
			renamingId = null;
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : en.common.genericError;
		} finally {
			busy = false;
		}
	}

	function startMerge(p: PayeeSummary): void {
		mergingId = p.id;
		const others = data.payees.filter((o) => o.id !== p.id && !o.archived);
		mergeTargetId = others[0]?.id ?? '';
		renamingId = null;
		errorMsg = null;
	}

	async function commitMerge(source: PayeeSummary): Promise<void> {
		const target = data.payees.find((p) => p.id === mergeTargetId);
		if (!target) return;
		if (!confirm(en.payees.mergeConfirm(source.name, target.name))) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/payees/${source.id}/merge`, {
				method: 'POST',
				body: { targetId: target.id }
			});
			mergingId = null;
			noticeMsg = `Merged "${source.name}" into "${target.name}".`;
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : en.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function toggleArchive(p: PayeeSummary): Promise<void> {
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/payees/${p.id}/${p.archived ? 'restore' : 'archive'}`, {
				method: 'POST'
			});
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : en.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function removePayee(p: PayeeSummary): Promise<void> {
		if (!confirm(`Delete payee "${p.name}"?`)) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/payees/${p.id}`, { method: 'DELETE' });
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : en.common.genericError;
		} finally {
			busy = false;
		}
	}
</script>

<div class="page-header">
	<h1>{en.payees.title}</h1>
</div>

<section class="card" aria-labelledby="create-payee-heading">
	<h2 id="create-payee-heading">{en.payees.createTitle}</h2>
	{#if errorMsg}
		<div class="alert alert-error" role="alert">{errorMsg}</div>
	{/if}
	{#if noticeMsg}
		<div class="alert alert-success" role="status">{noticeMsg}</div>
	{/if}

	<form onsubmit={handleCreate} novalidate>
		<div class="tag-input-row">
			<div class="field" style="flex: 1;">
				<label for="new-payee-name">{en.payees.nameLabel}</label>
				<input
					id="new-payee-name"
					type="text"
					placeholder={en.payees.namePlaceholder}
					bind:value={newName}
				/>
			</div>
			<div style="align-self: flex-end;">
				<button type="submit" class="btn btn-primary" disabled={busy}>
					{en.payees.createButton}
				</button>
			</div>
		</div>
	</form>
</section>

<section class="card">
	<h2>{en.payees.title}</h2>
	{#if data.payees.length === 0}
		<p class="muted">{en.payees.empty}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>{en.payees.nameLabel}</th>
						<th>{en.payees.lastCategory}</th>
						<th class="num">{en.payees.usageCount}</th>
						<th>{en.common.actions}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.payees as p (p.id)}
						<tr>
							<td>
								{#if renamingId === p.id}
									<div class="tag-input-row">
										<input type="text" aria-label="New payee name" bind:value={renameValue} />
										<button
											type="button"
											class="btn btn-primary btn-sm"
											disabled={busy}
											onclick={() => commitRename(p.id)}
										>
											{en.common.save}
										</button>
										<button type="button" class="btn btn-sm" onclick={() => (renamingId = null)}>
											{en.common.cancel}
										</button>
									</div>
								{:else}
									{p.name}
									{#if p.archived}
										<span class="badge">{en.common.archived}</span>
									{/if}
								{/if}
								{#if mergingId === p.id}
									<div class="tag-input-row" style="margin-top: 0.45rem;">
										<select aria-label="Target payee" bind:value={mergeTargetId}>
											{#each data.payees.filter((o) => o.id !== p.id) as target (target.id)}
												<option value={target.id}>{target.name}</option>
											{/each}
										</select>
										<button
											type="button"
											class="btn btn-primary btn-sm"
											disabled={busy || !mergeTargetId}
											onclick={() => commitMerge(p)}
										>
											{en.common.merge}
										</button>
										<button type="button" class="btn btn-sm" onclick={() => (mergingId = null)}>
											{en.common.cancel}
										</button>
									</div>
								{/if}
							</td>
							<td>{p.lastCategoryName ?? en.common.none}</td>
							<td class="num">{p.usageCount}</td>
							<td>
								<div class="tag-row">
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => startRename(p)}
									>
										{en.common.rename}
									</button>
									{#if data.payees.length > 1}
										<button
											type="button"
											class="btn btn-sm"
											disabled={busy}
											onclick={() => startMerge(p)}
										>
											{en.payees.mergeInto}
										</button>
									{/if}
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => toggleArchive(p)}
									>
										{p.archived ? en.common.restore : en.common.archive}
									</button>
									{#if p.usageCount === 0}
										<button
											type="button"
											class="btn btn-sm"
											disabled={busy}
											onclick={() => removePayee(p)}
										>
											{en.common.delete}
										</button>
									{/if}
								</div>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>
