<script lang="ts">
	let { note = '', doneOn = null }: { note?: string; doneOn?: string | null } = $props();
</script>

<!-- Defaults, not values: what was typed before the script ran must not be written over. -->

<label>
	Note
	<textarea name="note" rows="3" maxlength="2000" defaultValue={note}></textarea>
</label>
<label>
	Date you did it <span class="muted">(optional)</span>
	<input name="doneOn" type="date" defaultValue={doneOn ?? ''} />
</label>
