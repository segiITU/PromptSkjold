<script lang="ts">
  import { ENTITY_TYPES, type EntityType } from '../../../shared/message-types';
  import type { MessageKey } from '../../../shared/i18n/da';
  import { tr } from '../../../shared/i18n/store';
  import { categoryOf } from '../../../shared/design/categories';
  import EntityIcon from '../../../shared/design/EntityIcon.svelte';
  import { truncate, type SpanState } from '../overlay-model';

  let {
    state,
    index,
    token,
    belowThreshold,
    onReplace,
    onKeep,
    onAllow,
    onPattern,
    onRetype,
  }: {
    state: SpanState;
    index: number;
    token: string | undefined;
    belowThreshold: boolean;
    onReplace: (i: number) => void;
    onKeep: (i: number) => void;
    onAllow: (i: number) => void;
    onPattern: (i: number) => void;
    onRetype: (i: number, type: EntityType) => void;
  } = $props();

  const cat = $derived(categoryOf(state.entityType));
  const pct = $derived(Math.round(state.span.score * 100));
  const typeLabel = (t: EntityType) => $tr(`entity.${t}` as MessageKey);

  /** Bring the finding's mark in the text into view and put the focus on it (useful in a long text). */
  function showInText(event: MouseEvent) {
    const root = (event.currentTarget as HTMLElement).getRootNode() as Document | ShadowRoot;
    const mark = root.querySelector<HTMLElement>(`#pg-original [data-pg-span-index="${index}"]`);
    if (!mark) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    mark.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    mark.focus({ preventScroll: true });
  }
</script>

<li class={['pk-fi', !state.enabled && 'off']} data-cat={cat} id={`pk-fi-${index}`}>
  <div class="pk-fi-top">
    <span class="pk-kind">
      <EntityIcon name={cat} />
      {#if state.whitelisted}
        <span>{typeLabel(state.entityType)}</span>
      {:else}
        <select class="pk-type" aria-label={$tr('act.type')} value={state.entityType} onchange={(e) => onRetype(index, e.currentTarget.value as EntityType)}>
          {#each ENTITY_TYPES as type (type)}
            <option value={type}>{typeLabel(type)}</option>
          {/each}
        </select>
      {/if}
    </span>
    {#if belowThreshold}
      <span class="pk-conf low">{$tr('common.confidenceLow', { p: pct })}</span>
    {/if}
  </div>

  <button type="button" class="pk-fi-val" title={$tr('fi.show')} onclick={showInText}>{truncate(state.span.text, 42)}</button>

  {#if state.whitelisted}
    <div class="pk-fi-ph">{$tr('fi.allowNote')}</div>
  {:else if state.enabled && token}
    <div class="pk-fi-ph">{$tr('fi.becomes')} <span class="pk-tag">{token}</span></div>
  {/if}

  <div class="pk-seg" role="group" aria-label={$tr('act.group', { v: truncate(state.span.text, 24) })}>
    <button type="button" class="pk-act-replace" aria-pressed={state.enabled && !state.whitelisted} disabled={state.whitelisted} onclick={() => onReplace(index)}>{$tr('act.replace')}</button>
    <button type="button" class="pk-act-keep" aria-pressed={!state.enabled && !state.whitelisted} disabled={state.whitelisted} onclick={() => onKeep(index)}>{$tr('act.keep')}</button>
    <button type="button" aria-pressed={state.whitelisted} disabled={state.whitelisted} onclick={() => onAllow(index)}>{$tr('act.allow')}</button>
  </div>
  {#if !state.whitelisted}
    <!-- Advanced: shown on hover or keyboard focus so the card stays quiet. -->
    <button type="button" class="pk-link pk-more" onclick={() => onPattern(index)}>{$tr('act.pattern')}</button>
  {/if}
</li>
