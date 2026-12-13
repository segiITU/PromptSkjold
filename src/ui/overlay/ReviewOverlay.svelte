<script lang="ts">
  import type { EntityType } from '../../shared/message-types';
  import { language, tr } from '../../shared/i18n/store';
  import type { OverlayModel } from './overlay-model';
  import OverlayHeader from './components/OverlayHeader.svelte';
  import Papers from './components/Papers.svelte';
  import ImagePane from './components/ImagePane.svelte';
  import FindingList from './components/FindingList.svelte';
  import ConfidenceSlider from './components/ConfidenceSlider.svelte';
  import MarkOverlay from './components/MarkOverlay.svelte';
  import { createSelectionGate } from './selection-gate';
  import EntityIcon from '../../shared/design/EntityIcon.svelte';
  import { categoryOf } from '../../shared/design/categories';
  import type { MessageKey } from '../../shared/i18n/da';
  import { truncate } from './overlay-model';

  let {
    model,
    shadowRoot,
  }: { model: OverlayModel; shadowRoot: ShadowRoot } = $props();

  // Model is created once and passed in as a stable reference for the
  // overlay's lifetime, so destructuring its store fields is safe.
  // svelte-ignore state_referenced_locally
  const { notice, totalCount, enabledCount, canConfirm, view, confidenceThreshold, selectedSnippet, spanStates } = model;

  /** "Kun bloker": findings are shown read-only, and closing is the only action. */
  // svelte-ignore state_referenced_locally
  const blocked = model.options.blocked;
  const blockedWhat: MessageKey = blocked === 'paste' ? 'ov.blockedPaste' : blocked === 'send' ? 'ov.blockedSend' : 'ov.blockedFile';

  let sheetEl: HTMLElement | undefined = $state();
  let markWrap: HTMLElement | undefined = $state();
  let seen = $state(false);

  function toggleSpanByIndex(index: number) {
    const current = $spanStates[index];
    if (!current) return;
    model.toggleWithNotice(index, !current.enabled);
  }

  function readSelectionFromOriginal(): string | null {
    const sel =
      (shadowRoot as unknown as { getSelection?: () => Selection | null }).getSelection?.() ??
      window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const container = (range.commonAncestorContainer as Element | Text).nodeType === 1
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
    if (!container || !container.closest('.pg-original-text')) return null;
    const text = sel.toString().trim();
    return text || null;
  }

  // The mark dialog gets the selection once a mouse drag is finished, not on every move (see selection-gate.ts).
  $effect(() => {
    // Nothing can be marked in block mode.
    if (blocked) return;
    const gate = createSelectionGate(readSelectionFromOriginal, (snippet) => model.setSelectedSnippet(snippet));
    const onSelectionChange = () => gate.selectionChange();
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      // Dragging a finding's edge is not a selection: it must not open or change the mark dialog.
      const onHandle = event.composedPath().some((node) => node instanceof Element && node.classList.contains('pk-h'));
      gate.pointerDown({ onHandle });
    };
    const onUp = () => gate.pointerUp();
    document.addEventListener('selectionchange', onSelectionChange);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('mouseup', onUp, true); // in case a page script swallows pointerup
    window.addEventListener('blur', onUp);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('mouseup', onUp, true);
      window.removeEventListener('blur', onUp);
    };
  });

  // The highlighter sweep plays once when the sheet opens, not on every re-render.
  $effect(() => {
    const timer = setTimeout(() => (seen = true), 1500);
    return () => clearTimeout(timer);
  });

  // Move focus into the dialog so keyboard users start inside it.
  $effect(() => {
    const btn = shadowRoot.getElementById(blocked ? 'pg-blocked-close' : 'pg-confirm-btn') as HTMLElement | null;
    if (btn && !(btn as HTMLButtonElement).disabled) btn.focus({ preventScroll: true });
    else shadowRoot.querySelector<HTMLElement>('.pk-foot button:not([disabled])')?.focus({ preventScroll: true });
  });

  const FOCUSABLE =
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

  /** Everything Tab may reach: the sheet, then the mark dialog while it is open (it sits outside the sheet). */
  function focusables(): HTMLElement[] {
    const roots = [sheetEl, $selectedSnippet ? markWrap : undefined].filter(Boolean) as HTMLElement[];
    return roots
      .flatMap((root) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)])
      .filter((el) => el.getClientRects().length > 0);
  }

  /**
   * Keep Tab inside the dialog (sheet + open mark dialog), stop Enter on a control from also confirming the
   * review, and let Esc close the mark dialog first before it can cancel the whole review.
   */
  function onKeydown(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    if (event.key === 'Escape' && $selectedSnippet) {
      event.stopPropagation();
      event.preventDefault();
      model.setSelectedSnippet(null);
      return;
    }
    if (event.key === 'Enter' && target) {
      const tag = target.tagName;
      if (tag === 'BUTTON' || tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SUMMARY') {
        event.stopPropagation();
      }
    }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = shadowRoot.activeElement as HTMLElement | null;
    const inside = !!active && items.includes(active);
    if (event.shiftKey && (active === first || !inside)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !inside)) {
      event.preventDefault();
      first.focus();
    }
  }

  function stepEdge(index: number, edge: 'start' | 'end', direction: -1 | 1, unit: 'word' | 'char'): boolean {
    const changed = model.stepEdge(index, edge, direction, unit);
    // Say what the highlight now covers, for anyone not looking at it.
    if (changed) model.flash($tr('ov.resized', { v: $spanStates[index]?.span.text ?? '' }));
    return changed;
  }

  function onMarkAdd(text: string, type: EntityType) {
    model.addManual(text, type);
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="pg-overlay-backdrop" lang={$language} onkeydown={onKeydown}>
  <div
    class="pk-sheet"
    role="dialog"
    aria-modal="true"
    aria-labelledby="pk-title"
    aria-describedby="pk-sub"
    data-seen={seen ? '' : undefined}
    bind:this={sheetEl}
  >
    <OverlayHeader
      totalCount={$totalCount}
      timingMs={model.timings?.totalMs}
      onClose={() => model.cancel()}
      title={blocked ? $tr('ov.blockedTitle') : undefined}
      source={model.options.source}
      subtitle={blocked ? $tr('ov.blockedSub') : undefined}
    />

    <div class="pk-body">
      <aside class="pk-finds" aria-label={$tr('ov.findings')}>
        <h3 class="pk-finds-h">{$tr('ov.findings')}</h3>
        {#if blocked}
          <ul class="pk-finds-ro">
            {#each $spanStates as state, i (i)}
              <li data-cat={categoryOf(state.entityType)}>
                <span class="pk-kind"><EntityIcon name={categoryOf(state.entityType)} /> {$tr(`entity.${state.entityType}` as MessageKey)}</span>
                <span class="pk-fi-val" title={state.span.text}>{truncate(state.span.text, 42)}</span>
              </li>
            {/each}
          </ul>
        {:else}
          <FindingList {model} />
          <details class="pk-sens">
            <summary>{$tr('ov.minConfidence')}</summary>
            <ConfidenceSlider value={$confidenceThreshold} onChange={(v) => model.setThreshold(v)} />
          </details>
        {/if}
      </aside>

      <section class="pk-papers" aria-label={$tr('ov.dialog')}>
        {#if blocked}
          <div class="pk-blocked" role="alert">
            <strong>{$tr(blockedWhat)}</strong>
            <p>{$tr('ov.blockedHow')}</p>
          </div>
          {#if model.options.image}
            <ImagePane {model} readonly />
          {:else}
            <Papers original={$view.original} result={$view.result} anyEnabled={$enabledCount > 0} showResult={false} />
          {/if}
        {:else if model.options.image}
          <ImagePane {model} />
        {:else}
          <Papers
            original={$view.original}
            result={$view.result}
            anyEnabled={$enabledCount > 0}
            onToggleSpan={toggleSpanByIndex}
            onDragEdge={(index, edge, to, precise) => model.dragEdge(index, edge, to, precise)}
            onStepEdge={stepEdge}
          />
        {/if}
      </section>
    </div>

    <div class="pk-notes">
      {#if model.options.title && !model.options.source}
        <p class="pk-file" title={model.options.title}>{model.options.title}</p>
      {/if}
      {#each model.options.notes ?? [] as note}
        <p>{note}</p>
      {/each}
      <p>{$tr('common.disclaimer')}</p>
    </div>

    {#if blocked}
    <footer class="pk-foot">
      <div class="pk-foot-left"></div>
      <div class="pk-foot-right">
        <button type="button" class="pk-btn pk-btn-primary" id="pg-blocked-close" title="Esc" onclick={() => model.cancel()}
          >{$tr('common.close')}</button
        >
      </div>
    </footer>
    {:else}
    <footer class="pk-foot">
      <div class="pk-foot-left">
        <button type="button" class="pk-btn pk-btn-quiet" title="Esc" onclick={() => model.cancel()}
          >{$tr('common.cancel')}</button
        >
        <button
          type="button"
          class="pk-btn pk-btn-outline"
          onclick={() => model.pasteOriginal()}
        >{model.options.originalLabel ?? $tr('ov.pasteOriginal')}</button>
        {#if model.options.extraAction}
          <button
            type="button"
            class="pk-btn pk-btn-outline"
            title={model.options.extraAction.title}
            onclick={() => model.extraAction()}
          >{model.options.extraAction.label}</button>
        {/if}
      </div>
      <div class="pk-foot-right">
        <span class="pk-summary" aria-live="polite"
          >{$tr('ov.summary', { r: $enabledCount, k: $totalCount - $enabledCount })}</span
        >
        {#if !$canConfirm}
          <span class="pk-nothing" id="pg-nothing-selected">{$tr('ov.nothingSelected')}</span>
        {/if}
        <button
          type="button"
          class="pk-btn pk-btn-primary"
          id="pg-confirm-btn"
          title={$canConfirm ? $tr('ov.confirmTitle') : $tr('ov.nothingSelected')}
          disabled={!$canConfirm}
          aria-disabled={!$canConfirm}
          aria-describedby={$canConfirm ? undefined : 'pg-nothing-selected'}
          onclick={() => model.confirm()}
        >{model.options.confirmLabel ?? $tr('ov.confirm')}</button>
      </div>
    </footer>
    {/if}
  </div>

  {#if $notice}
    <div class="pk-toast pg-toast" role="status" aria-live="polite">{$notice}</div>
  {/if}

  {#if $selectedSnippet && !blocked}
    <div bind:this={markWrap}>
      <MarkOverlay
        snippet={$selectedSnippet}
        onCancel={() => model.setSelectedSnippet(null)}
        onAdd={onMarkAdd}
      />
    </div>
  {/if}
</div>
