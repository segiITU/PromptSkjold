<script lang="ts">
  import { tick } from 'svelte';
  import { tr } from '../../../shared/i18n/store';
  import type { ViewParagraph } from '../overlay-view';
  import type { Edge } from '../span-resize';
  import LinesMotif from '../../shared/LinesMotif.svelte';

  let {
    original,
    result,
    anyEnabled,
    onToggleSpan,
    onDragEdge,
    onStepEdge,
    showResult = true,
  }: {
    original: ViewParagraph[];
    result: ViewParagraph[];
    anyEnabled: boolean;
    onToggleSpan?: (index: number) => void;
    /** Drag an edge of finding `index` to text position `to`; `precise` while Alt is held. */
    onDragEdge?: (index: number, edge: Edge, to: number, precise: boolean) => void;
    /** Move an edge of finding `index` by a word or a character. True if it changed. */
    onStepEdge?: (index: number, edge: Edge, direction: -1 | 1, unit: 'word' | 'char') => boolean;
    /** "What will be sent": left out when nothing will be sent (block mode). */
    showResult?: boolean;
  } = $props();

  let letter: HTMLElement | undefined = $state();
  let dragging: { index: number; edge: Edge; pointerId: number } | null = $state(null);
  /** A drag ends with a click on whatever is under the pointer; that click must not switch the finding. */
  let swallowClick = false;

  function spanIndexOf(el: Element | null): number | null {
    const hit = el?.closest('[data-pg-span-index]');
    if (!hit) return null;
    const idx = Number.parseInt(hit.getAttribute('data-pg-span-index') ?? '', 10);
    return Number.isNaN(idx) ? null : idx;
  }

  function handleClick(event: MouseEvent) {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (!onToggleSpan) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.pk-h')) return;
    const idx = spanIndexOf(target);
    if (idx !== null) onToggleSpan(idx);
  }

  /**
   * The text position under the pointer, as a string index into the reviewed text. Each paragraph says where it
   * starts (`data-from`), and its text nodes hold that paragraph's text in order (the handles hold none).
   */
  function indexAtPoint(x: number, y: number): number | null {
    if (!letter) return null;
    let best: { index: number; distance: number } | null = null;
    for (const p of letter.querySelectorAll<HTMLElement>('p[data-from]')) {
      const box = p.getBoundingClientRect();
      if (y < box.top - 40 || y > box.bottom + 40) continue;
      let offset = Number.parseInt(p.dataset.from ?? '0', 10);
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        for (let i = 0; i < node.length; i++) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
          const mid = (rect.left + rect.right) / 2;
          const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
          const distance = dy * 1000 + dx;
          const index = offset + i + (x > mid ? 1 : 0);
          if (!best || distance < best.distance) best = { index, distance };
        }
        offset += node.length;
      }
    }
    return best?.index ?? null;
  }

  function onPointerDown(event: PointerEvent) {
    if (!onDragEdge || event.button !== 0) return;
    const handle = (event.target as HTMLElement | null)?.closest<HTMLElement>('.pk-h');
    if (!handle || !letter) return;
    const index = spanIndexOf(handle);
    if (index === null) return;
    event.preventDefault();
    dragging = { index, edge: handle.dataset.edge === 'start' ? 'start' : 'end', pointerId: event.pointerId };
    letter.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent) {
    if (!dragging || event.pointerId !== dragging.pointerId) return;
    const to = indexAtPoint(event.clientX, event.clientY);
    if (to !== null) onDragEdge?.(dragging.index, dragging.edge, to, event.altKey);
  }

  function endDrag(event: PointerEvent) {
    if (!dragging || event.pointerId !== dragging.pointerId) return;
    if (letter?.hasPointerCapture(event.pointerId)) letter.releasePointerCapture(event.pointerId);
    dragging = null;
    swallowClick = true;
    // A click only follows a drag that ended over the text; clear the flag if none comes.
    setTimeout(() => (swallowClick = false), 0);
  }

  /** Keep a mark from starting a text selection when its handle is grabbed. */
  function onMouseDown(event: MouseEvent) {
    if ((event.target as HTMLElement | null)?.closest('.pk-h')) event.preventDefault();
  }

  async function onKeydown(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    if (!target?.matches('[data-pg-span-index]')) return;
    const index = spanIndexOf(target);
    if (index === null) return;
    if (event.key === 'Enter' || event.key === ' ') {
      // A finding's own key: it must not also confirm the review.
      event.preventDefault();
      event.stopPropagation();
      onToggleSpan?.(index);
      await refocus(index);
      return;
    }
    if (!event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || !onStepEdge) return;
    event.preventDefault();
    event.stopPropagation();
    const edge: Edge = event.ctrlKey || event.metaKey ? 'start' : 'end';
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    onStepEdge(index, edge, direction, event.altKey ? 'char' : 'word');
    await refocus(index);
  }

  /** The paragraph is re-rendered after a change, so focus goes back to the same finding. */
  async function refocus(index: number) {
    await tick();
    letter?.querySelector<HTMLElement>(`[data-pg-span-index="${index}"]`)?.focus({ preventScroll: true });
  }
</script>

<article class="pk-paper" aria-labelledby="pk-h-original">
  <h3 class="pk-paper-h" id="pk-h-original">{$tr('ov.paneMarked')}</h3>
  {#if onDragEdge}
    <p class="pk-paper-tip">{$tr('ov.resizeTip')}</p>
    <p class="pk-sr" id="pk-resize-hint">{$tr('ov.resizeHint')}</p>
  {/if}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="pk-letter pg-original-text"
    class:pk-dragging={dragging !== null}
    id="pg-original"
    bind:this={letter}
    onclick={handleClick}
    onkeydown={onKeydown}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={endDrag}
    onpointercancel={endDrag}
    onmousedown={onMouseDown}
    role="presentation"
  >
    {#each original as para, i (i)}
      <p data-from={para.from}>{@html para.html}</p>
    {/each}
  </div>
</article>

{#if showResult}
<article class="pk-paper pk-paper-out" aria-labelledby="pk-h-result">
  <h3 class="pk-paper-h" id="pk-h-result">{$tr('ov.paneResult')}</h3>
  <div class="pk-letter" id="pg-preview">
    {#each result as para, i (i)}
      <p>{@html para.html}</p>
    {/each}
  </div>
  {#if !anyEnabled}
    <div class="pk-empty" role="status">
      <LinesMotif state="empty" small />
      <p>{$tr('ov.emptyHint')}</p>
    </div>
  {/if}
</article>
{/if}
