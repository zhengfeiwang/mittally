<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiClientError, apiRequest } from '$lib/api';
	import { getStrings } from '$lib/strings';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let s = $derived(getStrings(data.locale));

	let password = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function handleLogin(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = null;
		try {
			await apiRequest('/api/auth/login', {
				method: 'POST',
				body: { password }
			});
			await invalidateAll();
			await goto(resolve('/'));
		} catch (err) {
			error = err instanceof ApiClientError ? err.message : s.common.genericError;
		} finally {
			busy = false;
		}
	}
</script>

<div
	style="min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 1.5rem;"
>
	<section class="card" style="width: 100%; max-width: 400px;">
		<div style="display: flex; align-items: center; gap: 0.65rem; margin-bottom: 1rem;">
			<span class="brand-mark" aria-hidden="true">¥</span>
			<div>
				<h1 style="margin: 0; font-size: 1.25rem;">{s.auth.loginTitle}</h1>
				<p class="muted" style="margin: 0.15rem 0 0;">{s.auth.loginSubtitle}</p>
			</div>
		</div>

		{#if !data.passwordConfigured}
			<div class="alert alert-error" role="alert">{s.auth.notConfiguredNotice}</div>
		{:else}
			{#if error}
				<div class="alert alert-error" role="alert">{error}</div>
			{/if}

			<form onsubmit={handleLogin} novalidate>
				<div class="field">
					<label for="login-password">{s.auth.passwordLabel}</label>
					<input
						id="login-password"
						type="password"
						autocomplete="current-password"
						bind:value={password}
						required
					/>
				</div>
				<div class="actions">
					<button
						type="submit"
						class="btn btn-primary"
						style="width: 100%;"
						disabled={busy || !password}
					>
						{busy ? s.auth.signingIn : s.auth.signInButton}
					</button>
				</div>
			</form>
		{/if}
	</section>
</div>
