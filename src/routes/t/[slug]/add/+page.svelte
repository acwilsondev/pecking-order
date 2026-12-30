<script lang="ts">
	import { enhance } from '$app/forms';
	import Message from '#lib/components/Message.svelte';
	import { fieldValue } from '#lib/format.ts';
	let { data, form } = $props();

	const matches = $derived(form?.matches ?? null);
	const typed = $derived(form && 'fields' in form ? form : null);

	// A second tap while the first is on its way would add the item twice.
	let sending = $state(false);
	const once = () =>
		enhance(() => {
			sending = true;
			return async ({ update }) => {
				await update();
				sending = false;
			};
		});
</script>

<svelte:head><title>Add · {data.topic.name} · Pecking Order</title></svelte:head>

{#if matches && typed}
	<h1>Is it this one?</h1>
	<form method="post" class="stack" {@attach once()}>
		<input type="hidden" name="name" value={typed.name} />
		<input type="hidden" name="intent" value={typed.intent} />
		{#each data.topic.fields as field (field.key)}
			<input type="hidden" name="field.{field.key}" value={fieldValue(typed.fields, field.key)} />
		{/each}
		{#each matches as match (match.id)}
			<button
				class="entry"
				name="itemId"
				value={match.id}
				aria-label="Yes, {match.name}"
				disabled={sending}
			>
				<span class="grow">
					<strong>{match.name}</strong>
					<small>{match.subtitle}</small>
				</span>
				<span aria-hidden="true">Yes</span>
			</button>
		{/each}
		<button name="confirmedNew" value="1" disabled={sending}>No, add a new one</button>
		<button class="quiet" name="back" value="1" disabled={sending}>← Change the name</button>
	</form>
{:else}
	<h1>Add to {data.topic.name}</h1>
	<Message {form} />
	<form method="post" class="stack" {@attach once()}>
		<label>
			Name
			<input name="name" autocomplete="off" required maxlength="400" value={typed?.name ?? ''} />
		</label>
		{#each data.topic.fields as field (field.key)}
			<label>
				{field.label}
				<input
					name="field.{field.key}"
					autocomplete="off"
					inputmode={field.type === 'number' ? 'decimal' : 'text'}
					value={typed ? (fieldValue(typed.fields, field.key) ?? '') : ''}
				/>
			</label>
		{/each}
		<div class="row">
			<button class="primary" name="intent" value="rank" disabled={sending}>Rank it</button>
			<button name="intent" value="want" disabled={sending}>{data.topic.wantLabel}</button>
		</div>
	</form>
{/if}
