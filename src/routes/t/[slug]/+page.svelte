<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import Filters from '#lib/components/Filters.svelte';
	import Message from '#lib/components/Message.svelte';
	import Poster from '#lib/components/Poster.svelte';
	import RankedList from '#lib/components/RankedList.svelte';
	import Rating from '#lib/components/Rating.svelte';
	import TimeZone from '#lib/components/TimeZone.svelte';
	import { rankedAgo } from '#lib/dates.ts';
	import { subtitle } from '#lib/format.ts';
	import { SEARCH_FROM, searchable, searchKey } from '#lib/list-search.ts';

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
	const posters = $derived(Boolean(data.topic.source));
	const tabs = $derived([
		['done', data.topic.doneLabel],
		['want', data.topic.wantLabel],
		['compare', 'Compare']
	]);

	// The search is the browser's own to narrow by: the whole list is here.
	let q = $state(untrack(() => page.url.searchParams.get('q') ?? ''));
	afterNavigate(() => {
		q = new URL(location.href).searchParams.get('q') ?? '';
	});

	const listed = $derived(
		data.ranked?.map((entry) => entry.item) ??
			data.wanted ??
			data.theirs?.map((entry) => entry.item) ??
			[]
	);
	// Counting the whole list, not what the filters leave.
	const search = $derived((data.total ?? data.theirs?.length ?? 0) >= SEARCH_FROM);
	// Worked out once for the list, so that each key pressed only has to look.
	const keys = $derived(
		listed.map((item) => [item.id, searchable(data.topic.fields, item)] as const)
	);
	const wanting = $derived(search ? searchKey(q) : '');
	const shown = $derived(
		new Set(keys.filter(([, key]) => key.includes(wanting)).map(([id]) => id))
	);
	const matches = $derived(wanting ? shown.size : null);

	// Where this list is, for the actions on its cards and the way back to one of them.
	const here = $derived(
		new URLSearchParams({
			tab: 'compare',
			with: data.person?.id ?? '',
			...(search && q ? { q } : {})
		}).toString()
	);
	const yours = (id: string) => ({
		state: data.mine?.[id],
		wantLabel: data.topic.wantLabel,
		open,
		query: here,
		back: `${base}?${here}#item-${id}`
	});
</script>

{#snippet unfound()}
	<div class="empty">
		<p>Nothing matches “{q.trim()}”.</p>
		{#if open}
			<a class="button" href="{base}/add?name={encodeURIComponent(q.trim())}">Add “{q.trim()}”</a>
		{/if}
	</div>
{/snippet}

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

<!-- Stays in sight: a card far down the list may be what it is about. -->
<div class="message">
	<Message {form} />
</div>

{#if data.tab === 'done' && data.ranked && ranked}
	<TimeZone used={data.timeZone!} differs={(own) => (zone = own)} />
	{#if data.arena}
		<a class="button arena" href="{base}/arena">You sure?</a>
	{/if}
	<Filters
		filters={data.filters}
		tab="done"
		sort={data.total ? data.sort : undefined}
		{search}
		bind:q
		{matches}
	/>
	{#if ranked.length}
		<RankedList
			entries={ranked}
			fields={data.topic.fields}
			slug={data.topic.slug}
			{posters}
			{shown}
		/>
	{/if}
	{#if matches === 0}
		{@render unfound()}
	{:else if ranked.length}
		<!-- The list says it all. -->
	{:else if data.total}
		<p class="empty">Nothing matches. Set a filter back to All.</p>
	{:else}
		<p class="empty">
			{open ? 'Nothing ranked yet. Tap Add to start your list.' : 'Nothing ranked yet.'}
		</p>
	{/if}
{:else if data.tab === 'want' && data.wanted}
	<Filters filters={data.filters} tab="want" {search} bind:q {matches} />
	{#if data.wanted.length}
		<ul class={['plain', { long: data.wanted.length > 100 }]} data-testid="wanted">
			{#each data.wanted as item (item.id)}
				<li class="card" hidden={!shown.has(item.id)}>
					<div class="wanted">
						{#if posters}<Poster path={item.posterPath} source={item.source} />{/if}
						<div class="grow">
							<a class="link name" href="{base}/item/{item.id}" data-testid="name">{item.name}</a>
							<small class="muted">{subtitle(data.topic.fields, item.fields)}</small>
						</div>
					</div>
					{#if open}
						<div class="row">
							<a class="button primary" href="{base}/rank/{item.id}" aria-label="Rank {item.name}">
								Rank it
							</a>
							<!-- In place: going to the action's address would drop the search and filters. -->
							<form
								method="post"
								action="?/unwant&tab=want"
								{@attach enhance(
									() =>
										({ update }) =>
											update({ navigate: false })
								)}
							>
								<input type="hidden" name="itemId" value={item.id} />
								<button class="wide" aria-label="Remove {item.name}">Remove</button>
							</form>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if matches === 0}
		{@render unfound()}
	{:else if data.wanted.length}
		<!-- The list says it all. -->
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
						<tr>
							<th></th>
							<th>You</th>
							<th><span class="who">{data.person.displayName}</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.shared as { item, a, b } (item.id)}
							<tr>
								<th scope="row">
									<a class="link" href="{base}/item/{item.id}">
										{#if posters}<Poster
												path={item.posterPath}
												source={item.source}
												width={32}
											/>{/if}
										{item.name}
									</a>
								</th>
								{#each [a, b] as entry, i (i)}
									<td>
										<span class="cell">
											#{entry.rank}
											<Rating bucket={entry.bucket} score={entry.score} />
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
			<Filters filters={[]} tab="compare" person={data.person.id} {search} bind:q {matches} />
			<RankedList
				entries={data.theirs}
				fields={data.topic.fields}
				slug={data.topic.slug}
				{posters}
				{shown}
				{yours}
			/>
			{#if matches === 0}
				{@render unfound()}
			{/if}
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

	.message {
		position: sticky;
		top: 8px;
		z-index: 2;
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

	/* A poster goes above its title: beside it, a long word would not fit on a narrow phone. */
	th a {
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		gap: 4px;
		padding: 0;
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
		padding: 4px 6px;
		text-align: center;
		border-bottom: 1px solid var(--line);
	}

	th:first-child {
		text-align: left;
	}

	/* The titles take what is left, so the two narrow columns must not give way mid-word. */
	thead th {
		white-space: nowrap;
	}

	/* A long name is cut short here; it is whole on the button above and over the list below. */
	.who {
		display: block;
		max-width: 4.3rem;
		margin: 0 auto;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.cell {
		white-space: nowrap;
		display: flex;
		flex-direction: column;
		align-items: center;
	}

	tbody th {
		font-weight: 600;
	}
</style>
