<script lang="ts">
	import type { Readable, Writable } from 'svelte/store';
	import type { StatusPill } from '../popup-model.svelte';
	import type { ComposerMatchState } from '../../shared/message-types';
	import type { ResourceSummary } from '../../shared/popup-resource-summary';
	import { tr, language } from '../../shared/i18n/store';
	import { overallStatus } from '../overall-status';

	let { enabled, wasmStatus, nerStatus, cpuFallback, resourceSummary, composerMatch, retryLocalAi, retrying }: {
		enabled: Writable<boolean>;
		wasmStatus: Writable<StatusPill>;
		nerStatus: Writable<StatusPill>;
		cpuFallback: Writable<boolean>;
		resourceSummary: Readable<ResourceSummary | null>;
		composerMatch: Writable<ComposerMatchState | null>;
		retryLocalAi: () => Promise<void>;
		retrying: Writable<boolean>;
	} = $props();

	// Re-read when the interface language changes, too (the wording comes from the dictionary).
	const status = $derived.by(() => {
		void $language;
		return overallStatus({ enabled: $enabled, ner: $nerStatus, wasm: $wasmStatus });
	});

	const tone = (t: string) => (t === 'ok' ? '' : t === 'danger' ? 'bad' : 'off');
</script>

<!-- One status: "PromptSkjold er klar" when all is well, otherwise the most important problem. The parts are
     listed under Test (StatusDetails). -->
<div class="status" role="group" aria-label={$tr('st.label')}>
	<span class={['pk-pill', tone(status.tone)]} role="status" aria-live="polite" title={status.details.join(' · ')}>
		<span class={['pk-dot', tone(status.tone)]}></span>
		{status.label}
	</span>
</div>

<p class="pk-fine" role="note">{$tr('common.aiNotice')}</p>

{#if $composerMatch === 'generic'}
	<!-- Quiet on purpose: pastes on this page are still reviewed. -->
	<p class="pk-fine" role="note">{$tr('pp.generic')}</p>
{/if}

{#if $resourceSummary}
	<div
		class="pk-notice"
		data-tone={$resourceSummary.tone === 'warning' ? undefined : $resourceSummary.tone}
		role="status"
		aria-label={$tr('pp.resource')}
	>
		<strong>{$resourceSummary.title}</strong>
		<span>{$resourceSummary.detail}</span>
		{#if $resourceSummary.retryable}
			<button type="button" class="pk-btn pk-btn-outline pk-btn-sm" disabled={$retrying} onclick={() => retryLocalAi()}>
				{$retrying ? $tr('res.retrying') : $tr('res.retry')}
			</button>
		{/if}
	</div>
{:else if $cpuFallback}
	<div class="pk-notice" role="status">
		<strong>{$tr('pp.cpuTitle')}</strong>
		<span>{$tr('pp.cpuText')}</span>
	</div>
{/if}

<style>
	.status { display: flex; justify-content: center; align-items: center; gap: 4px 10px; }
</style>
