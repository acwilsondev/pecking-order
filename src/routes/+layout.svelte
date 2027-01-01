<script lang="ts">
	import { navigating, page } from '$app/state';
	import '../app.css';
	let { data, children } = $props();

	// Which item or topic the screen is of.
	const screen = $derived(`${page.route.id} ${Object.values(page.params).join(' ')}`);

	// From the start of a jump back or forward until a navigation has ended. A tap on a link while it
	// loads starts another, of another type, with the old screen still here.
	let jumped = $state(false);
	$effect.pre(() => {
		if (navigating.type === 'popstate') jumped = true;
		else if (!navigating.type) jumped = false;
	});
</script>

{#if data.user}
	<header class="bar">
		<a class="home" href="/">Pecking Order</a>
		{#if data.user.isAdmin}<a href="/admin">Admin</a>{/if}
		<a href="/account">Account</a>
	</header>
{/if}

<!-- Everything here saves to the address it is at, so it must be of what the address names.
     Going back or forward changes the address before the screen, which is left alone until then.
     And SvelteKit keeps one page component from item to item and topic to topic: each gets its own,
     or what was typed, picked or answered for one would be saved on the next. -->
<main inert={jumped || navigating.type === 'popstate'}>
	{#key screen}
		{@render children()}
	{/key}
</main>

{#if data.user}
	<footer><a class="link" href="/about">About</a></footer>
{/if}
