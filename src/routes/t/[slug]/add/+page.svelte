<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import Message from '#lib/components/Message.svelte';
	import { fieldValue } from '#lib/format.ts';
	import { createSearch } from '#lib/search.ts';
	import type { Suggestion } from '#lib/server/suggest.ts';
	let { data, form } = $props();

	const matches = $derived(form?.matches ?? null);
	const typed = $derived(form && 'fields' in form ? form : null);

	const base = $derived(`/t/${data.topic.slug}`);
	// What is in the name box; after a failed save, what was typed.
	let name = $derived(typed?.name ?? '');
	// Something picked from the suggestions that still needs "rank it" or "save for later".
	let chosen = $state<{ id: string; name: string; subtitle: string } | null>(null);
	// Null while there is nothing to suggest: too short, not answered yet, or put away.
	let own = $state<Suggestion[] | null>(null);
	let addForm: HTMLFormElement | undefined = $state();

	async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
		const response = await fetch(url, { signal, headers: { accept: 'application/json' } });
		if (!response.ok) throw new Error(String(response.status));
		return (await response.json()) as T;
	}

	const searchOwn = createSearch<{ results: Suggestion[] }>(
		(query, signal) => fetchJson(`${base}/suggest?q=${encodeURIComponent(query)}`, signal),
		(answer) => (own = answer && answer.results)
	);

	const search = (text: string) => searchOwn(text);

	const announcement = $derived(
		own === null ? '' : own.length === 1 ? '1 suggestion.' : `${own.length} suggestions.`
	);

	async function choose(pick: NonNullable<typeof chosen>) {
		chosen = pick;
		search('');
	}

	/** Puts the suggestions away and moves on to the rest of the form. */
	async function byHand() {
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
		{#each data.topic.fields as field (field.key)}
			<input type="hidden" name="field.{field.key}" value={fieldValue(typed.fields, field.key)} />
		{/each}
		{#each matches as match (match.id)}
			<button
				class="entry"
				name="itemId"
				value={match.id}
				aria-label="Yes, {match.name}"
				disabled={sending}
			>
				<span class="grow">
					<strong>{match.name}</strong>
					<small>{match.subtitle}</small>
				</span>
				<span aria-hidden="true">Yes</span>
			</button>
		{/each}
		<button name="confirmedNew" value="1" disabled={sending}>No, add a new one</button>
		<button class="quiet" name="back" value="1" disabled={sending}>← Change the name</button>
	</form>
{:else}
	<h1>Add to {data.topic.name}</h1>
	<Message {form} />
	<form method="post" class="stack" bind:this={addForm} {@attach once()}>
		{#if chosen}
			<input type="hidden" name="itemId" value={chosen.id} />
			<input type="hidden" name="name" value={name} />
			<div class="card" data-testid="chosen">
				<strong>{chosen.name}</strong>
				<small class="muted">{chosen.subtitle}</small>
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
					}}
				/>
			</label>
			<p class="visually-hidden" role="status">{announcement}</p>
			{#if own !== null}
				<section class="suggestions" aria-label="Suggestions">
					{#if own.length}
						<h2>Already here</h2>
						<ul class="plain">
							{#each own as item (item.id)}
								<li>
									{#if item.mine?.kind === 'ranked'}
										<a class="entry" href="{base}/item/{item.id}">
											<span class="grow">
												<strong>{item.name}</strong>
												<small>{item.subtitle}</small>
											</span>
											<span class="score">Your #{item.mine.rank}</span>
										</a>
									{:else}
										<button type="button" class="entry" onclick={() => choose(item)}>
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
					<button type="button" class="quiet" onclick={byHand}>Add “{name.trim()}” by hand</button>
				</section>
			{/if}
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

	.suggestions .entry {
		width: 100%;
		font-weight: 400;
	}
</style>
