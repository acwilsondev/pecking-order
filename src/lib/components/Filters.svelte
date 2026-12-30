<script lang="ts">
	import { goto } from '$app/navigation';
	import { SvelteURLSearchParams } from 'svelte/reactivity';

	let {
		filters,
		tab
	}: {
		filters: { key: string; label: string; selected: string; values: string[] }[];
		tab: string;
	} = $props();

	function apply(event: Event) {
		const form = (event.currentTarget as HTMLSelectElement).form!;
		const query = new SvelteURLSearchParams();
		for (const [name, value] of new FormData(form)) if (value) query.set(name, String(value));
		void goto(`?${query}`, { reset: false, replace: true });
	}
</script>

{#if filters.length}
	<form method="get" class="filters">
		<input type="hidden" name="tab" value={tab} />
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
		<noscript><button>Filter</button></noscript>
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
</style>
