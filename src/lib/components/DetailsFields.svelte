<script lang="ts">
	let { note = '', doneOn = null }: { note?: string; doneOn?: string | null } = $props();
</script>

<label>
	Note
	<textarea name="note" rows="3" maxlength="2000" value={note}></textarea>
</label>
<label>
	Date you did it <span class="muted">(optional)</span>
	<input name="doneOn" type="date" value={doneOn ?? ''} />
</label>
