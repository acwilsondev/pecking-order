<script lang="ts">
	import { enhance } from '$app/forms';
	import DetailsFields from '#lib/components/DetailsFields.svelte';
	import Message from '#lib/components/Message.svelte';
	import Poster from '#lib/components/Poster.svelte';
	import Rating from '#lib/components/Rating.svelte';
	import TimeZone from '#lib/components/TimeZone.svelte';
	import { fullDate } from '#lib/dates.ts';
	import { fieldValue, fromSource, subtitle } from '#lib/format.ts';
	import type { SearchAnswer } from '#lib/server/sources.ts';
	import { SOURCE_INFO } from '#lib/sources.ts';

	let { data, form } = $props();

	// The browser's own zone, when the server did not know it.
	let zone = $state('');
	const lastRanked = $derived(
		zone && data.mine ? fullDate(data.mine.rankedAt, zone) : data.mine?.lastRanked
	);
	const base = $derived(`/t/${data.topic.slug}`);
	const open = $derived(!data.topic.archived);
	const fields = $derived(subtitle(data.topic.fields, data.item.fields));
	const posters = $derived(Boolean(data.topic.source));
	const info = $derived(data.topic.source ? SOURCE_INFO[data.topic.source] : null);
	const linkedInfo = $derived(data.item.source ? SOURCE_INFO[data.item.source] : null);
	const linked = $derived(Boolean(data.item.source));
	// What the source supplied is the source's; anything else stays editable.
	const supplied = $derived(data.item.sourceFields ?? []);
	type Found = { query: string; found: SearchAnswer['results']; problem: string | null };
	const search = $derived(form && 'found' in form ? (form as Found) : null);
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
<div class="title">
	{#if posters}<Poster path={data.item.posterPath} source={data.item.source} width={92} />{/if}
	<div class="grow">
		<h1>{data.item.name}</h1>
		{#if posters && data.item.originalTitle}
			<p class="muted">{data.item.originalTitle}</p>
		{/if}
		{#if fields}<p class="muted" data-testid="fields">{fields}</p>{/if}
	</div>
</div>
<Message {form} />

{#if data.mine}
	<TimeZone used={data.timeZone} differs={(own) => (zone = own)} />
	<div class="card">
		<strong>#{data.mine.rank} of {data.mine.total} on your list</strong>
		<Rating bucket={data.mine.bucket} score={data.mine.score} inline />
		<span class="note muted">Last ranked {lastRanked}</span>
		{#if !open}
			{#if data.mine.note}<span class="note">{data.mine.note}</span>{/if}
			{#if data.mine.doneOn}<span class="note muted">
					{data.topic.doneLabel}: {data.mine.doneOn}
				</span>{/if}
		{/if}
	</div>
	{#if open}
		<div class="stack section">
			<form method="post" action="?/note" class="stack" {@attach keep()}>
				<DetailsFields note={data.mine.note} doneOn={data.mine.doneOn} />
				<button>Save</button>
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
			<button>
				{data.wanted ? `Remove from ${data.topic.wantLabel}` : data.topic.wantLabel}
			</button>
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
				<Rating bucket={entry.bucket} score={entry.score} inline />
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
					<input name="name" autocomplete="off" required defaultValue={data.item.name} />
				</label>
				{#each data.topic.fields as field (field.key)}
					<label>
						{field.label}
						<!-- Made again when the source takes the field or gives it back: typed in before, it would
							     go on showing that over what is stored. -->
						{#key supplied.includes(field.key)}
							<input
								name="field.{field.key}"
								autocomplete="off"
								inputmode={field.type === 'number' ? 'decimal' : 'text'}
								defaultValue={String(fieldValue(data.item.fields, field.key) ?? '')}
								disabled={supplied.includes(field.key)}
							/>
						{/key}
					</label>
				{/each}
				{#if supplied.length}
					<p class="muted">{fromSource(supplied, linkedInfo?.name)}</p>
				{/if}
				<button>Save details</button>
			</form>
		</details>
		{#if data.canFind}
			<details open={Boolean(search)}>
				<summary>Find on {info?.name}</summary>
				<form method="post" action="?/find" class="stack" {@attach keep()}>
					<label>
						Search {info?.name}
						<input
							name="query"
							autocomplete="off"
							required
							maxlength="400"
							defaultValue={search?.query ?? data.item.name}
						/>
					</label>
					<button>Search</button>
				</form>
				{#if search}
					{#if search.problem}
						<p class="muted">{search.problem}</p>
					{:else if !search.found.length}
						<p class="muted" role="status">No {info?.things} found.</p>
					{/if}
					<form method="post" action="?/link" {@attach enhance()}>
						<ul class="plain found" data-testid="found">
							{#each search.found as result (result.sourceId)}
								<li>
									<button class="entry" name="sourceId" value={result.sourceId}>
										<Poster path={result.posterPath} source={data.topic.source} />
										<span class="grow">
											<strong>{result.title}</strong>
											<small>{result.line}</small>
										</span>
									</button>
								</li>
							{/each}
						</ul>
					</form>
				{/if}
			</details>
		{:else if linked}
			<details>
				<summary>Unlink from {linkedInfo?.name}</summary>
				<p class="muted">
					The {linkedInfo?.image} goes, and so do the {linkedInfo?.supplies} that came from
					{linkedInfo?.name}. Any you had typed come back.
				</p>
				<form method="post" action="?/unlink" class="stack" {@attach enhance()}>
					<button>Yes, unlink it</button>
				</form>
			</details>
		{/if}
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

	.title {
		display: flex;
		align-items: flex-start;
		gap: 14px;
		margin: 12px 0;
	}

	.title h1 {
		margin-top: 0;
	}

	.title p {
		margin: 0;
	}

	.found {
		margin-top: 12px;
	}

	.found .entry {
		width: 100%;
		font-weight: 400;
	}
</style>
