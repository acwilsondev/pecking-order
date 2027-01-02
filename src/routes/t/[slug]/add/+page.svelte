<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import Message from '#lib/components/Message.svelte';
	import Poster from '#lib/components/Poster.svelte';
	import { fieldValue } from '#lib/format.ts';
	import { createSearch } from '#lib/search.ts';
	import type { SearchAnswer } from '#lib/server/sources.ts';
	import type { Suggestion } from '#lib/server/suggest.ts';
	import { SOURCE_INFO } from '#lib/sources.ts';
	let { data, form } = $props();

	const matches = $derived(form?.matches ?? null);
	const typed = $derived(form && 'fields' in form ? form : null);

	const base = $derived(`/t/${data.topic.slug}`);
	const posters = $derived(Boolean(data.topic.source));
	const info = $derived(data.topic.source ? SOURCE_INFO[data.topic.source] : null);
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
		/** An item that is already here, or else one from the topic’s source. */
		id?: string;
		sourceId?: string;
		name: string;
		subtitle: string;
		posterPath: string | null;
		source: Suggestion['source'];
	} | null>(null);
	// Null while there is nothing to suggest: too short, not answered yet, or put away.
	let own = $state<{ results: Suggestion[]; problem?: string } | null>(null);
	// The source answers on its own time, so that it never holds up what is already here.
	let found = $state<SearchAnswer | null>(null);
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

	const searchSource = $derived(
		createSearch<SearchAnswer>(
			(query, signal) => fetchJson(`${base}/suggest/source?q=${encodeURIComponent(query)}`, signal),
			(answer) => (found = answer),
			info?.pauseMs,
			info?.minLength
		)
	);

	function search(text: string) {
		searchOwn(text);
		if (data.searchable) searchSource(text);
	}

	const showing = $derived(own !== null || Boolean(found?.results.length || found?.problem));
	const count = $derived((own?.results.length ?? 0) + (found?.results.length ?? 0));
	// Both limits say the same thing; once is enough.
	const problems = $derived([...new Set([own?.problem, found?.problem].filter(Boolean))]);
	const announcement = $derived.by(() => {
		if (!showing) return '';
		const found = count === 1 ? '1 suggestion.' : `${count} suggestions.`;
		return [found, ...problems].join(' ');
	});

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
		{#if typed.sourceId}
			<input type="hidden" name="sourceId" value={typed.sourceId} />
		{/if}
		{#each data.topic.fields as field (field.key)}
			<input type="hidden" name="field.{field.key}" value={fieldValue(typed.fields, field.key)} />
		{/each}
		{#each matches as match (match.id)}
			<button
				class="entry"
				name={typed.sourceId ? 'linkTo' : 'itemId'}
				value={match.id}
				aria-label="Yes, {match.name}"
				disabled={sending}
			>
				{#if posters}<Poster path={match.posterPath} source={match.source} />{/if}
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
			{#if chosen.sourceId}
				<input type="hidden" name="sourceId" value={chosen.sourceId} />
			{:else}
				<input type="hidden" name="itemId" value={chosen.id} />
			{/if}
			<input type="hidden" name="name" value={name} />
			<div class="card picked" data-testid="chosen">
				{#if posters}<Poster path={chosen.posterPath} source={chosen.source} width={60} />{/if}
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
						const suggesting = count > 0 || searchOwn.pending() || searchSource.pending();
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
											{#if posters}<Poster path={item.posterPath} source={item.source} />{/if}
											<span class="grow">
												<strong>{item.name}</strong>
												<small>{item.subtitle}</small>
											</span>
											<span class="score">Your #{item.mine.rank}</span>
										</a>
									{:else}
										<button type="button" class="entry" onclick={() => choose(item)}>
											{#if posters}<Poster path={item.posterPath} source={item.source} />{/if}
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
					{#if found?.results.length && data.topic.source}
						<h2>From {info?.name}</h2>
						<ul class="plain">
							{#each found.results as result (result.sourceId)}
								<li>
									<button
										type="button"
										class="entry"
										onclick={() =>
											choose({
												sourceId: result.sourceId,
												name: result.title,
												subtitle: result.line,
												posterPath: result.posterPath,
												source: data.topic.source
											})}
									>
										<Poster path={result.posterPath} source={data.topic.source} />
										<span class="grow">
											<strong>{result.title}</strong>
											<small>{result.line}</small>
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
