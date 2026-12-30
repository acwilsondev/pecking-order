<script lang="ts">
	// The answer of the last form action.
	let { form }: { form?: { message?: string; done?: string } | null } = $props();
</script>

{#if form?.message}
	<p class="alert" role="alert">{form.message}</p>
{:else if form?.done}
	<p class="done" role="status">{form.done}</p>
{/if}
