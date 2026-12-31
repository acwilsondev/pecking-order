<script lang="ts">
	import { enhance } from '$app/forms';
	import Message from '#lib/components/Message.svelte';

	let { data, form } = $props();

	const status = {
		ok: 'Connected',
		refused: 'TMDB refused this key. Replace it',
		unreachable: 'TMDB couldn’t be reached last time'
	};
</script>

<svelte:head><title>Connections · Pecking Order</title></svelte:head>

<p><a class="link" href="/admin">← Admin</a></p>
<h1>Connections</h1>
<Message {form} />

<section class="card stack">
	<h2>The Movie Database (TMDB)</h2>
	{#if data.tmdb}
		<p data-testid="tmdb-status">
			{status[data.tmdb.status]}, key ending in <strong>{data.tmdb.lastFour}</strong>
		</p>
	{:else}
		<p class="muted">
			Get a free key in your <a href="https://www.themoviedb.org/settings/api" rel="noreferrer">
				TMDB account settings
			</a>. Either the API key or the read access token works.
		</p>
	{/if}
	{#if data.tmdb}
		{#if !data.used}
			<p>
				<strong>No topic uses TMDB yet</strong>, so film search finds nothing.
				{#if data.offers.length}
					Turn it on for a topic of films:
				{:else}
					Add one under <a class="link" href="/admin/topics">Topics</a>.
				{/if}
			</p>
		{:else if data.offers.length}
			<p class="muted">Turn it on for another topic of films:</p>
		{/if}
		{#if data.offers.length}
			<form method="post" action="?/use" class="stack" {@attach enhance()}>
				{#each data.offers as topic (topic.id)}
					<button name="topic" value={topic.id}>Turn on for {topic.name}</button>
				{/each}
			</form>
		{/if}
	{/if}
	<form method="post" action="?/save" class="stack" {@attach enhance()}>
		<label>
			{data.tmdb ? 'New API key' : 'API key'}
			<input name="key" type="password" autocomplete="off" required />
		</label>
		<button class="primary">{data.tmdb ? 'Check and replace' : 'Check and save'}</button>
	</form>
	{#if data.tmdb}
		<details>
			<summary class="danger">Remove the key</summary>
			<p class="muted">
				Films you have keep their names, rankings, notes and anything you typed. Posters and the
				years and directors that came from TMDB can no longer be refreshed, so they are cleared
				before they are six months old. A year or director you had typed is then put back.
			</p>
			<form method="post" action="?/remove" class="stack" {@attach enhance()}>
				<button class="danger">Yes, remove it</button>
			</form>
		</details>
	{/if}
</section>

<style>
	h2,
	p {
		margin: 0;
	}

	summary {
		display: flex;
	}

	details p {
		margin-bottom: 8px;
	}
</style>
