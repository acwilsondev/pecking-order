<script lang="ts">
	let { data } = $props();
</script>

<svelte:head><title>Pecking Order</title></svelte:head>

<h1>What are you ranking?</h1>

{#if data.topics.length}
	<ul class="plain">
		{#each data.topics as topic (topic.slug)}
			<li>
				<a class="entry" href="/t/{topic.slug}">
					<span class="icon" aria-hidden="true">{topic.icon}</span>
					<span class="grow">
						<strong>{topic.name}</strong>
						<small>{topic.ranked} ranked</small>
					</span>
				</a>
			</li>
		{/each}
	</ul>
{:else}
	<p class="empty">
		There are no topics yet.
		{#if data.user?.isAdmin}<a class="link" href="/admin/topics">Add one</a>{:else}Ask your admin to
			add one.{/if}
	</p>
{/if}
