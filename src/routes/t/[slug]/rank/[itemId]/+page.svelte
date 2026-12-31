<script lang="ts">
	import { onMount } from 'svelte';
	import { applyAction, deserialize, enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import DetailsFields from '#lib/components/DetailsFields.svelte';
	import Message from '#lib/components/Message.svelte';
	import Poster from '#lib/components/Poster.svelte';
	import { formatScore } from '#lib/format.ts';
	import { answer, opponentIndex, start, type Bucket, type Result } from '#lib/ranking/engine.ts';

	let { data, form } = $props();

	const feelings: [Bucket, string][] = [
		['liked', 'Liked it'],
		['fine', 'It was fine'],
		['disliked', "Didn't like it"]
	];

	type Placed = {
		rank: number;
		total: number;
		score: number | null;
		note: string;
		doneOn: string | null;
	};

	let step = $state<'feeling' | 'matchup' | 'saving' | 'failed' | 'done'>('feeling');
	let bucket = $state<Bucket>('liked');
	// Only the answers are kept; the placement follows from them, which makes Undo simple.
	let results = $state<{ opponentId: string; result: Result }[]>([]);
	let placed = $state<Placed>();
	let problem = $state('');
	// Why the last save failed, and whether sending it again could work.
	let failure = $state({ message: '', retry: true });
	// Before the script runs, a tap on a choice would do nothing.
	let ready = $state(false);
	onMount(() => void (ready = true));

	const order = $derived(data.orders[bucket]);
	const placement = $derived(results.reduce((p, a) => answer(p, a.result), start(order.length)));
	const opponent = $derived(order[opponentIndex(placement) ?? -1]);

	const focus = (node: HTMLElement) => node.focus();

	function choose(feeling: Bucket) {
		bucket = feeling;
		results = [];
		problem = '';
		if (data.orders[feeling].length) step = 'matchup';
		else void save();
	}

	function reply(result: Result) {
		if (!opponent) return;
		results.push({ opponentId: opponent.id, result });
		if (opponentIndex(placement) === null) void save();
	}

	function undo() {
		if (results.length) results.pop();
		else step = 'feeling';
	}

	async function save() {
		step = 'saving';
		const body = new FormData();
		body.set('bucket', bucket);
		body.set('answers', JSON.stringify(results));
		let response: Response;
		let text: string;
		try {
			response = await fetch('?/save', {
				method: 'POST',
				body,
				headers: { 'x-sveltekit-action': 'true', accept: 'application/json' }
			});
			text = await response.text();
		} catch {
			return fail("The server couldn't be reached. Your answers are still here.", true);
		}

		let result: ReturnType<typeof deserialize>;
		try {
			result = deserialize(text);
		} catch {
			// Not an answer from the app: a proxy's error page, say.
			return fail('The server had a problem. Your answers are still here.', true);
		}
		if (result.type === 'redirect') return await applyAction(result);
		if (result.type === 'failure') {
			return fail(String(result.data?.message ?? "That couldn't be saved."), false);
		}
		if (result.type === 'error') {
			const status = result.status ?? response.status;
			return status >= 500
				? fail('The server had a problem. Your answers are still here.', true)
				: fail(result.error?.message ?? "That couldn't be saved.", false);
		}
		if (result.data?.stale) {
			await refreshAll();
			problem = 'Your list changed. Start this one again.';
			results = [];
			step = 'feeling';
		} else {
			placed = result.data!.placed as Placed;
			step = 'done';
		}
	}

	function fail(message: string, retry: boolean) {
		failure = { message, retry };
		step = 'failed';
	}
</script>

<svelte:head><title>{data.item.name} · Pecking Order</title></svelte:head>

<noscript><p class="alert">Ranking needs JavaScript.</p></noscript>

{#if step === 'feeling'}
	{#if problem}<p class="alert" role="alert">{problem}</p>{/if}
	<p class="muted">{data.item.name}</p>
	<h1 tabindex="-1" {@attach focus}>How was it?</h1>
	<div class="stack">
		{#each feelings as [value, label] (value)}
			<button class="big" disabled={!ready} onclick={() => choose(value)}>{label}</button>
		{/each}
	</div>
{:else if step === 'matchup' && opponent}
	{#key results.length}
		<h1 tabindex="-1" {@attach focus}>Which did you prefer?</h1>
	{/key}
	<div class="versus">
		<button data-testid="new-item" onclick={() => reply('new')}>
			{#if data.topic.posters}<Poster path={data.item.posterPath} width={92} />{/if}
			<strong>{data.item.name}</strong>
			<small>{data.item.subtitle}</small>
		</button>
		<button data-testid="opponent" onclick={() => reply('existing')}>
			{#if data.topic.posters}<Poster path={opponent.posterPath} width={92} />{/if}
			<strong data-testid="opponent-name">{opponent.name}</strong>
			<small>{opponent.subtitle}</small>
		</button>
	</div>
	<div class="row">
		<button onclick={() => reply('tie')}>Too close to call</button>
		<button class="quiet" onclick={undo}>Undo</button>
	</div>
{:else if step === 'saving'}
	<h1 tabindex="-1" {@attach focus}>Saving…</h1>
{:else if step === 'failed'}
	<h1 tabindex="-1" {@attach focus}>Not saved</h1>
	<p class="alert" role="alert">{failure.message}</p>
	<div class="stack">
		{#if failure.retry}
			<button class="primary" onclick={save}>Try again</button>
		{/if}
		<a class="button" href="/t/{data.topic.slug}">Back to {data.topic.name}</a>
	</div>
{:else if step === 'done' && placed}
	<h1 tabindex="-1" {@attach focus}>{data.item.name}</h1>
	<div class="card placed" data-testid="placed">
		{#if data.topic.posters}<Poster path={data.item.posterPath} width={92} />{/if}
		{#if placed.score !== null}
			<span class="big-score">{formatScore(placed.score)}</span>
		{/if}
		<span>#{placed.rank} of {placed.total} in {data.topic.name}</span>
		{#if placed.score === null}
			<span class="muted">Scores show once you have ranked 5.</span>
		{/if}
	</div>

	<Message {form} />
	<form
		method="post"
		action="?/details"
		class="stack"
		{@attach enhance(
			() =>
				({ update }) =>
					update({ reset: false })
		)}
	>
		<DetailsFields note={placed.note} doneOn={placed.doneOn} />
		<button>Save note</button>
	</form>
	<div class="stack after">
		<a class="button primary" href="/t/{data.topic.slug}">Back to {data.topic.name}</a>
		<a class="button quiet" href="/t/{data.topic.slug}/add">Add another</a>
	</div>
{/if}

<style>
	.big {
		min-height: 64px;
		font-size: 19px;
	}

	.versus {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 10px;
		margin-bottom: 12px;
	}

	.versus button {
		flex-direction: column;
		min-height: 160px;
		padding: 14px 10px;
		text-align: center;
		border-width: 2px;
		font-size: 19px;
	}

	.versus small {
		font-weight: 400;
		font-size: 15px;
		color: var(--muted);
	}

	.placed {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		margin-bottom: 16px;
	}

	.big-score {
		font-size: 56px;
		font-weight: 800;
		line-height: 1.1;
		color: var(--accent);
	}

	.after {
		margin-top: 20px;
	}
</style>
