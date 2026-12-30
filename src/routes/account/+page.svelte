<script lang="ts">
	import { enhance } from '$app/forms';
	import Message from '#lib/components/Message.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Account · Pecking Order</title></svelte:head>

<h1>{data.displayName}</h1>
<p class="muted">Signed in as {data.username}</p>
<Message {form} />

{#if data.hasPassword}
	<h2>Change password</h2>
	<form method="post" class="stack" {@attach enhance()}>
		<input class="visually-hidden" tabindex="-1" autocomplete="username" value={data.username} />
		<label>
			Current password
			<input name="current" type="password" autocomplete="current-password" required />
		</label>
		<label>
			New password <span class="muted">(10 characters or more)</span>
			<input name="next" type="password" autocomplete="new-password" minlength="10" required />
		</label>
		<button>Change password</button>
	</form>
{/if}

<h2>Sign out</h2>
<form method="post" action="/logout" class="stack">
	<button>Sign out</button>
</form>
