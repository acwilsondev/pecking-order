<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.status} · Pecking Order</title></svelte:head>

<h1>{page.status === 404 ? 'Nothing here' : "That didn't work"}</h1>
<p>{page.error?.message}</p>
<a class="button primary" href="/" data-sveltekit-reload>Go home</a>
