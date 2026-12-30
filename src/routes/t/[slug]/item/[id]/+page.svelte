<script lang="ts">
	import { enhance } from '$app/forms';
	import DetailsFields from '#lib/components/DetailsFields.svelte';
	import Message from '#lib/components/Message.svelte';
	import { fieldValue, formatScore, subtitle } from '#lib/format.ts';

	let { data, form } = $props();

	const base = $derived(`/t/${data.topic.slug}`);
	const open = $derived(!data.topic.archived);
	const fields = $derived(subtitle(data.topic.fields, data.item.fields));
	// Keeps what was typed on screen instead of resetting the form after saving.
	const keep = () =>
		enhance(
			() =>
				({ update }) =>
					update({ reset: false })
		);
</script>

<svelte:head><title>{data.item.name} · Pecking Order</title></svelte:head>

<p><a class="link" href={base}>← {data.topic.name}</a></p>
<h1>{data.item.name}</h1>
{#if fields}<p class="muted" data-testid="fields">{fields}</p>{/if}
<Message {form} />

{#if data.mine}
	<div class="card">
		<strong>#{data.mine.rank} of {data.mine.total} on your list</strong>
		{#if data.mine.score !== null}
			<span class="score">{formatScore(data.mine.score)}</span>
		{/if}
		{#if !open}
			{#if data.mine.note}<span class="note">{data.mine.note}</span>{/if}
			{#if data.mine.doneOn}<span class="note muted">{data.mine.doneOn}</span>{/if}
		{/if}
	</div>
	{#if open}
		<div class="stack section">
			<form method="post" action="?/note" class="stack" {@attach keep()}>
				<DetailsFields note={data.mine.note} doneOn={data.mine.doneOn} />
				<button>Save note</button>
			</form>
			<a class="button primary" href="{base}/rank/{data.item.id}">Re-rank</a>
			<details>
				<summary>Remove from my list</summary>
				<p class="muted">Your note and date for it go too.</p>
				<form method="post" action="?/remove" class="stack" {@attach enhance()}>
					<button class="danger">Yes, remove it</button>
				</form>
			</details>
		</div>
	{/if}
{:else if open}
	<div class="row">
		<a class="button primary" href="{base}/rank/{data.item.id}">Rank it</a>
		<form
			method="post"
			action={data.wanted ? '?/unwant' : '?/want'}
			class="stack"
			{@attach enhance()}
		>
			<button>{data.wanted ? `Remove from ${data.topic.wantLabel}` : data.topic.wantLabel}</button>
		</form>
	</div>
{/if}

{#if data.others.length}
	<h2>Others</h2>
	<ul class="plain">
		{#each data.others as { person, entry } (person.id)}
			<li class="card">
				<strong>{person.displayName}</strong>
				<span class="muted">#{entry.rank} of {entry.total}</span>
				{#if entry.score !== null}<span class="score">{formatScore(entry.score)}</span>{/if}
				{#if entry.note}<span class="note">{entry.note}</span>{/if}
				{#if entry.doneOn}<span class="note muted">{entry.doneOn}</span>{/if}
			</li>
		{/each}
	</ul>
{/if}

{#if open}
	<div class="section">
		<details>
			<summary>Edit details</summary>
			<form method="post" action="?/edit" class="stack" {@attach keep()}>
				<label>
					Name
					<input name="name" autocomplete="off" required value={data.item.name} />
				</label>
				{#each data.topic.fields as field (field.key)}
					<label>
						{field.label}
						<input
							name="field.{field.key}"
							autocomplete="off"
							inputmode={field.type === 'number' ? 'decimal' : 'text'}
							value={fieldValue(data.item.fields, field.key) ?? ''}
						/>
					</label>
				{/each}
				<button>Save details</button>
			</form>
		</details>
		{#if data.canDelete}
			<details>
				<summary class="danger">Delete item</summary>
				<p class="muted">This takes it off everyone's lists for good.</p>
				<form method="post" action="?/delete" class="stack" {@attach enhance()}>
					<button class="danger">Yes, delete it</button>
				</form>
			</details>
		{/if}
	</div>
{/if}

<style>
	.section {
		margin-top: 20px;
	}

	summary {
		display: flex;
	}
</style>
