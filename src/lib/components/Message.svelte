<script lang="ts">
	// The answer of the last form action.
	let { form }: { form?: object | null } = $props();
</script>

{#if form && 'message' in form && form.message}
	<p class="alert" role="alert">{form.message}</p>
{:else if form && 'done' in form && form.done}
	<p class="done" role="status">{form.done}</p>
{/if}
