<script lang="ts">
	import { enhance } from '$app/forms';
	import Message from '#lib/components/Message.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>Sign in · Pecking Order</title></svelte:head>

<h1>Pecking Order</h1>
<Message {form} />
{#if data.failed}
	<p class="alert" role="alert">Sign-in didn't work. Try again, or ask your admin.</p>
{/if}

<div class="stack">
	{#if data.provider}
		<a class="button primary" href="/auth/login" data-sveltekit-reload>
			Sign in with {data.provider}
		</a>
	{/if}

	{#if data.passwordLogin}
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
				Password
				<input name="password" type="password" autocomplete="current-password" required />
			</label>
			<button class={data.provider ? '' : 'primary'}>Sign in</button>
		</form>
	{/if}
</div>

{#if data.needsSetup}
	<p class="muted"><a class="link" href="/setup">Create a local admin account</a></p>
{/if}
