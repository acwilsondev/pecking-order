<script lang="ts">
	// A poster or cover from the source's image server, in a box that keeps its size without one.
	import { imageUrl } from '#lib/sources.ts';
	import type { SourceId } from '#lib/server/db/schema.ts';

	let {
		path,
		source,
		width = 40
	}: { path: string | null; source: SourceId | null; width?: number } = $props();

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
				src={imageUrl(source ?? 'tmdb', path, width)}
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
