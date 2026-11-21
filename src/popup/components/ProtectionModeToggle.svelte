<script lang="ts">
	import { onMount } from 'svelte';
	import Segmented from './Segmented.svelte';
	import { tr } from '../../shared/i18n/store';
	import { loadSettings, saveSettings } from '../../shared/storage';
	import type { ProtectionMode } from '../../shared/message-types';

	let mode = $state<ProtectionMode>('anonymize');

	onMount(() => {
		void loadSettings().then((settings) => (mode = settings.protectionMode));
	});

	// Content scripts follow the stored setting, so saving is enough.
	async function change(next: ProtectionMode): Promise<void> {
		mode = next;
		await saveSettings({ protectionMode: next });
	}
</script>

<section class="pk-card row">
	<div class="copy">
		<span class="pk-label">{$tr('mode.title')}</span>
		<span class="pk-meta">{$tr(mode === 'block' ? 'mode.blockShort' : 'mode.anonymizeShort')}</span>
	</div>
	<Segmented
		ariaLabel={$tr('mode.title')}
		value={mode}
		options={[{ value: 'anonymize', label: $tr('mode.anonymize') }, { value: 'block', label: $tr('mode.block') }]}
		onchange={change}
	/>
</section>

<style>
	.row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 14px; }
	.copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.pk-label { font-weight: 600; font-size: 13.5px; }
	.pk-meta { color: var(--ink-3); font-size: 12.5px; line-height: 1.4; }
</style>
