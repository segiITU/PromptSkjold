/**
 * "Kun bloker": when personal data is found, the paste is not inserted, the typed message is not sent and the
 * attachment is not attached. The review shows the findings read-only, and closing it is the only way out.
 *
 * The overlay already offers no other control in this mode; these callbacks make sure that even a stray
 * confirm (a keyboard shortcut, a stale handler) can never insert, send or attach anything.
 */
import type { PiiSpan } from '../shared/message-types';
import type { Replacement } from '../shared/anonymizer';
import type { StandInOrigin } from '../shared/stand-in-origin';

/** The parts of a review sink this module needs (see ReviewSink in the content script). */
export interface BlockableSink {
  origin?: StandInOrigin;
  original(text: string): void;
  anonymized(text: string, replacements?: Replacement[]): void;
  confirm?(approved: PiiSpan[]): void;
  extra?(approved: PiiSpan[]): void;
  cancelled(originalText: string): void;
  /** What closing a blocked review does, when it differs from cancelling (a paste must not ask to paste the original). */
  blocked?(originalText: string): void;
}

export type BlockedKind = 'paste' | 'send' | 'file';

/** Which kind of action a sink stands for, for the explanation in the review. */
export function blockedKind(sink: BlockableSink, known: { paste?: BlockableSink; submit?: BlockableSink }): BlockedKind {
  if (sink === known.paste) return 'paste';
  if (sink === known.submit) return 'send';
  return 'file';
}

export interface BlockedCallbacks {
  onConfirm: (approved: PiiSpan[]) => void;
  onPasteOriginal: () => void;
  onExtraAction?: (approved: PiiSpan[]) => void;
  onCancel: () => void;
}

/** The overlay's outcome callbacks for a blocked review. */
export function blockedReviewCallbacks(sink: BlockableSink, originalText: string, stillCurrent: () => boolean): BlockedCallbacks {
  const nothing = (): void => undefined;
  return {
    onConfirm: nothing,
    onPasteOriginal: nothing,
    onExtraAction: nothing,
    onCancel: () => {
      if (!stillCurrent()) return;
      (sink.blocked ?? sink.cancelled).call(sink, originalText);
    },
  };
}
