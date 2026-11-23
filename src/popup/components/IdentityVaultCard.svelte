<script lang="ts">
	import type { VaultModel } from '../popup-model.svelte';
	import { tr } from '../../shared/i18n/store';
	import CardHeading from './CardHeading.svelte';
	import Toggle from './Toggle.svelte';

	let { memoryEnabled, mappingCount, setMemoryEnabled, openVaultOptions }: Pick<VaultModel, 'memoryEnabled' | 'mappingCount' | 'setMemoryEnabled' | 'openVaultOptions'> = $props();
</script>

<article class="pk-card">
	<CardHeading title={$tr('vault.title')} />
	<div class="pk-row">
		<span class="pk-label">{$tr('vault.memory')}</span>
		<Toggle size="sm" checked={$memoryEnabled} label={$tr('vault.memory')} onchange={(checked) => setMemoryEnabled(checked)} />
	</div>
	<div class="pk-divider"></div>
	<button type="button" class="pk-link-row" onclick={openVaultOptions}>
		<span class="pk-label">{$tr('vault.manage')}</span>
		<span class="pk-right">{$tr('vault.saved', { n: $mappingCount })}<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg></span>
	</button>
</article>
