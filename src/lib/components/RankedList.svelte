<script lang="ts">
	import Poster from './Poster.svelte';
	import Rating from './Rating.svelte';
	import { subtitle } from '#lib/format.ts';
	import type { FieldDef } from '#lib/server/db/schema.ts';
	import type { OthersEntry } from '#lib/server/rankings.ts';

	let {
		entries,
		fields,
		slug,
		posters = false,
		shown
	}: {
		/** `ago` says when it was ranked; only your own list has it. */
		entries: (OthersEntry & { ago?: string })[];
		fields: FieldDef[];
		slug: string;
		posters?: boolean;
		/** The items a search has left, by id. The others stay, unseen. */
		shown?: ReadonlySet<string>;
	} = $props();
</script>

<ol class={['plain', { long: entries.length > 100 }]} data-testid="ranked">
	{#each entries as entry (entry.item.id)}
		<li hidden={shown && !shown.has(entry.item.id)}>
			<a class="entry" href="/t/{slug}/item/{entry.item.id}">
				<Rating bucket={entry.bucket} score={entry.score} />
				{#if posters}<Poster path={entry.item.posterPath} />{/if}
				<span class="grow">
					<strong data-testid="name">{entry.item.name}</strong>
					<small>{subtitle(fields, entry.item.fields)}</small>
					{#if entry.ago}<small>{entry.ago}</small>{/if}
					{#if entry.note}<span class="note">{entry.note}</span>{/if}
				</span>
			</a>
		</li>
	{/each}
</ol>
