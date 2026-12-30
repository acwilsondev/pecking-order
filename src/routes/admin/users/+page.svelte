<script lang="ts">
	import { enhance } from '$app/forms';
	import Message from '#lib/components/Message.svelte';
	let { data, form } = $props();
</script>

<svelte:head><title>People · Pecking Order</title></svelte:head>

<h1>People</h1>
<Message {form} />

<ul class="plain">
	{#each data.users as user (user.id)}
		<li class="card">
			<strong>{user.displayName}</strong>
			<span class="muted">{user.username}</span>
			{#if user.isAdmin}<span class="tag">Admin</span>{/if}
			{#if user.disabled}<span class="tag">Disabled</span>{/if}
			<details>
				<summary>Manage {user.username}</summary>
				<div class="stack">
					<form method="post" action="?/admin" class="stack" {@attach enhance()}>
						<input type="hidden" name="id" value={user.id} />
						<input type="hidden" name="value" value={String(!user.isAdmin)} />
						<button>{user.isAdmin ? 'Remove admin role' : 'Make admin'}</button>
					</form>
					<form method="post" action="?/disabled" class="stack" {@attach enhance()}>
						<input type="hidden" name="id" value={user.id} />
						<input type="hidden" name="value" value={String(!user.disabled)} />
						<button class={user.disabled ? '' : 'danger'}>
							{user.disabled ? 'Enable account' : 'Disable account'}
						</button>
					</form>
					{#if data.passwordLogin && !user.viaProvider}
						<form method="post" action="?/reset" class="stack" {@attach enhance()}>
							<input type="hidden" name="id" value={user.id} />
							<label>
								New password for {user.username}
								<input
									name="password"
									type="password"
									autocomplete="new-password"
									minlength="10"
									required
								/>
							</label>
							<button>Reset password</button>
						</form>
					{/if}
					{#if user.viaProvider}
						<p class="muted">
							Signs in through your provider, which also decides the admin role each time.
						</p>
					{/if}
				</div>
			</details>
		</li>
	{/each}
</ul>

{#if data.passwordLogin}
	<h2>Add someone</h2>
	<form method="post" action="?/create" class="stack" {@attach enhance()}>
		<label>
			Username
			<input
				name="username"
				autocapitalize="none"
				autocomplete="off"
				spellcheck="false"
				required
				value={form && 'username' in form ? form.username : ''}
			/>
		</label>
		<label>
			Display name <span class="muted">(optional)</span>
			<input
				name="displayName"
				autocomplete="off"
				value={form && 'displayName' in form ? form.displayName : ''}
			/>
		</label>
		<label>
			Password <span class="muted">(10 characters or more)</span>
			<input name="password" type="password" autocomplete="new-password" minlength="10" required />
		</label>
		<label class="check"><input type="checkbox" name="isAdmin" /> Make them an admin</label>
		<button class="primary">Add</button>
	</form>
{/if}
