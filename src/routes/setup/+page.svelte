<script lang="ts">
	import { enhance } from '$app/forms';
	import Message from '#lib/components/Message.svelte';
	let { form } = $props();
</script>

<svelte:head><title>Set up · Pecking Order</title></svelte:head>

<h1>Set up Pecking Order</h1>
<p class="muted">Create the admin account. You can add other people afterwards.</p>
<Message {form} />

<form method="post" class="stack" {@attach enhance()}>
	<label>
		Username
		<input
			name="username"
			autocomplete="username"
			autocapitalize="none"
			spellcheck="false"
			required
			value={form && 'username' in form ? form.username : ''}
		/>
	</label>
	<label>
		Display name <span class="muted">(optional)</span>
		<input
			name="displayName"
			autocomplete="name"
			value={form && 'displayName' in form ? form.displayName : ''}
		/>
	</label>
	<label>
		Password <span class="muted">(10 characters or more)</span>
		<input name="password" type="password" autocomplete="new-password" minlength="10" required />
	</label>
	<button class="primary">Create admin account</button>
</form>
