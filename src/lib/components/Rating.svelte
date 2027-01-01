<script lang="ts">
	// How good something was, as whoever is looking chose to see it. Every rating shows with this.
	import { page } from '$app/state';
	import { formatScore } from '#lib/format.ts';
	import type { Bucket } from '#lib/ranking/engine.ts';
	import { MOODS } from '#lib/ratings.ts';

	let {
		bucket,
		score,
		inline = false,
		big = false
	}: {
		bucket: Bucket;
		/** Null while the list is too short for scores: everyone sees the mood then. */
		score: number | null;
		/** Face beside its word, to sit in a line of text. */
		inline?: boolean;
		big?: boolean;
	} = $props();

	const number = $derived(page.data.user?.ratingDisplay === 'mood' ? null : score);
	const mouths: Record<Bucket, string> = {
		liked: 'M7.5 14.5q4.5 4.5 9 0',
		fine: 'M8 15.5h8',
		disliked: 'M7.5 17q4.5-4.5 9 0'
	};
</script>

<span class={['rating', bucket, { inline, big }]} data-testid="rating">
	{#if number !== null}
		<span class="score" data-testid="score">{formatScore(number)}</span>
	{:else}
		<svg viewBox="0 0 24 24" aria-hidden="true">
			<circle cx="12" cy="12" r="10" />
			<path d="M8.5 9v1M15.5 9v1" />
			<path d={mouths[bucket]} />
		</svg>
		<span class="mood">{MOODS[bucket]}</span>
	{/if}
</span>

<style>
	.rating {
		display: inline-flex;
		flex: none;
		flex-direction: column;
		align-items: center;
		min-width: 3.6rem;
		white-space: nowrap;
		line-height: 1.2;
	}

	.inline {
		flex-direction: row;
		gap: 4px;
		min-width: 0;
		vertical-align: middle;
	}

	.score {
		font-weight: 800;
		font-size: 19px;
		font-variant-numeric: tabular-nums;
		color: var(--accent);
	}

	.inline .score {
		font-size: inherit;
	}

	.big .score {
		font-size: 56px;
		line-height: 1.1;
	}

	svg {
		width: 26px;
		height: 26px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
	}

	.inline svg {
		width: 20px;
		height: 20px;
	}

	.big svg {
		width: 64px;
		height: 64px;
	}

	.mood {
		font-size: 12px;
		font-weight: 600;
	}

	.inline .mood {
		font-size: 14px;
	}

	.big .mood {
		font-size: 19px;
	}

	.liked svg,
	.liked .mood {
		color: var(--positive);
	}

	.fine svg,
	.fine .mood {
		color: var(--neutral);
	}

	.disliked svg,
	.disliked .mood {
		color: var(--negative);
	}
</style>
