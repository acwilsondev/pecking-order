<script lang="ts">
	import { enhance } from '$app/forms';
	import Message from '#lib/components/Message.svelte';
	import TopicFields from '#lib/components/TopicFields.svelte';

	let { data, form } = $props();
</script>

<svelte:head><title>Topics · Pecking Order</title></svelte:head>

<h1>Topics</h1>
<Message {form} />

<ul class="plain">
	{#each data.topics as topic (topic.id)}
		<li class="card">
			<a class="link" href="/t/{topic.slug}">{topic.icon} {topic.name}</a>
			{#if topic.archived}<span class="tag">Archived</span>{/if}
			<details>
				<summary>Edit {topic.name}</summary>
				<div class="stack">
					<form
						method="post"
						action="?/save"
						class="stack"
						{@attach enhance(
							() =>
								({ update }) =>
									update({ reset: false })
						)}
					>
						<input type="hidden" name="id" value={topic.id} />
						<TopicFields {topic} tmdbReady={data.tmdbReady} />
						<button>Save {topic.name}</button>
					</form>
					<form method="post" action="?/archive" class="stack" {@attach enhance()}>
						<input type="hidden" name="id" value={topic.id} />
						<input type="hidden" name="value" value={String(!topic.archived)} />
						<button class={topic.archived ? '' : 'danger'}>
							{topic.archived ? 'Restore' : 'Archive'}
							{topic.name}
						</button>
					</form>
				</div>
			</details>
		</li>
	{/each}
</ul>

<details data-testid="new-topic">
	<summary>Add a topic</summary>
	<form method="post" action="?/save" class="stack" {@attach enhance()}>
		<TopicFields tmdbReady={data.tmdbReady} />
		<button class="primary">Add topic</button>
	</form>
</details>
