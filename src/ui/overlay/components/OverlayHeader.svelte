<script lang="ts">
  import { tr, trn } from '../../../shared/i18n/store';
  import { LOGO_DATA_URI } from '../../shared/page-assets.generated';
  import { iconSvg } from '../../../shared/design/categories';

  let { totalCount, timingMs, onClose, title, subtitle, source }: { totalCount: number; timingMs?: number; onClose: () => void; title?: string; subtitle?: string; source?: string } = $props();
</script>

<header class="pk-head">
  <img class="pk-logo" src={LOGO_DATA_URI} alt="" width="40" height="40" />
  <div class="pk-head-text">
    {#if source}<p class="pk-source" id="pk-source" title={source}>{source}</p>{/if}
    <h2 class="pk-title" id="pk-title">{title ?? $tr('ov.title')}</h2>
    <p class="pk-sub" id="pk-sub">
      {#if subtitle}
        {subtitle}
      {:else}
        {$trn('ov.sub', totalCount)}
        {#if timingMs !== undefined}
          {$tr('ov.subTiming', { ms: timingMs })}
        {/if}
      {/if}
    </p>
  </div>
  <button
    type="button"
    class="pk-x"
    title={$tr('ov.closeTitle')}
    aria-label={$tr('ov.close')}
    onclick={onClose}
  >{@html iconSvg('x')}</button>
</header>
