<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import Message from '#lib/components/Message.svelte';
	import Poster from '#lib/components/Poster.svelte';
	import Rating from '#lib/components/Rating.svelte';
	import { fieldValue } from '#lib/format.ts';
	import { createSearch } from '#lib/search.ts';
	import type { SearchAnswer } from '#lib/server/films.ts';
	import type { Suggestion } from '#lib/server/suggest.ts';
	import type { Film } from '#lib/server/tmdb.ts';
	let { data, form } = $props();

	const matches = $derived(form?.matches ?? null);
	const typed = $derived(form && 'fields' in form ? form : null);

	const base = $derived(`/t/${data.topic.slug}`);
	const posters = $derived(data.topic.source === 'tmdb');
	// A topic with a source keeps its extra fields out of the way until something is added by hand.
	const sourced = $derived(Boolean(data.topic.source));
	// Anything typed in them, or a save that was refused, means that is what is going on.
	let manual = $derived(
		Boolean(form && 'message' in form) || Object.values(typed?.fields ?? {}).some(Boolean)
	);
	// What is in the name box: after a failed save, what was typed; else what a search on a list
	// did not find, if that is how one got here.
	let name = $derived(typed?.name ?? page.url.searchParams.get('name') ?? '');
	// Something picked from the suggestions that still needs "rank it" or "save for later".
	let chosen = $state<{
		/** An item that is already here, or else a film from TMDB. */
		id?: string;
		tmdbId?: number;
		name: string;
		subtitle: string;
		posterPath: string | null;
	} | null>(null);
	// Null while there is nothing to suggest: too short, not answered yet, or put away.
	let own = $state<{ results: Suggestion[]; problem?: string } | null>(null);
	// TMDB answers on its own time, so that it never holds up what is already here.
	let films = $state<SearchAnswer | null>(null);
	let addForm: HTMLFormElement | undefined = $state();

	async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
		const response = await fetch(url, { signal, headers: { accept: 'application/json' } });
		// "Too many searches" is an answer with something to say.
		if (!response.ok && response.status !== 429) throw new Error(String(response.status));
		return (await response.json()) as T;
	}

	const searchOwn = createSearch<NonNullable<typeof own>>(
		(query, signal) => fetchJson(`${base}/suggest?q=${encodeURIComponent(query)}`, signal),
		(answer) => (own = answer)
	);

	const searchFilms = createSearch<SearchAnswer>(
		(query, signal) => fetchJson(`${base}/suggest/tmdb?q=${encodeURIComponent(query)}`, signal),
		(answer) => (films = answer)
	);

	function search(text: string) {
		searchOwn(text);
		if (data.tmdb) searchFilms(text);
	}

	const showing = $derived(own !== null || Boolean(films?.results.length || films?.problem));
	const count = $derived((own?.results.length ?? 0) + (films?.results.length ?? 0));
	// Both limits say the same thing; once is enough.
	const problems = $derived([...new Set([own?.problem, films?.problem].filter(Boolean))]);
	const announcement = $derived.by(() => {
		if (!showing) return '';
		const found = count === 1 ? '1 suggestion.' : `${count} suggestions.`;
		return [found, ...problems].join(' ');
	});

	const filmLine = (film: Film) =>
		[film.year, film.originalTitle].filter((part) => part !== null).join(' · ');

	async function choose(pick: NonNullable<typeof chosen>) {
		chosen = pick;
		search('');
	}

	/** Puts the suggestions away and moves on to the rest of the form. */
	async function byHand() {
		manual = true;
		search('');
		await tick();
		addForm?.querySelector<HTMLElement>('input[name^="field."], button.primary')?.focus();
	}

	async function unchoose() {
		chosen = null;
		search(name);
		await tick();
		addForm?.querySelector<HTMLElement>('input[name="name"]')?.focus();
	}

	// Only after a pick, so the page doesn't grab the keyboard when it opens.
	const focusIfChosen = (node: HTMLElement) => {
		if (chosen) node.focus();
	};

	onMount(() => {
		if (name && !typed) search(name);
	});

	// A second tap while the first is on its way would add the item twice.
	let sending = $state(false);
	const once = () =>
		enhance(() => {
			sending = true;
			return async ({ update }) => {
				await update();
				sending = false;
			};
		});
</script>

<svelte:head><title>Add · {data.topic.name} · Pecking Order</title></svelte:head>

{#if matches && typed}
	<h1>Is it this one?</h1>
	<form method="post" class="stack" {@attach once()}>
		<input type="hidden" name="name" value={typed.name} />
		<input type="hidden" name="intent" value={typed.intent} />
		{#if typed.tmdbId}
			<input type="hidden" name="tmdbId" value={typed.tmdbId} />
		{/if}
		{#each data.topic.fields as field (field.key)}
			<input type="hidden" name="field.{field.key}" value={fieldValue(typed.fields, field.key)} />
		{/each}
		{#each matches as match (match.id)}
			<button
				class="entry"
				name={typed.tmdbId ? 'linkTo' : 'itemId'}
				value={match.id}
				aria-label="Yes, {match.name}"
				disabled={sending}
			>
				{#if posters}<Poster path={match.posterPath} />{/if}
				<span class="grow">
					<strong>{match.name}</strong>
					<small>{match.subtitle}</small>
				</span>
				<span aria-hidden="true">Yes</span>
			</button>
		{/each}
		<button name="confirmedNew" value="1" disabled={sending}>No, add a new one</button>
		<button class="quiet" name="back" value="1" disabled={sending} onclick={() => (chosen = null)}>
			← Change the name
		</button>
	</form>
{:else}
	<h1>Add to {data.topic.name}</h1>
	<Message {form} />
	<form method="post" class="stack" bind:this={addForm} {@attach once()}>
		{#if chosen}
			{#if chosen.tmdbId}
				<input type="hidden" name="tmdbId" value={chosen.tmdbId} />
			{:else}
				<input type="hidden" name="itemId" value={chosen.id} />
			{/if}
			<input type="hidden" name="name" value={name} />
			<div class="card picked" data-testid="chosen">
				{#if posters}<Poster path={chosen.posterPath} width={60} />{/if}
				<span class="grow">
					<strong>{chosen.name}</strong>
					<small class="muted">{chosen.subtitle}</small>
				</span>
			</div>
		{:else}
			<label>
				Name
				<input
					name="name"
					autocomplete="off"
					required
					maxlength="400"
					bind:value={name}
					oninput={(event) => search(event.currentTarget.value)}
					onkeydown={(event) => {
						if (event.key === 'Escape') search('');
						// With something to pick on screen, or on its way, Enter (Go on a phone) must
						// not add what is half typed. It does what "Add … by hand" does.
						const suggesting = count > 0 || searchOwn.pending() || searchFilms.pending();
						if (event.key === 'Enter' && suggesting && !event.isComposing) {
							event.preventDefault();
							void byHand();
						}
					}}
				/>
			</label>
			<p class="visually-hidden" role="status">{announcement}</p>
			{#if showing}
				<section class="suggestions" aria-label="Suggestions">
					{#if own?.results.length}
						<h2>Already here</h2>
						<ul class="plain">
							{#each own.results as item (item.id)}
								<li>
									{#if item.mine?.kind === 'ranked'}
										<a class="entry" href="{base}/item/{item.id}">
											{#if posters}<Poster path={item.posterPath} />{/if}
											<span class="grow">
												<strong>{item.name}</strong>
												<small>{item.subtitle}</small>
											</span>
											<span class="yours">
												Yours <Rating bucket={item.mine.bucket} score={item.mine.score} inline />
											</span>
										</a>
									{:else}
										<button type="button" class="entry" onclick={() => choose(item)}>
											{#if posters}<Poster path={item.posterPath} />{/if}
											<span class="grow">
												<strong>{item.name}</strong>
												<small>{item.subtitle}</small>
											</span>
											{#if item.mine}<span class="tag">{data.topic.wantLabel}</span>{/if}
										</button>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}
					{#if films?.results.length}
						<h2>From TMDB</h2>
						<ul class="plain">
							{#each films.results as film (film.tmdbId)}
								<li>
									<button
										type="button"
										class="entry"
										onclick={() =>
											choose({
												tmdbId: film.tmdbId,
												name: film.title,
												subtitle: filmLine(film),
												posterPath: film.posterPath
											})}
									>
										<Poster path={film.posterPath} />
										<span class="grow">
											<strong>{film.title}</strong>
											<small>{filmLine(film)}</small>
										</span>
									</button>
								</li>
							{/each}
						</ul>
					{/if}
					{#each problems as problem (problem)}
						<p class="muted problem">{problem}</p>
					{/each}
					<button type="button" class="quiet" onclick={byHand}>Add “{name.trim()}” by hand</button>
				</section>
			{/if}
			{#if sourced && !manual && !showing}
				<button type="button" class="quiet needs-script" onclick={byHand}>
					Add details by hand
				</button>
			{/if}
			{#if data.topic.fields.length}
				<div class={['stack', { tucked: sourced && !manual }]}>
					{#each data.topic.fields as field (field.key)}
						<label>
							{field.label}
							<input
								name="field.{field.key}"
								autocomplete="off"
								inputmode={field.type === 'number' ? 'decimal' : 'text'}
								value={typed ? (fieldValue(typed.fields, field.key) ?? '') : ''}
							/>
						</label>
					{/each}
				</div>
			{/if}
		{/if}
		<div class="row">
			<button class="primary" name="intent" value="rank" disabled={sending} {@attach focusIfChosen}>
				Rank it
			</button>
			<button name="intent" value="want" disabled={sending}>{data.topic.wantLabel}</button>
		</div>
		{#if chosen}
			<button type="button" class="quiet" onclick={unchoose}>Choose something else</button>
		{/if}
	</form>
{/if}

<style>
	/* Only where scripts run: without them there is no way to ask for the fields. */
	@media (scripting: enabled) {
		.tucked {
			display: none;
		}
	}

	@media (scripting: none) {
		.needs-script {
			display: none;
		}
	}

	.suggestions {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.suggestions h2 {
		margin: 0;
		font-size: 14px;
		color: var(--muted);
	}

	.yours {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 14px;
		color: var(--muted);
	}

	.problem {
		margin: 0;
		font-size: 15px;
	}

	.picked {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.picked small {
		display: block;
	}

	.suggestions .entry {
		width: 100%;
		font-weight: 400;
	}
</style>
