<script lang="ts">
	// A film's poster from TMDB's image server, in a box that keeps its size with or without it.
	let { path, width = 40 }: { path: string | null; width?: number } = $props();

	// The smallest size TMDB serves that is still sharp on a dense screen.
	const size = $derived(width <= 46 ? 'w92' : width <= 92 ? 'w185' : 'w342');

	/** A broken picture would show over the placeholder, so it is hidden. */
	function hideIfBroken(image: HTMLImageElement) {
		const hide = () => (image.hidden = true);
		// It may have failed before this script ran.
		if (image.complete && image.src && !image.naturalWidth) hide();
		image.addEventListener('error', hide);
		return () => image.removeEventListener('error', hide);
	}
</script>

<span class="poster" data-testid="poster" style:width="{width}px" style:height="{width * 1.5}px">
	{#if path}
		{#key path}
			<img
				src="https://image.tmdb.org/t/p/{size}{path}"
				alt=""
				{width}
				height={width * 1.5}
				loading="lazy"
				referrerpolicy="no-referrer"
				{@attach hideIfBroken}
			/>
		{/key}
	{/if}
</span>

<style>
	.poster {
		display: block;
		flex: none;
		overflow: hidden;
		border-radius: 6px;
		background: var(--line);
	}

	img {
		display: block;
		object-fit: cover;
	}
</style>
