<script lang="ts">
	import ItemCard, { type CardState } from './ItemCard.svelte';
	import type { FieldDef } from '#lib/server/db/schema.ts';
	import type { OthersEntry } from '#lib/server/rankings.ts';

	let {
		entries,
		fields,
		slug,
		posters = false,
		shown,
		yours
	}: {
		/** `ago` says when it was ranked; only your own list has it. */
		entries: (OthersEntry & { ago?: string })[];
		fields: FieldDef[];
		slug: string;
		posters?: boolean;
		/** The items a search has left, by id. The others stay, unseen. */
		shown?: ReadonlySet<string>;
		/** On somebody else's list: what each card says of you, by item. */
		yours?: (id: string) => CardState;
	} = $props();
</script>

<ol class={['plain', { long: entries.length > 100 }]} data-testid="ranked">
	{#each entries as entry (entry.item.id)}
		<li id="item-{entry.item.id}" hidden={shown && !shown.has(entry.item.id)}>
			<ItemCard
				item={entry.item}
				{fields}
				{slug}
				{posters}
				rank={entry.rank}
				rating={entry}
				note={entry.note}
				ago={entry.ago}
				yours={yours?.(entry.item.id)}
			/>
		</li>
	{/each}
</ol>

<style>
	li {
		scroll-margin: 8px;
	}
</style>
