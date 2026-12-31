<script lang="ts">
	import { enhance } from '$app/forms';
	import Filters from '#lib/components/Filters.svelte';
	import Message from '#lib/components/Message.svelte';
	import Poster from '#lib/components/Poster.svelte';
	import RankedList from '#lib/components/RankedList.svelte';
	import Rating from '#lib/components/Rating.svelte';
	import TimeZone from '#lib/components/TimeZone.svelte';
	import { rankedAgo } from '#lib/dates.ts';
	import { subtitle } from '#lib/format.ts';

	let { data, form } = $props();

	// The browser's own zone, when the server did not know it.
	let zone = $state('');
	const ranked = $derived(
		zone
			? data.ranked?.map((entry) => ({
					...entry,
					ago: rankedAgo(entry.rankedAt, data.now!, zone)
				}))
			: data.ranked
	);
	const base = $derived(`/t/${data.topic.slug}`);
	const open = $derived(!data.topic.archived);
	const posters = $derived(data.topic.source === 'tmdb');
	const tabs = $derived([
		['done', data.topic.doneLabel],
		['want', data.topic.wantLabel],
		['compare', 'Compare']
	]);
</script>

<svelte:head><title>{data.topic.name} · Pecking Order</title></svelte:head>

<div class="heading">
	<h1>{data.topic.icon} {data.topic.name}</h1>
	{#if open}
		<a class="button primary" href="{base}/add">Add</a>
	{/if}
</div>

{#if !open}
	<p class="done">This topic is archived, so it can no longer change.</p>
{/if}

<nav class="tabs" aria-label="Lists">
	{#each tabs as [tab, label] (tab)}
		<a
			href={tab === 'done' ? base : `${base}?tab=${tab}`}
			aria-current={data.tab === tab ? 'page' : undefined}
		>
			{label}
		</a>
	{/each}
</nav>

<Message {form} />

{#if data.tab === 'done' && data.ranked && ranked}
	<TimeZone used={data.timeZone!} differs={(own) => (zone = own)} />
	{#if data.arena}
		<a class="button arena" href="{base}/arena">You sure?</a>
	{/if}
	<Filters filters={data.filters} tab="done" sort={data.total ? data.sort : undefined} />
	{#if ranked.length}
		<RankedList entries={ranked} fields={data.topic.fields} slug={data.topic.slug} {posters} />
	{:else if data.total}
		<p class="empty">Nothing matches. Set a filter back to All.</p>
	{:else}
		<p class="empty">
			{open ? 'Nothing ranked yet. Tap Add to start your list.' : 'Nothing ranked yet.'}
		</p>
	{/if}
{:else if data.tab === 'want' && data.wanted}
	<Filters filters={data.filters} tab="want" />
	{#if data.wanted.length}
		<ul class="plain" data-testid="wanted">
			{#each data.wanted as item (item.id)}
				<li class="card">
					<div class="wanted">
						{#if posters}<Poster path={item.posterPath} />{/if}
						<div class="grow">
							<a class="link name" href="{base}/item/{item.id}">{item.name}</a>
							<small class="muted">{subtitle(data.topic.fields, item.fields)}</small>
						</div>
					</div>
					{#if open}
						<div class="row">
							<a class="button primary" href="{base}/rank/{item.id}" aria-label="Rank {item.name}">
								Rank it
							</a>
							<form method="post" action="?/unwant&tab=want" {@attach enhance()}>
								<input type="hidden" name="itemId" value={item.id} />
								<button class="wide" aria-label="Remove {item.name}">Remove</button>
							</form>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{:else if data.total}
		<p class="empty">Nothing matches. Set a filter back to All.</p>
	{:else}
		<p class="empty">
			{open
				? `Nothing saved for later. Tap Add, then “${data.topic.wantLabel}”.`
				: 'Nothing saved for later.'}
		</p>
	{/if}
{:else if data.tab === 'compare' && data.people}
	{#if data.people.length}
		<div class="row people">
			{#each data.people as person (person.id)}
				<a
					class={['button', { primary: person.id === data.person?.id }]}
					href="{base}?tab=compare&with={person.id}"
				>
					{person.displayName}
				</a>
			{/each}
		</div>
		{#if data.person}
			<h2>You both ranked</h2>
			{#if data.shared.length}
				<table data-testid="shared">
					<thead>
						<tr><th></th><th>You</th><th>{data.person.displayName}</th></tr>
					</thead>
					<tbody>
						{#each data.shared as { item, a, b } (item.id)}
							<tr>
								<th scope="row">
									<a class="link" href="{base}/item/{item.id}">
										{#if posters}<Poster path={item.posterPath} width={32} />{/if}
										{item.name}
									</a>
								</th>
								{#each [a, b] as entry, i (i)}
									<td>
										<span class="cell">
											#{entry.rank}
											<Rating bucket={entry.bucket} score={entry.score} inline />
										</span>
									</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			{:else}
				<p class="empty">Nothing in common yet. Rank something from their list below.</p>
			{/if}
			<h2>{data.person.displayName}'s list</h2>
			<RankedList
				entries={data.theirs}
				fields={data.topic.fields}
				slug={data.topic.slug}
				{posters}
			/>
		{:else}
			<p class="empty">Pick someone to see their list next to yours.</p>
		{/if}
	{:else}
		<p class="empty">Nobody else has ranked anything here yet. Ask them to add something.</p>
	{/if}
{/if}

<style>
	.tabs {
		display: flex;
		gap: 4px;
		margin-bottom: 14px;
		border-bottom: 1px solid var(--line);
	}

	.tabs a {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 48px;
		text-align: center;
		font-weight: 600;
		color: var(--muted);
		border-bottom: 3px solid transparent;
	}

	.tabs a[aria-current] {
		color: var(--accent);
		border-color: var(--accent);
	}

	.arena {
		display: flex;
		margin-bottom: 12px;
	}

	.name {
		display: flex;
		font-weight: 700;
		padding: 0;
		color: var(--text);
	}

	.wanted {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	th a {
		gap: 8px;
	}

	li .row {
		margin-top: 8px;
	}

	.wide {
		width: 100%;
	}

	.people > * {
		flex: 0 1 auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		background: var(--box);
		border-radius: 14px;
	}

	th,
	td {
		padding: 4px 10px;
		text-align: right;
		border-bottom: 1px solid var(--line);
	}

	th:first-child {
		text-align: left;
	}

	.cell {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}

	tbody th {
		font-weight: 600;
	}
</style>
