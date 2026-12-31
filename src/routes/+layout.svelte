<script lang="ts">
	import '../app.css';
	let { data, children } = $props();
</script>

{#if data.user}
	<header class="bar">
		<a class="home" href="/">Pecking Order</a>
		{#if data.user.isAdmin}<a href="/admin">Admin</a>{/if}
		<a href="/account">Account</a>
	</header>
{/if}

<main>{@render children()}</main>

{#if data.user}
	<footer><a class="link" href="/about">About</a></footer>
{/if}
