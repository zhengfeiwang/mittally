<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { formatCny, formatSignedCny } from '$lib/format';
	import { getStrings } from '$lib/strings';
	import type { CategorySummary } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let s = $derived(getStrings(data.locale));

	let newName = $state('');
	let busy = $state(false);
	let errorMsg = $state<string | null>(null);
	let renamingId = $state<string | null>(null);
	let renameValue = $state('');

	async function handleCreate(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest('/api/categories', { method: 'POST', body: { name: newName } });
			newName = '';
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function commitRename(id: string): Promise<void> {
		if (busy) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/categories/${id}`, { method: 'PATCH', body: { name: renameValue } });
			renamingId = null;
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function toggleArchive(c: CategorySummary): Promise<void> {
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/categories/${c.id}/${c.archived ? 'restore' : 'archive'}`, {
				method: 'POST'
			});
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}

	async function removeCategory(c: CategorySummary): Promise<void> {
		if (!confirm(`Delete category "${c.name}"?`)) return;
		busy = true;
		errorMsg = null;
		try {
			await apiRequest(`/api/categories/${c.id}`, { method: 'DELETE' });
			await invalidateAll();
		} catch (err) {
			errorMsg = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}
</script>

<div class="page-header">
	<h1>{s.categories.title}</h1>
</div>

<section class="card" aria-labelledby="create-cat-heading">
	<h2 id="create-cat-heading">{s.categories.createTitle}</h2>
	{#if errorMsg}
		<div class="alert alert-error" role="alert">{errorMsg}</div>
	{/if}

	<form onsubmit={handleCreate} novalidate>
		<div class="tag-input-row">
			<div class="field" style="flex: 1;">
				<label for="new-cat-name">{s.categories.nameLabel}</label>
				<input
					id="new-cat-name"
					type="text"
					placeholder={s.categories.namePlaceholder}
					bind:value={newName}
				/>
			</div>
			<div style="align-self: flex-end;">
				<button type="submit" class="btn btn-primary" disabled={busy}>
					{s.categories.createButton}
				</button>
			</div>
		</div>
	</form>
</section>

<section class="card">
	<h2>{s.categories.title}</h2>
	{#if data.categories.length === 0}
		<p class="muted">{s.categories.empty}</p>
	{:else}
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th>{s.categories.nameLabel}</th>
						<th class="num">{s.common.lines} / {s.common.transactions}</th>
						<th class="num">{s.common.moneyOut}</th>
						<th class="num">{s.common.moneyIn}</th>
						<th class="num">{s.common.signedNet}</th>
						<th>{s.common.actions}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.categories as cat (cat.id)}
						<tr>
							<td>
								{#if renamingId === cat.id}
									<div class="tag-input-row">
										<input type="text" aria-label="New category name" bind:value={renameValue} />
										<button
											type="button"
											class="btn btn-primary btn-sm"
											disabled={busy}
											onclick={() => commitRename(cat.id)}
										>
											{s.common.save}
										</button>
										<button type="button" class="btn btn-sm" onclick={() => (renamingId = null)}>
											{s.common.cancel}
										</button>
									</div>
								{:else}
									{cat.name}
									{#if cat.archived}
										<span class="badge">{s.common.archived}</span>
									{/if}
								{/if}
							</td>
							<td class="num">{cat.summary.count} / {cat.summary.transactionCount}</td>
							<td class="num">{formatCny(cat.summary.moneyOut)}</td>
							<td class="num">{formatCny(cat.summary.moneyIn)}</td>
							<td
								class={`num ${cat.summary.net > 0 ? 'positive' : cat.summary.net < 0 ? 'negative' : ''}`}
							>
								{formatSignedCny(cat.summary.net)}
							</td>
							<td>
								<div class="tag-row">
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => {
											renamingId = cat.id;
											renameValue = cat.name;
										}}
									>
										{s.common.rename}
									</button>
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => toggleArchive(cat)}
									>
										{cat.archived ? s.common.restore : s.common.archive}
									</button>
									{#if cat.usageCount === 0}
										<button
											type="button"
											class="btn btn-sm"
											disabled={busy}
											onclick={() => removeCategory(cat)}
										>
											{s.common.delete}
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
