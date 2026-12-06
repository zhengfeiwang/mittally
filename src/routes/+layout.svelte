<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import favicon from '$lib/assets/favicon.svg';
	import { en } from '$lib/strings/en';
	import '../app.css';
	import type { LayoutData } from './$types';

	let { children, data }: { children: import('svelte').Snippet; data: LayoutData } = $props();

	const navItems = [
		{ href: '/' as const, label: en.nav.register },
		{ href: '/accounts' as const, label: en.nav.accounts },
		{ href: '/tags' as const, label: en.nav.tags },
		{ href: '/payees' as const, label: en.nav.payees },
		{ href: '/categories' as const, label: en.nav.categories },
		{ href: '/reports' as const, label: en.nav.reports }
	];

	function isCurrent(href: string): boolean {
		const path = page.url.pathname;
		if (href === '/') return path === '/';
		return path === href || path.startsWith(`${href}/`);
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>{en.app.name}</title>
</svelte:head>

<header class="site-header">
	<div class="header-inner">
		<a class="brand" href={resolve('/')}>
			<span>{en.app.name}</span>
			<span class="brand-currency">{en.app.currency}</span>
			{#if data.isDemo}
				<span class="brand-demo" title={en.app.demoTitle}>{en.app.demoBadge}</span>
			{/if}
		</a>
		<nav class="nav-links" aria-label="Main navigation">
			{#each navItems as item (item.href)}
				<a href={resolve(item.href)} aria-current={isCurrent(item.href) ? 'page' : undefined}>
					{item.label}
				</a>
			{/each}
		</nav>
	</div>
</header>

<main class="page">
	{@render children()}
</main>
