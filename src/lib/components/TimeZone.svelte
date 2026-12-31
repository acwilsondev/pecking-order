<script lang="ts">
	import { onMount } from 'svelte';
	import { TIME_ZONE_COOKIE } from '#lib/dates.ts';

	/**
	 * `used` is the time zone the server worked this page's dates out in. When the browser is in
	 * another, `differs` hands it over, and the page writes its dates again itself. Nothing is
	 * fetched or reloaded, so nothing being typed is lost, and it works with the cookie blocked.
	 */
	let { used, differs }: { used: string; differs: (zone: string) => void } = $props();

	onMount(() => {
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		if (!zone || zone === used) return;
		// So that the server has it from the start next time.
		document.cookie = `${TIME_ZONE_COOKIE}=${zone}; path=/; max-age=31536000; samesite=lax`;
		differs(zone);
	});
</script>
