<script module lang="ts">
	import type { ItemState } from '#lib/server/rankings.ts';

	/** What a card of somebody else's rating says of you, and what it needs to change it. */
	export type CardState = {
		/** Left out when the item is on none of your lists. */
		state: ItemState | undefined;
		/** What the topic calls saving for later. */
		wantLabel: string;
		/** False in an archived topic: your state shows, without buttons. */
		open: boolean;
		/** The query of the page the card is on, which its `want` and `unwant` actions keep. */
		query: string;
		/** The address of this card, to come back to after ranking. */
		back: string;
	};
</script>

<script lang="ts">
	// One item and somebody's rating of it. On somebody else's lists it also shows your own state.
	// Lists use it now; profiles and the feed are to use it too.
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import Poster from './Poster.svelte';
	import Rating from './Rating.svelte';
	import { subtitle } from '#lib/format.ts';
	import type { Bucket } from '#lib/ranking/engine.ts';
	import type { FieldDef, Item } from '#lib/server/db/schema.ts';

	let {
		item,
		fields,
		slug,
		posters = false,
		rank,
		rating,
		note = '',
		ago,
		yours
	}: {
		item: Pick<Item, 'id' | 'name' | 'fields' | 'posterPath' | 'source'>;
		fields: FieldDef[];
		/** The topic's. */
		slug: string;
		posters?: boolean;
		/** Its place in the list, left out where there is no list. */
		rank?: number;
		rating: { bucket: Bucket; score: number | null };
		note?: string;
		ago?: string;
		yours?: CardState;
	} = $props();

	/** How long a card that has just changed ignores taps: the button under the finger is new. */
	const SETTLE_MS = 400;

	const href = $derived(`/t/${slug}/item/${item.id}`);
	let card = $state<HTMLElement>();
	let sending = false;
	let changed = 0;
	// The last save got no answer from the app.
	let unsaved = $state(false);

	// A tap has a count of clicks and a key press none; a key pressed again was meant.
	function guard(event: MouseEvent) {
		if (event.detail && Date.now() - changed < SETTLE_MS) event.preventDefault();
	}

	const inPlace = () =>
		enhance(({ cancel }) => {
			if (sending) return cancel();
			sending = true;
			unsaved = false;
			return async ({ result, update }) => {
				// No signal, or the server failed. Loading the list again would fail too, and then the
				// browser's own error page takes the place of the app.
				if (result.type === 'error') {
					unsaved = true;
					sending = false;
					return;
				}
				// After a refusal too: the item may be gone.
				if (result.type !== 'redirect') await refreshAll();
				// Somebody typing or tapping elsewhere meanwhile keeps their place.
				const focused = document.activeElement;
				const elsewhere = focused && focused !== document.body && !card?.contains(focused);
				// Applying a success moves the focus to the page, so it is left out then. Without going
				// anywhere, so the scroll and the search stay.
				if (!(elsewhere && result.type === 'success')) {
					await update({ navigate: false, refreshAll: false });
				}
				sending = false;
				changed = Date.now();
				if (elsewhere) return;
				await tick();
				// The button that was used has gone; the next one takes its place.
				card?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
			};
		});
</script>

{#snippet inside()}
	{#if rank}<span class="position" data-testid="rank">{rank}</span>{/if}
	{#if posters}<Poster path={item.posterPath} source={item.source} />{/if}
	<span class="grow">
		{#if yours}
			<!-- Its area is stretched over the card, so a tap anywhere else opens the item. -->
			<a class="open" {href}><strong data-testid="name">{item.name}</strong></a>
		{:else}
			<strong data-testid="name">{item.name}</strong>
		{/if}
		<small>{subtitle(fields, item.fields)}</small>
		{#if ago}<small>{ago}</small>{/if}
		{#if note}<span class="note">{note}</span>{/if}
	</span>
	<Rating bucket={rating.bucket} score={rating.score} />
{/snippet}

{#if !yours}
	<a class="entry" {href}>{@render inside()}</a>
{:else}
	{const state = $derived(yours.state)}
	<div class="card-entry" bind:this={card}>
		<div class="entry">{@render inside()}</div>
		<div class="yours">
			{#if state?.kind === 'rated'}
				<span>Your rating <Rating bucket={state.bucket} score={state.score} inline /></span>
			{:else}
				{#if state?.kind === 'want'}
					<span>On your {yours.wantLabel} list</span>
				{/if}
				{#if yours.open}
					<div class="row">
						<a
							class="button primary"
							href="/t/{slug}/rank/{item.id}?from={encodeURIComponent(yours.back)}"
							aria-label="Rate this: {item.name}"
						>
							Rate this
						</a>
						<!-- The fragment brings a page without a script back to the card. -->
						<form
							method="post"
							action="?/{state ? 'unwant' : 'want'}&{yours.query}#item-{item.id}"
							{@attach inPlace()}
						>
							<input type="hidden" name="itemId" value={item.id} />
							<button
								onclick={guard}
								aria-label={state ? `Remove ${item.name}` : `${yours.wantLabel}: ${item.name}`}
							>
								{state ? 'Remove' : yours.wantLabel}
							</button>
						</form>
					</div>
					{#if unsaved}
						<p class="alert" role="alert">Not saved. Check your connection and try again.</p>
					{/if}
				{/if}
			{/if}
		</div>
	</div>
{/if}

<style>
	.card-entry {
		position: relative;
		background: var(--box);
		border: 1px solid var(--line);
		border-radius: 14px;
	}

	.card-entry .entry {
		background: none;
		border: none;
	}

	.open {
		display: flex;
		align-items: center;
		min-height: 44px;
		color: var(--text);
	}

	.open::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: 14px;
	}

	.yours {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 0 14px 10px;
		font-size: 15px;
		color: var(--muted);
	}

	.yours:empty {
		display: none;
	}

	/* Above the stretched link, so that these are what a tap on them reaches. */
	.row {
		position: relative;
		z-index: 1;
		font-size: 17px;
		color: var(--text);
	}

	.alert {
		position: relative;
		z-index: 1;
		margin: 0;
	}

	.row .primary {
		color: var(--on-accent);
	}

	button {
		width: 100%;
	}
</style>
