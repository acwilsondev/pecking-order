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
<p class="muted">Extra fields, such as city or year. Clear a name to remove the field.</p>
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
	</div>
{/each}

<style>
	/* An emoji keeps its colours whatever the text colour, so it is faded instead. */
	input[name='icon']::placeholder {
		opacity: 0.4;
	}

	.wide {
		flex: 2;
	}
</style>
