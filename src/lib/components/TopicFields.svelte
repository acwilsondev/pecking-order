<script lang="ts">
	import type { Topic } from '#lib/server/db/schema.ts';

	let { topic, tmdbReady }: { topic?: Topic; tmdbReady: boolean } = $props();
	// Already on, it stays choosable without a key: a disabled choice would not be sent back.
	const tmdbAllowed = $derived(tmdbReady || topic?.source === 'tmdb');

	// The existing fields and a few empty rows; saving again offers more, up to eight.
	const rows = $derived(Math.min(8, (topic?.fields.length ?? 0) + (topic ? 2 : 3)));
</script>

<label>
	Name
	<input name="name" autocomplete="off" placeholder="Movies" required value={topic?.name ?? ''} />
</label>
<label>
	Icon <span class="muted">(an emoji)</span>
	<input name="icon" autocomplete="off" placeholder="🎬" required value={topic?.icon ?? ''} />
</label>
<label>
	Ranked list is called
	<input
		name="doneLabel"
		autocomplete="off"
		placeholder="Watched"
		required
		value={topic?.doneLabel ?? ''}
	/>
</label>
<label>
	Want list is called
	<input
		name="wantLabel"
		autocomplete="off"
		placeholder="Want to watch"
		required
		value={topic?.wantLabel ?? ''}
	/>
</label>
<label>
	Source
	<select name="source">
		<option value="" selected={!topic?.source}>None</option>
		<option value="tmdb" selected={topic?.source === 'tmdb'} disabled={!tmdbAllowed}>TMDB</option>
		<option value="openlibrary" selected={topic?.source === 'openlibrary'}>Open Library</option>
	</select>
</label>
{#if !tmdbReady}
	<p class="muted">
		TMDB needs a key. <a class="link" href="/admin/connections">Set it up under Connections</a>
	</p>
{:else}
	<p class="muted">
		With TMDB, films can be picked from a search, and get Release year and Director.
	</p>
{/if}
<p class="muted">
	With Open Library, books can be picked from a search, and get Author and First published.
</p>
<p class="muted">Extra fields, such as city or year. A removed field goes when you save.</p>
<!-- Made again from what is stored after a save, so a mark never moves to another field. -->
{#key JSON.stringify(topic?.fields)}
	{#each { length: rows }, i (i)}
		{const field = $derived(topic?.fields[i])}
		<div class="row">
			<input type="hidden" name="field.{i}.key" value={field?.key ?? ''} />
			<label class="wide">
				Field {i + 1} name
				<input
					name="field.{i}.label"
					autocomplete="off"
					placeholder={!topic && i === 0 ? 'Release year' : undefined}
					value={field?.label ?? ''}
				/>
			</label>
			<label>
				Field {i + 1} type
				<select name="field.{i}.type">
					<option value="text" selected={field?.type !== 'number'}>Text</option>
					<option value="number" selected={field?.type === 'number'}>Number</option>
				</select>
			</label>
			{#if field}
				<!-- A tick box that looks like a button: it works with no script, and can be undone. -->
				<label class="remove">
					<input type="checkbox" name="field.{i}.remove" aria-label="Remove {field.label}" />
					<span class="ask" aria-hidden="true">Remove {field.label}</span>
					<span class="gone" aria-hidden="true">{field.label} goes when you save · Keep it</span>
				</label>
			{/if}
		</div>
	{/each}
{/key}

<style>
	/* An emoji keeps its colours whatever the text colour, so it is faded instead. */
	input[name='icon']::placeholder {
		opacity: 0.4;
	}

	.wide {
		flex: 2;
	}

	.row > .remove {
		position: relative;
		flex: 1 0 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 48px;
		padding: 8px 18px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--box);
		color: var(--danger);
		cursor: pointer;
	}

	/* Unseen, but over the whole button, so that it is what a tap lands on. */
	.remove input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}

	.remove:has(:focus-visible) {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}

	.remove:has(:checked) {
		background: var(--danger-bg);
		border-style: dashed;
		border-color: var(--danger);
	}

	.remove:not(:has(:checked)) .gone,
	.remove:has(:checked) .ask {
		display: none;
	}
</style>
