<script lang="ts">
	import type { Writable } from 'svelte/store';
	import type { StatusPill } from '../popup-model.svelte';
	import { tr, language } from '../../shared/i18n/store';
	import { overallStatus } from '../overall-status';

	let { enabled, nerStatus, wasmStatus }: { enabled: Writable<boolean>; nerStatus: Writable<StatusPill>; wasmStatus: Writable<StatusPill> } = $props();

	// The parts behind the front page's single status line: the check, Local AI and the pattern rules.
	const details = $derived.by(() => {
		void $language;
		return overallStatus({ enabled: $enabled, ner: $nerStatus, wasm: $wasmStatus }).details;
	});
</script>

<details class="more">
	<summary>{$tr('st.details')}</summary>
	<ul>
		<li>{details[0]}</li>
		<li title={$nerStatus.title}>{details[1]}</li>
		<li title={$wasmStatus.title}>{details[2]}</li>
	</ul>
</details>

<style>
	.more { font-size: 12px; color: var(--ink-3); }
	.more summary { cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
	.more ul { margin: 4px 0 0; padding-left: 16px; }
</style>
