<script lang="ts">
	import type { Writable } from 'svelte/store';
	import type { ProtectionMode, Settings } from '../../shared/message-types';
	import { tr } from '../../shared/i18n/store';
	import CardHeading from '../../popup/components/CardHeading.svelte';

	let {
		settings,
		setValue,
	}: {
		settings: Writable<Settings | null>;
		setValue: (value: ProtectionMode) => Promise<void>;
	} = $props();

	let value = $derived<ProtectionMode>($settings?.protectionMode ?? 'anonymize');
</script>

<article class="pk-card" id="protection-mode-section">
	<CardHeading title={$tr('mode.title')} hint={$tr('mode.hint')} />
	<div class="choices" role="radiogroup" aria-label={$tr('mode.title')}>
		{#each [{ id: 'anonymize', label: 'mode.anonymize', hint: 'mode.anonymizeHint' }, { id: 'block', label: 'mode.block', hint: 'mode.blockHint' }] as const as choice (choice.id)}
			<label class="choice" class:on={value === choice.id}>
				<input
					type="radio"
					name="pk-protection-mode"
					value={choice.id}
					checked={value === choice.id}
					onchange={() => setValue(choice.id)}
				/>
				<span class="copy">
					<span class="pk-label">{$tr(choice.label)}</span>
					<span class="pk-meta">{$tr(choice.hint)}</span>
				</span>
			</label>
		{/each}
	</div>
</article>

<style>
	.choices { display: grid; gap: 8px; }
	.choice { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1.5px solid var(--line-2); border-radius: var(--r-sm); cursor: pointer; }
	.choice.on { border-color: var(--ink); }
	.choice input { margin-top: 3px; accent-color: var(--ink); }
	.copy { display: flex; flex-direction: column; gap: 2px; }
</style>
