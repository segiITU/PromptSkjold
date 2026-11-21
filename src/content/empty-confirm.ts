/**
 * What the confirm path does when it is reached with nothing set to be replaced.
 *
 * The review's confirm button and Enter are off in that state, so this is a stale or stray call. The overlay is
 * already closed by then, so the review cannot stay open. What matters is that the unchanged text is never
 * pasted, sent or attached through the confirm path: it is only released by the "unchanged" button.
 *
 * - A picture review has its own confirm (black out / attach), meaningful with nothing outlined: `proceed`.
 * - A paste only says nothing was pasted (cancelling would offer to paste the original).
 * - A typed message is abandoned (it stays in the box) and a file is not attached: the sink's `cancelled`.
 */
import type { PiiSpan } from '../shared/message-types';

export type EmptyConfirmOutcome = 'proceed' | 'held';

export interface EmptyConfirmSink {
  confirm?(approved: PiiSpan[]): void;
  cancelled(originalText: string): void;
}

export function holdEmptyConfirm(
  sink: EmptyConfirmSink,
  approved: readonly PiiSpan[],
  originalText: string,
  isPasteSink: boolean,
  notify: () => void,
): EmptyConfirmOutcome {
  if (approved.length > 0 || sink.confirm) return 'proceed';
  notify();
  if (!isPasteSink) sink.cancelled(originalText);
  return 'held';
}
