<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { apiRequest } from '$lib/api';
	import favicon from '$lib/assets/favicon.svg';
	import { formatAccountBalance, formatAccountLabel, formatCny } from '$lib/format';
	import { getStrings, LOCALE_COOKIE, type Locale } from '$lib/strings';
	import '../app.css';
	import type { LayoutData } from './$types';

	let { children, data }: { children: import('svelte').Snippet; data: LayoutData } = $props();

	let s = $derived(getStrings(data.locale));

	type NavIcon =
		| 'register'
		| 'accounts'
		| 'tags'
		| 'payees'
		| 'categories'
		| 'reports'
		| 'schedules'
		| 'settings';

	let navItems = $derived<
		Array<{
			href:
				| '/'
				| '/accounts'
				| '/tags'
				| '/payees'
				| '/categories'
				| '/reports'
				| '/schedules'
				| '/settings';
			label: string;
			icon: NavIcon;
			badge: number;
		}>
	>([
		{ href: '/', label: s.nav.register, icon: 'register', badge: 0 },
		{ href: '/accounts', label: s.nav.accounts, icon: 'accounts', badge: 0 },
		{ href: '/tags', label: s.nav.tags, icon: 'tags', badge: 0 },
		{ href: '/payees', label: s.nav.payees, icon: 'payees', badge: 0 },
		{ href: '/categories', label: s.nav.categories, icon: 'categories', badge: 0 },
		{ href: '/reports', label: s.nav.reports, icon: 'reports', badge: 0 },
		{ href: '/schedules', label: s.nav.schedules, icon: 'schedules', badge: data.dueScheduleCount },
		{ href: '/settings', label: s.nav.settings, icon: 'settings', badge: 0 }
	]);

	function isCurrent(href: string): boolean {
		const path = page.url.pathname;
		if (href === '/') return path === '/';
		if (href === '/accounts') return path === '/accounts';
		return path === href || path.startsWith(`${href}/`);
	}

	let sidebarCashAccounts = $derived(data.sidebarAccounts.filter((a) => a.class === 'cash'));
	let sidebarCreditAccounts = $derived(data.sidebarAccounts.filter((a) => a.class === 'credit'));
	let sidebarCashTotal = $derived(sidebarCashAccounts.reduce((sum, a) => sum + a.balance, 0));
	let sidebarCreditTotal = $derived(sidebarCreditAccounts.reduce((sum, a) => sum + a.balance, 0));
	let cashGroupOpen = $state(true);
	let creditGroupOpen = $state(true);
	let mobileMenuOpen = $state(false);

	let isNavigating = $derived(Boolean(navigating.to));
	let pendingPath = $derived(navigating.to?.url.pathname ?? null);

	$effect(() => {
		void page.url.pathname;
		mobileMenuOpen = false;
	});

	async function toggleLocale(): Promise<void> {
		const next: Locale = data.locale === 'zh' ? 'en' : 'zh';
		document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; SameSite=Lax`;
		document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
		await invalidateAll();
	}

	async function handleSignOut(): Promise<void> {
		await apiRequest('/api/auth/logout', { method: 'POST' });
		await invalidateAll();
		await goto(resolve('/login'));
	}

	let isLoginPage = $derived(page.url.pathname === '/login');
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && mobileMenuOpen) {
			mobileMenuOpen = false;
		}
	}}
/>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>{s.app.name}</title>
</svelte:head>

{#if isNavigating}
	<div class="nav-progress" aria-hidden="true"></div>
{/if}

{#if isLoginPage}
	{@render children()}
{:else}
	<div class="app-shell">
		<header class="mobile-topbar">
			<button
				type="button"
				class="mobile-menu-btn"
				aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
				aria-expanded={mobileMenuOpen}
				onclick={() => (mobileMenuOpen = !mobileMenuOpen)}
			>
				<svg
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M4 6h16M4 12h16M4 18h16" />
				</svg>
				{#if data.dueScheduleCount > 0}
					<span class="mobile-menu-dot" aria-hidden="true"></span>
				{/if}
			</button>

			<a class="brand mobile-brand" href={resolve('/')}>
				<span class="brand-mark" aria-hidden="true">¥</span>
				<span class="brand-name">{s.app.name}</span>
			</a>

			<div class="mobile-topbar-actions">
				{#if data.isDemo}
					<span class="brand-demo" title={s.app.demoTitle}>{s.app.demoBadge}</span>
				{/if}
				<button
					type="button"
					class="btn btn-sm mobile-locale-btn"
					aria-label={s.app.languageToggleLabel}
					onclick={toggleLocale}
				>
					{data.locale === 'zh' ? 'EN' : '中文'}
				</button>
			</div>
		</header>

		{#if mobileMenuOpen}
			<button
				type="button"
				class="mobile-drawer-backdrop"
				aria-label="Close navigation"
				onclick={() => (mobileMenuOpen = false)}
			></button>
		{/if}

		<aside class="sidebar" class:mobile-open={mobileMenuOpen}>
			<div class="sidebar-top">
				<a class="brand" href={resolve('/')}>
					<span class="brand-mark" aria-hidden="true">¥</span>
					<span class="brand-text">
						<span class="brand-name">{s.app.name}</span>
						<span class="brand-currency">{s.app.currency}</span>
					</span>
				</a>
				<div class="sidebar-top-right">
					{#if data.isDemo}
						<span class="brand-demo" title={s.app.demoTitle}>{s.app.demoBadge}</span>
					{/if}
					<button
						type="button"
						class="mobile-drawer-close"
						aria-label="Close menu"
						onclick={() => (mobileMenuOpen = false)}
					>
						✕
					</button>
				</div>
			</div>

			<nav class="nav-links" aria-label="Main navigation">
				{#each navItems as item (item.href)}
					<a
						href={resolve(item.href)}
						class:is-pending={pendingPath === item.href}
						aria-current={isCurrent(item.href) ? 'page' : undefined}
					>
						<svg
							class="nav-icon"
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							{#if item.icon === 'register'}
								<path d="M4 6h16M4 12h16M4 18h10" />
							{:else if item.icon === 'accounts'}
								<rect x="2" y="5" width="20" height="14" rx="2" />
								<path d="M2 10h20" />
							{:else if item.icon === 'tags'}
								<path d="M12 2H2v10l9.29 9.29a1 1 0 0 0 1.41 0l6.59-6.59a1 1 0 0 0 0-1.41L12 2Z" />
								<circle cx="7" cy="7" r="1.2" fill="currentColor" />
							{:else if item.icon === 'payees'}
								<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
								<circle cx="9" cy="7" r="4" />
								<path d="M22 21v-2a4 4 0 0 0-3-3.87" />
								<path d="M16 3.13a4 4 0 0 1 0 7.75" />
							{:else if item.icon === 'categories'}
								<path
									d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"
								/>
							{:else if item.icon === 'reports'}
								<path d="M3 3v18h18" />
								<path d="M7 16v-4" />
								<path d="M12 16V9" />
								<path d="M17 16V5" />
							{:else if item.icon === 'schedules'}
								<rect x="3" y="4" width="18" height="18" rx="2" />
								<path d="M16 2v4M8 2v4M3 10h18" />
							{:else}
								<circle cx="12" cy="12" r="3" />
								<path
									d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
								/>
							{/if}
						</svg>
						<span class="nav-label">{item.label}</span>
						{#if item.badge > 0}
							<span class="nav-badge" data-testid="due-badge">{item.badge}</span>
						{/if}
					</a>
				{/each}

				{#if data.sidebarAccounts.length > 0}
					<div class="sidebar-accounts">
						{#if sidebarCashAccounts.length > 0}
							<button
								type="button"
								class="sidebar-group-header"
								aria-expanded={cashGroupOpen}
								onclick={() => (cashGroupOpen = !cashGroupOpen)}
							>
								<span>{cashGroupOpen ? '▾' : '▸'} {s.accountClasses.cash}</span>
								<span
									class={`num ${sidebarCashTotal > 0 ? 'positive' : sidebarCashTotal < 0 ? 'negative' : ''}`}
								>
									{formatCny(sidebarCashTotal)}
								</span>
							</button>
							{#if cashGroupOpen}
								<div class="sidebar-account-list">
									{#each sidebarCashAccounts as acc (acc.id)}
										{@const accHref = resolve('/accounts/[id]', { id: acc.id })}
										<a
											class="sidebar-account-link"
											class:is-pending={pendingPath === accHref}
											href={accHref}
											aria-current={page.url.pathname === accHref ? 'page' : undefined}
											title={`${acc.name} (${s.accountTypes[acc.type]})`}
										>
											<span class="sidebar-account-name">
												{formatAccountLabel(acc, data.sidebarAccounts, s.accountTypes)}
											</span>
											<span
												class={`sidebar-account-bal num ${acc.balance > 0 ? 'positive' : acc.balance < 0 ? 'negative' : ''}`}
											>
												{formatAccountBalance(acc.balance)}
											</span>
										</a>
									{/each}
								</div>
							{/if}
						{/if}

						{#if sidebarCreditAccounts.length > 0}
							<button
								type="button"
								class="sidebar-group-header"
								aria-expanded={creditGroupOpen}
								onclick={() => (creditGroupOpen = !creditGroupOpen)}
							>
								<span>{creditGroupOpen ? '▾' : '▸'} {s.accountClasses.credit}</span>
								<span
									class={`num ${sidebarCreditTotal > 0 ? 'positive' : sidebarCreditTotal < 0 ? 'negative' : ''}`}
								>
									{formatCny(sidebarCreditTotal)}
								</span>
							</button>
							{#if creditGroupOpen}
								<div class="sidebar-account-list">
									{#each sidebarCreditAccounts as acc (acc.id)}
										{@const accHref = resolve('/accounts/[id]', { id: acc.id })}
										<a
											class="sidebar-account-link"
											class:is-pending={pendingPath === accHref}
											href={accHref}
											aria-current={page.url.pathname === accHref ? 'page' : undefined}
											title={`${acc.name} (${s.accountTypes[acc.type]})`}
										>
											<span class="sidebar-account-name">
												{formatAccountLabel(acc, data.sidebarAccounts, s.accountTypes)}
											</span>
											<span
												class={`sidebar-account-bal num ${acc.balance > 0 ? 'positive' : acc.balance < 0 ? 'negative' : ''}`}
											>
												{formatAccountBalance(acc.balance)}
											</span>
										</a>
									{/each}
								</div>
							{/if}
						{/if}
					</div>
				{/if}
			</nav>

			<div class="sidebar-footer" style="flex-direction: column; gap: 0.45rem;">
				<button
					type="button"
					class="btn btn-sm locale-btn"
					aria-label={s.app.languageToggleLabel}
					data-testid="locale-toggle"
					onclick={toggleLocale}
				>
					<svg
						width="14"
						height="14"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<circle cx="12" cy="12" r="10" />
						<path d="M2 12h20" />
						<path
							d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"
						/>
					</svg>
					<span>{data.locale === 'zh' ? s.app.switchToEn : s.app.switchToZh}</span>
				</button>
				{#if data.authenticated}
					<button
						type="button"
						class="btn btn-sm locale-btn"
						data-testid="sign-out-btn"
						onclick={handleSignOut}
					>
						{s.auth.signOutButton}
					</button>
				{/if}
			</div>
		</aside>

		<div class="app-main">
			<main class="page">
				{@render children()}
			</main>
		</div>
	</div>
{/if}
