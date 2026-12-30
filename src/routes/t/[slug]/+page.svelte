<script lang="ts">
	import { formatScore, subtitle } from '#lib/format.ts';
	let { data } = $props();
</script>

<svelte:head><title>{data.topic.name} · Pecking Order</title></svelte:head>

<div class="heading">
	<h1>{data.topic.icon} {data.topic.name}</h1>
	{#if !data.topic.archived}
		<a class="button primary" href="/t/{data.topic.slug}/add">Add</a>
	{/if}
</div>

{#if data.ranked.length}
	<ol class="plain" data-testid="ranked">
		{#each data.ranked as entry (entry.item.id)}
			<li class="entry">
				<span class="position">{entry.rank}</span>
				<span class="grow">
					<strong data-testid="name">{entry.item.name}</strong>
					<small>{subtitle(data.topic.fields, entry.item.fields)}</small>
					{#if entry.note}<span class="note">{entry.note}</span>{/if}
				</span>
				{#if entry.score !== null}
					<span class="score" data-testid="score">{formatScore(entry.score)}</span>
				{/if}
			</li>
		{/each}
	</ol>
{:else}
	<p class="empty">Nothing ranked yet. Tap Add to start your list.</p>
{/if}
