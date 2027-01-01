<script lang="ts">
	import { onDestroy } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { SvelteURLSearchParams } from 'svelte/reactivity';

	let {
		filters,
		tab,
		sort,
		person,
		search = false,
		q = $bindable(''),
		matches = null
	}: {
		filters: { key: string; label: string; selected: string; values: string[] }[];
		tab: string;
		/** The order chosen, empty for by rank. Left out, there is nothing to sort. */
		sort?: string;
		/** Whose list it is, under Compare. */
		person?: string;
		/** Whether the list is long enough to search. */
		search?: boolean;
		q?: string;
		/** How many the search has found; null when nothing is being looked for. */
		matches?: number | null;
	} = $props();

	let box = $state<HTMLInputElement>();
	let timer: ReturnType<typeof setTimeout> | undefined;

	function forget() {
		clearTimeout(timer);
		timer = undefined;
	}

	/**
	 * Puts the search in the address, so that going back finds it. Not a navigation: nothing is
	 * loaded again, and the History method is called directly, as the router watches the other.
	 */
	function write() {
		forget();
		const url = new URL(location.href);
		if (q) url.searchParams.set('q', q);
		else url.searchParams.delete('q');
		History.prototype.replaceState.call(history, history.state, '', url);
	}

	// Once a little after the typing: browsers limit how often an address may change.
	function type(value: string) {
		q = value;
		forget();
		timer = setTimeout(write, 200);
	}

	function clear() {
		q = '';
		write();
		box?.focus();
	}

	function key(event: KeyboardEvent) {
		if (event.isComposing) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			clear();
		} else if (event.key === 'Enter') {
			// The list is narrowed already.
			event.preventDefault();
			write();
		}
	}

	// Anything still waiting is written before leaving. After going back or forward the address is
	// already another's, and is left alone.
	beforeNavigate(({ type }) => {
		if (type === 'popstate') forget();
		else if (timer) write();
	});
	onDestroy(forget);

	const orders = [
		['', 'Rank'],
		['oldest', 'Oldest first'],
		['newest', 'Newest first']
	];

	function apply(event: Event) {
		const form = (event.currentTarget as HTMLSelectElement).form!;
		const query = new SvelteURLSearchParams();
		for (const [name, value] of new FormData(form)) if (value) query.set(name, String(value));
		void goto(`?${query}`, { reset: false, replace: true });
	}
</script>

<svelte:window onpopstate={forget} />

{#if filters.length || sort !== undefined || search}
	<form method="get" class="filters">
		<input type="hidden" name="tab" value={tab} />
		{#if person}<input type="hidden" name="with" value={person} />{/if}
		{#if search}
			<div class="search">
				<label class="grow">
					Search
					<input
						bind:this={box}
						type="search"
						name="q"
						autocomplete="off"
						enterkeyhint="search"
						value={q}
						oninput={(event) => type(event.currentTarget.value)}
						onkeydown={key}
						onblur={() => timer && write()}
					/>
				</label>
				{#if q}
					<button type="button" class="clear" aria-label="Clear search" onclick={clear}>✕</button>
				{/if}
			</div>
			<p class="visually-hidden" role="status" data-testid="matches">
				{#if matches !== null}
					{matches === 0 ? 'No matches.' : matches === 1 ? '1 match.' : `${matches} matches.`}
				{/if}
			</p>
		{/if}
		{#if sort !== undefined}
			<label>
				Sort
				<select name="sort" onchange={apply}>
					{#each orders as [value, label] (value)}
						<option {value} selected={value === sort}>{label}</option>
					{/each}
				</select>
			</label>
		{/if}
		{#each filters as filter (filter.key)}
			<label>
				{filter.label}
				<select name="f.{filter.key}" onchange={apply}>
					<option value="">All</option>
					{#each filter.values as value (value)}
						<option {value} selected={value === filter.selected}>{value}</option>
					{/each}
				</select>
			</label>
		{/each}
		<noscript><button>Apply</button></noscript>
	</form>
{/if}

<style>
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 12px;
	}

	label {
		flex: 1 1 130px;
		font-size: 14px;
	}

	.search {
		display: flex;
		flex: 1 0 100%;
		align-items: flex-end;
		gap: 8px;
	}

	/* One button to clear it, the same everywhere. */
	input[type='search']::-webkit-search-cancel-button {
		display: none;
	}

	/* Under 16px, iPhones zoom the page in on focus. */
	input[type='search'] {
		font-size: 17px;
	}

	.clear {
		min-width: 48px;
		padding: 0;
	}

	@media (scripting: none) {
		.clear {
			display: none;
		}

		input[type='search']::-webkit-search-cancel-button {
			display: inline-block;
		}
	}
</style>
