<script lang="ts">
	export interface ComboboxOption {
		value: string;
		label: string;
		sublabel?: string;
		badge?: string;
		group?: string;
		keywords?: string;
	}

	interface Props {
		id?: string;
		ariaLabel?: string;
		ariaInvalid?: boolean;
		placeholder?: string;
		emptyLabel?: string;
		noMatchesLabel?: string;
		options: ComboboxOption[];
		value?: string;
		text?: string;
		creatable?: boolean;
		createLabel?: (text: string) => string;
		clearable?: boolean;
		disabled?: boolean;
		onSelect: (option: ComboboxOption | null) => void;
		onCreate?: (text: string) => void;
		onTextChange?: (text: string) => void;
	}

	let {
		id,
		ariaLabel,
		ariaInvalid = false,
		placeholder = '',
		emptyLabel,
		noMatchesLabel = 'No matches',
		options,
		value = '',
		text = '',
		creatable = false,
		createLabel,
		clearable = false,
		disabled = false,
		onSelect,
		onCreate,
		onTextChange
	}: Props = $props();

	let open = $state(false);
	let query = $state('');
	let activeIndex = $state(0);
	let rootEl: HTMLDivElement | undefined = $state();
	let inputEl: HTMLInputElement | undefined = $state();
	let listboxId = $derived(`${id ?? 'combobox'}-listbox`);

	let selectedOption = $derived(options.find((o) => o.value === value) ?? null);

	let displayValue = $derived(
		open ? query : selectedOption ? selectedOption.label : creatable ? text : ''
	);

	let trimmedQuery = $derived(query.trim());
	let normalizedQuery = $derived(trimmedQuery.toLowerCase());

	let filteredOptions = $derived.by(() => {
		if (!normalizedQuery) return options;
		return options.filter((o) => {
			const hay =
				`${o.label} ${o.sublabel ?? ''} ${o.keywords ?? ''} ${o.group ?? ''}`.toLowerCase();
			return hay.includes(normalizedQuery);
		});
	});

	let showCreateOption = $derived.by(() => {
		if (!creatable || !trimmedQuery) return false;
		return !options.some((o) => o.label.trim().toLowerCase() === normalizedQuery);
	});

	type FlatItem =
		| { kind: 'create'; text: string }
		| { kind: 'empty'; label: string }
		| { kind: 'option'; option: ComboboxOption };

	let flatItems = $derived.by<FlatItem[]>(() => {
		const items: FlatItem[] = [];
		if (showCreateOption) {
			items.push({ kind: 'create', text: trimmedQuery });
		}
		if (emptyLabel && !normalizedQuery) {
			items.push({ kind: 'empty', label: emptyLabel });
		}
		for (const opt of filteredOptions) {
			items.push({ kind: 'option', option: opt });
		}
		return items;
	});

	interface RenderGroup {
		label: string | null;
		items: Array<{ flatIndex: number; option: ComboboxOption }>;
	}

	let groupedOptions = $derived.by<RenderGroup[]>(() => {
		const groups: RenderGroup[] = [];
		const baseOffset = (showCreateOption ? 1 : 0) + (emptyLabel && !normalizedQuery ? 1 : 0);
		filteredOptions.forEach((opt, i) => {
			const groupLabel = opt.group ?? null;
			let group = groups.find((g) => g.label === groupLabel);
			if (!group) {
				group = { label: groupLabel, items: [] };
				groups.push(group);
			}
			group.items.push({ flatIndex: baseOffset + i, option: opt });
		});
		return groups;
	});

	$effect(() => {
		if (activeIndex >= flatItems.length) {
			activeIndex = Math.max(0, flatItems.length - 1);
		}
	});

	function openMenu(initialQuery?: string): void {
		if (disabled) return;
		open = true;
		query = initialQuery ?? (creatable && !selectedOption ? text : '');
		activeIndex = 0;
	}

	function closeMenu(): void {
		open = false;
		query = '';
	}

	function handleInput(event: Event): void {
		const next = (event.currentTarget as HTMLInputElement).value;
		if (!open) open = true;
		query = next;
		activeIndex = 0;
		if (creatable) {
			if (selectedOption && next !== selectedOption.label) {
				onSelect(null);
			}
			onTextChange?.(next);
		}
	}

	function commitItem(item: FlatItem): void {
		if (item.kind === 'create') {
			onSelect(null);
			onTextChange?.(item.text);
			onCreate?.(item.text);
			closeMenu();
			return;
		}
		if (item.kind === 'empty') {
			onSelect(null);
			onTextChange?.('');
			closeMenu();
			return;
		}
		onSelect(item.option);
		closeMenu();
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (disabled) return;
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (!open) {
				openMenu();
				return;
			}
			if (flatItems.length > 0) {
				activeIndex = (activeIndex + 1) % flatItems.length;
			}
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			if (!open) {
				openMenu();
				return;
			}
			if (flatItems.length > 0) {
				activeIndex = (activeIndex - 1 + flatItems.length) % flatItems.length;
			}
		} else if (event.key === 'Enter' && open) {
			if (flatItems[activeIndex]) {
				event.preventDefault();
				commitItem(flatItems[activeIndex]);
			}
		} else if (event.key === 'Escape' && open) {
			event.preventDefault();
			closeMenu();
		} else if (event.key === 'Tab' && open) {
			closeMenu();
		}
	}

	function handleFocusOut(event: FocusEvent): void {
		const nextTarget = event.relatedTarget as Node | null;
		if (rootEl && nextTarget && rootEl.contains(nextTarget)) {
			return;
		}
		closeMenu();
	}

	function clearSelection(): void {
		if (disabled) return;
		onSelect(null);
		onTextChange?.('');
		query = '';
		inputEl?.focus();
	}
</script>

<div class="combobox" bind:this={rootEl} onfocusout={handleFocusOut}>
	<div class="combobox-control" class:combobox-open={open} class:combobox-invalid={ariaInvalid}>
		<input
			bind:this={inputEl}
			{id}
			type="text"
			role="combobox"
			autocomplete="off"
			aria-label={ariaLabel}
			aria-controls={listboxId}
			aria-expanded={open}
			aria-autocomplete="list"
			aria-invalid={ariaInvalid ? 'true' : undefined}
			placeholder={selectedOption ? selectedOption.label : (emptyLabel ?? placeholder)}
			value={displayValue}
			{disabled}
			onfocus={() => openMenu()}
			oninput={handleInput}
			onkeydown={handleKeydown}
		/>
		{#if clearable && !disabled && (selectedOption || (creatable && text))}
			<button
				type="button"
				class="combobox-clear"
				tabindex="-1"
				aria-label="Clear"
				onmousedown={(e) => e.preventDefault()}
				onclick={clearSelection}
			>
				×
			</button>
		{/if}
		<button
			type="button"
			class="combobox-chevron"
			tabindex="-1"
			aria-hidden="true"
			{disabled}
			onmousedown={(e) => e.preventDefault()}
			onclick={() => {
				if (open) {
					closeMenu();
				} else {
					inputEl?.focus();
					openMenu();
				}
			}}
		>
			▾
		</button>
	</div>

	{#if open}
		<div id={listboxId} class="combobox-menu" role="listbox">
			{#if showCreateOption}
				<button
					type="button"
					role="option"
					aria-selected={activeIndex === 0}
					class="combobox-option combobox-create"
					class:combobox-active={activeIndex === 0}
					onmousedown={(e) => e.preventDefault()}
					onmouseenter={() => (activeIndex = 0)}
					onclick={() => commitItem({ kind: 'create', text: trimmedQuery })}
				>
					<span>+ {createLabel ? createLabel(trimmedQuery) : `Create "${trimmedQuery}"`}</span>
				</button>
			{/if}

			{#if emptyLabel && !normalizedQuery}
				{@const emptyIdx = showCreateOption ? 1 : 0}
				<button
					type="button"
					role="option"
					aria-selected={!selectedOption}
					class="combobox-option combobox-empty-opt"
					class:combobox-active={activeIndex === emptyIdx}
					class:combobox-selected={!selectedOption}
					onmousedown={(e) => e.preventDefault()}
					onmouseenter={() => (activeIndex = emptyIdx)}
					onclick={() => commitItem({ kind: 'empty', label: emptyLabel })}
				>
					<span>{emptyLabel}</span>
				</button>
			{/if}

			{#if groupedOptions.length === 0 && !showCreateOption}
				<div class="combobox-no-matches">{noMatchesLabel}</div>
			{:else}
				{#each groupedOptions as group (group.label ?? '__default__')}
					{#if group.label}
						<div class="combobox-group-label">{group.label}</div>
					{/if}
					{#each group.items as item (item.option.value)}
						<button
							type="button"
							role="option"
							aria-selected={item.option.value === value}
							class="combobox-option"
							class:combobox-active={activeIndex === item.flatIndex}
							class:combobox-selected={item.option.value === value}
							onmousedown={(e) => e.preventDefault()}
							onmouseenter={() => (activeIndex = item.flatIndex)}
							onclick={() => commitItem({ kind: 'option', option: item.option })}
						>
							<span class="combobox-option-main">
								<span>{item.option.label}</span>
								{#if item.option.sublabel}
									<span class="combobox-option-sub">{item.option.sublabel}</span>
								{/if}
							</span>
							{#if item.option.badge}
								<span class="badge">{item.option.badge}</span>
							{/if}
						</button>
					{/each}
				{/each}
			{/if}
		</div>
	{/if}
</div>
