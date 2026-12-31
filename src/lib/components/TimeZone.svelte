<script lang="ts">
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { TIME_ZONE_COOKIE } from '#lib/dates.ts';

	/** The time zone the server worked this page's dates out in. */
	let { used }: { used: string } = $props();

	// Told once; the server then writes the dates again, and has it from the start next time.
	onMount(() => {
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		if (!zone || zone === used) return;
		document.cookie = `${TIME_ZONE_COOKIE}=${zone}; path=/; max-age=31536000; samesite=lax`;
		void refreshAll();
	});
</script>
