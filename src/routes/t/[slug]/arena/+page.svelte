<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import Poster from '#lib/components/Poster.svelte';
	import { focusWhenLive } from '#lib/focus.ts';
	import { postAction } from '#lib/post-action.ts';
	import { pairKey, pickPair, type Pair } from '#lib/ranking/arena.ts';
	import { BUCKETS } from '#lib/ranking/engine.ts';
	import type { ArenaItem, ArenaList, Move, Winner } from '#lib/server/arena.ts';

	let { data } = $props();

	type Answered = { list: ArenaList } & ({ kind: 'saved'; move: Move | null } | { kind: 'stale' });
	type Undone = { list: ArenaList } & (
		{ kind: 'undone' | 'gone' } | { kind: 'refused'; message: string }
	);

	/** How long a new screen ignores taps, so that a double tap can't answer the next pair. */
	const SETTLE_MS = 400;

	const inOrder = (list: ArenaList) => BUCKETS.flatMap((bucket) => list[bucket]);
	// A visit begins with the page: what was shown, answered and moved since.
	const first = untrack(() => data.list);
	const startRanks = new Map(inOrder(first).map((item) => [item.id, item.rank]));

	let list = $state.raw(first);
	let current = $state.raw<Pair | null>(null);
	const shown = new SvelteSet<string>();
	/** The answers that can still be taken back, oldest first. */
	let history = $state.raw<{ id: string; pair: Pair }[]>([]);
	let answered = $state(0);
	let wider = $state(false);
	let stopped = $state(false);
	let failure = $state.raw<{ message: string; retry: boolean; again: () => void } | null>(null);
	let notice = $state('');
	// The pair is picked by the script, so the server's page has none.
	let turn = $state(0);
	let busy = $state(false);
	let settled = $state(false);
	/** Names the answer to the pair on screen, so that sending it twice counts once. */
	let answerId = '';
	let timer: ReturnType<typeof setTimeout> | undefined;

	const items = $derived(new Map(inOrder(list).map((item) => [item.id, item])));
	const sides = $derived.by(() => {
		if (!current) return null;
		return [
			['higher', items.get(current.higherId)!],
			['lower', items.get(current.lowerId)!]
		] satisfies [Winner, ArenaItem][];
	});
	const more = $derived(pickPair(list, shown, () => 0, true) !== null);
	const moved = $derived(
		answered
			? inOrder(list).flatMap((item) => {
					const from = startRanks.get(item.id);
					return from && from !== item.rank ? [{ ...item, from }] : [];
				})
			: []
	);
	const waiting = $derived(busy || !settled);

	onMount(() => {
		next();
		return () => clearTimeout(timer);
	});

	/** A random id. `crypto.randomUUID` is missing on an app served over plain HTTP. */
	function newId(): string {
		const hex = [...crypto.getRandomValues(new Uint8Array(16))]
			.map((byte, i) => (i === 6 ? (byte & 15) | 64 : i === 8 ? (byte & 63) | 128 : byte))
			.map((byte) => byte.toString(16).padStart(2, '0'))
			.join('');
		return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
	}

	/** Shows a new screen, and takes no taps on it for a moment. */
	function redraw() {
		turn++;
		settled = false;
		clearTimeout(timer);
		timer = setTimeout(() => (settled = true), SETTLE_MS);
	}

	function present(pair: Pair | null) {
		current = pair;
		if (pair) shown.add(pairKey(pair.higherId, pair.lowerId));
		answerId = newId();
		redraw();
	}

	const next = () => present(pickPair(list, shown, Math.random, wider));

	/** Whether the two are still in that group in that order. */
	function stands({ bucket, higherId, lowerId }: Pair): boolean {
		const ids = list[bucket].map((item) => item.id);
		return ids.includes(higherId) && ids.indexOf(lowerId) > ids.indexOf(higherId);
	}

	async function send<T>(action: string, fields: Record<string, string>, use: (data: T) => void) {
		busy = true;
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		const posted = await postAction<T>(action, body);
		busy = false;
		if (posted.kind === 'done') {
			failure = null;
			use(posted.data);
		} else if (posted.kind === 'failed') {
			failure = {
				message: posted.message,
				retry: posted.retry,
				again: () => void send(action, fields, use)
			};
			redraw();
		}
	}

	function reply(winner: Winner) {
		if (!current || waiting) return;
		const pair = current;
		const id = answerId;
		const fields = {
			id,
			bucket: pair.bucket,
			higher: pair.higherId,
			lower: pair.lowerId,
			winner
		};
		void send<Answered>('?/answer', fields, (result) => {
			list = result.list;
			if (result.kind === 'stale') {
				notice = 'Your list changed.';
			} else {
				history = [...history, { id, pair }];
				answered++;
				const move = result.move;
				notice = move ? `${move.name} moved from #${move.from} to #${move.to}` : '';
			}
			next();
			if (result.kind === 'stale' && current) notice += ' Here is another pair.';
		});
	}

	function skip() {
		if (waiting) return;
		notice = '';
		next();
	}

	function undo() {
		const last = history.at(-1);
		if (!last || waiting) return;
		void send<Undone>('?/undo', { id: last.id }, (result) => {
			list = result.list;
			if (result.kind === 'refused') {
				// What came before it can't be taken back either.
				history = [];
				notice = result.message;
				if (current && stands(current)) present(current);
				else next();
				return;
			}
			history = history.slice(0, -1);
			answered--;
			notice = result.kind === 'undone' ? 'Answer taken back.' : 'That answer is already gone.';
			// Its question comes back; the one it was taken from can be asked later.
			if (current) shown.delete(pairKey(current.higherId, current.lowerId));
			if (stands(last.pair)) present(last.pair);
			else next();
		});
	}

	function keepGoing() {
		if (waiting) return;
		wider = true;
		notice = '';
		next();
	}

	function stop() {
		if (waiting) return;
		stopped = true;
		notice = '';
		redraw();
	}
</script>

<svelte:head><title>You sure? · {data.topic.name} · Pecking Order</title></svelte:head>

<noscript><p class="alert">The arena needs JavaScript.</p></noscript>

{#snippet summary()}
	<div class="card summary" data-testid="summary">
		<p>{answered} {answered === 1 ? 'matchup' : 'matchups'} answered.</p>
		{#if moved.length}
			<ul>
				{#each moved as item (item.id)}
					<li>{item.name} moved from #{item.from} to #{item.rank}</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">Nothing moved.</p>
		{/if}
	</div>
{/snippet}

{#snippet back()}
	<a class="button" href="/t/{data.topic.slug}">Back to {data.topic.name}</a>
{/snippet}

<div class="arena" data-testid="arena" data-turn={turn}>
	<p class="notice" role="status">{notice}</p>

	{#if failure}
		{#key turn}
			<h1 tabindex="-1" {@attach focusWhenLive}>Not saved</h1>
		{/key}
		<p class="alert" role="alert">{failure.message}</p>
		<div class="stack">
			{#if failure.retry}
				<p class="muted">Trying again never counts an answer twice.</p>
				<button class="primary" disabled={waiting} onclick={failure.again}>Try again</button>
			{/if}
			{@render back()}
		</div>
	{:else if stopped}
		{#key turn}
			<h1 tabindex="-1" {@attach focusWhenLive}>Your matchups</h1>
		{/key}
		{@render summary()}
		<div class="stack">{@render back()}</div>
	{:else if sides}
		{#key turn}
			<h1 tabindex="-1" {@attach focusWhenLive}>Which do you prefer?</h1>
		{/key}
		<div class="versus">
			{#each sides as [side, item] (side)}
				<button data-testid={side} disabled={waiting} onclick={() => reply(side)}>
					{#if data.topic.posters}<Poster
							path={item.posterPath}
							source={item.source}
							width={92}
						/>{/if}
					<strong>{item.name}</strong>
					<small>{item.subtitle}</small>
					<small>#{item.rank}</small>
				</button>
			{/each}
		</div>
		<div class="stack">
			<button disabled={waiting} onclick={() => reply('tie')}>Too close to call</button>
			<div class="row">
				<button disabled={waiting} onclick={skip}>Skip</button>
				<button
					class={['quiet', { none: !history.length }]}
					disabled={waiting || !history.length}
					onclick={undo}
				>
					Undo
				</button>
				<button class="quiet" disabled={waiting} onclick={stop}>Stop</button>
			</div>
		</div>
	{:else if turn}
		{#key turn}
			<h1 tabindex="-1" {@attach focusWhenLive}>You’re sure!</h1>
		{/key}
		{@render summary()}
		<div class="stack">
			{#if more}
				<button class="primary" disabled={waiting} onclick={keepGoing}>Keep going</button>
			{/if}
			<button
				class={['quiet', { none: !history.length }]}
				disabled={waiting || !history.length}
				onclick={undo}
			>
				Undo
			</button>
			{@render back()}
		</div>
	{/if}
</div>

<style>
	/* Holds its height, so that nothing shifts under a finger when there is something to say. */
	.notice {
		min-height: 3em;
		display: flex;
		align-items: flex-end;
		margin: 4px 0 0;
		font-weight: 600;
		color: var(--accent);
	}

	.versus {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 10px;
		margin-bottom: 12px;
	}

	.versus button {
		flex-direction: column;
		justify-content: flex-start;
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

	/* The moment's wait after each screen is not worth a flicker. */
	button:disabled {
		opacity: 1;
	}

	button.none {
		opacity: 0.5;
	}

	.summary {
		margin-bottom: 16px;
	}

	.summary p {
		margin: 0;
	}

	.summary ul {
		margin: 8px 0 0;
		padding-left: 20px;
	}
</style>
