<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import favicon from '$lib/assets/favicon.svg';
	import { getStrings, LOCALE_COOKIE, type Locale } from '$lib/strings';
	import '../app.css';
	import type { LayoutData } from './$types';

	let { children, data }: { children: import('svelte').Snippet; data: LayoutData } = $props();

	let s = $derived(getStrings(data.locale));

	let navItems = $derived([
		{ href: '/' as const, label: s.nav.register },
		{ href: '/accounts' as const, label: s.nav.accounts },
		{ href: '/tags' as const, label: s.nav.tags },
		{ href: '/payees' as const, label: s.nav.payees },
		{ href: '/categories' as const, label: s.nav.categories },
		{ href: '/reports' as const, label: s.nav.reports }
	]);

	function isCurrent(href: string): boolean {
		const path = page.url.pathname;
		if (href === '/') return path === '/';
		return path === href || path.startsWith(`${href}/`);
	}

	async function toggleLocale(): Promise<void> {
		const next: Locale = data.locale === 'zh' ? 'en' : 'zh';
		document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; SameSite=Lax`;
		document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
		await invalidateAll();
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>{s.app.name}</title>
</svelte:head>

<header class="site-header">
	<div class="header-inner">
		<a class="brand" href={resolve('/')}>
			<span>{s.app.name}</span>
			<span class="brand-currency">{s.app.currency}</span>
			{#if data.isDemo}
				<span class="brand-demo" title={s.app.demoTitle}>{s.app.demoBadge}</span>
			{/if}
		</a>
		<nav class="nav-links" aria-label="Main navigation">
			{#each navItems as item (item.href)}
				<a href={resolve(item.href)} aria-current={isCurrent(item.href) ? 'page' : undefined}>
					{item.label}
				</a>
			{/each}
			<button
				type="button"
				class="btn btn-sm"
				aria-label={s.app.languageToggleLabel}
				data-testid="locale-toggle"
				onclick={toggleLocale}
			>
				{data.locale === 'zh' ? s.app.switchToEn : s.app.switchToZh}
			</button>
		</nav>
	</div>
</header>

<main class="page">
	{@render children()}
</main>
