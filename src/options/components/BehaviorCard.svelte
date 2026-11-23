<script lang="ts">
	import type { Writable } from 'svelte/store';
	import type { Settings } from '../../shared/message-types';
	import type { MessageKey } from '../../shared/i18n/da';
	import { tr } from '../../shared/i18n/store';
	import CardHeading from '../../popup/components/CardHeading.svelte';
	import Toggle from '../../popup/components/Toggle.svelte';

	type Flag = 'enabled' | 'sendAfterReview' | 'revealOriginalsEnabled' | 'clipboardInterceptEnabled';

	let {
		settings,
		setFlag,
	}: {
		settings: Writable<Settings | null>;
		setFlag: (key: Flag, value: boolean) => Promise<void>;
	} = $props();

	// The same switches as under Indstillinger in the popup, so neither place hides one.
	const ROWS: ReadonlyArray<{ key: Flag; label: MessageKey; meta: MessageKey; fallback: boolean }> = [
		{ key: 'enabled', label: 'beh.enabled', meta: 'beh.enabledMeta', fallback: true },
		{ key: 'sendAfterReview', label: 'set.sendAfter', meta: 'set.sendAfterMeta', fallback: false },
		{ key: 'revealOriginalsEnabled', label: 'set.reveal', meta: 'set.revealMeta', fallback: false },
		{ key: 'clipboardInterceptEnabled', label: 'set.copy', meta: 'set.copyMeta', fallback: true },
	];
</script>

<article class="pk-card" id="behavior-section">
	<CardHeading title={$tr('beh.title')} hint={$tr('beh.hint')} />
	{#each ROWS as row, i (row.key)}
		{#if i > 0}<div class="pk-divider"></div>{/if}
		<div class="pk-row">
			<div>
				<span class="pk-label">{$tr(row.label)}</span>
				<span class="pk-meta">{$tr(row.meta)}</span>
			</div>
			<Toggle size="sm" checked={$settings?.[row.key] ?? row.fallback} label={$tr(row.label)} onchange={(checked) => setFlag(row.key, checked)} />
		</div>
	{/each}
</article>
