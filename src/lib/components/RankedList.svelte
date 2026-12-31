<script lang="ts">
	import Poster from './Poster.svelte';
	import { formatScore, subtitle } from '#lib/format.ts';
	import type { FieldDef } from '#lib/server/db/schema.ts';
	import type { RankedEntry } from '#lib/server/rankings.ts';

	let {
		entries,
		fields,
		slug,
		posters = false
	}: { entries: RankedEntry[]; fields: FieldDef[]; slug: string; posters?: boolean } = $props();
</script>

<ol class="plain" data-testid="ranked">
	{#each entries as entry (entry.item.id)}
		<li>
			<a class="entry" href="/t/{slug}/item/{entry.item.id}">
				<span class="position">{entry.rank}</span>
				{#if posters}<Poster path={entry.item.posterPath} />{/if}
				<span class="grow">
					<strong data-testid="name">{entry.item.name}</strong>
					<small>{subtitle(fields, entry.item.fields)}</small>
					{#if entry.note}<span class="note">{entry.note}</span>{/if}
				</span>
				{#if entry.score !== null}
					<span class="score" data-testid="score">{formatScore(entry.score)}</span>
				{/if}
			</a>
		</li>
	{/each}
</ol>
