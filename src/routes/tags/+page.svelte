<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { formatCny, formatSignedCny } from '$lib/format';
	import { en } from '$lib/strings/en';
	import type { TagRef } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let name = $state('');
	let saving = $state(false);
	let formError = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});

	async function handleSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (saving) return;

		saving = true;
		formError = null;
		fieldErrors = {};

		try {
			await apiRequest<{ tag: TagRef; created: boolean }>('/api/tags', {
				method: 'POST',
				body: { name }
			});
			name = '';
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
	<h1>{en.tags.title}</h1>
</div>

<section class="card" aria-labelledby="create-tag-heading">
	<h2 id="create-tag-heading">{en.tags.createTitle}</h2>

	{#if formError}
		<div class="alert alert-error" role="alert">{formError}</div>
	{/if}

	<form onsubmit={handleSubmit} novalidate>
		<div class="tag-input-row">
			<div class="field" style="flex: 1;">
				<label for="new-tag-name">{en.tags.nameLabel}</label>
				<input
					id="new-tag-name"
					type="text"
					placeholder={en.tags.namePlaceholder}
					bind:value={name}
					aria-invalid={fieldErrors.name ? 'true' : undefined}
				/>
				{#if fieldErrors.name}
					<p class="field-error">{fieldErrors.name}</p>
				{/if}
			</div>
			<div style="align-self: flex-end;">
				<button type="submit" class="btn btn-primary" disabled={saving}>
					{saving ? en.common.saving : en.tags.createButton}
				</button>
			</div>
		</div>
	</form>
</section>

<section class="card" aria-labelledby="tag-list-heading">
	<h2 id="tag-list-heading">{en.tags.title}</h2>
	<p class="muted" style="margin: -0.35rem 0 0.75rem;">{en.tags.activityExclusionNote}</p>

	{#if data.tags.length === 0}
		<p class="muted">{en.tags.empty}</p>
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
					{#each data.tags as tag (tag.id)}
						<tr>
							<td>
								<a href={resolve('/tags/[id]', { id: tag.id })}>{tag.name}</a>
								{#if tag.archived}
									<span class="badge">{en.common.archived}</span>
								{/if}
							</td>
							<td class="num">{tag.summary.count} / {tag.summary.transactionCount}</td>
							<td class="num">{formatCny(tag.summary.moneyOut)}</td>
							<td class="num">{formatCny(tag.summary.moneyIn)}</td>
							<td
								class={`num ${tag.summary.net > 0 ? 'positive' : tag.summary.net < 0 ? 'negative' : ''}`}
							>
								{formatSignedCny(tag.summary.net)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>
