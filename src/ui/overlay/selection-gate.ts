/**
 * Decides when a text selection in the review reaches the "Markér som personoplysning" dialog.
 *
 * `selectionchange` fires on every mouse move of a drag. Passing each half-made selection on made the dialog
 * close and reopen (replaying its entrance) whenever the selection went empty and back, and resize with every
 * line the live snippet wrapped onto. While a pointer button is held the selection is therefore left alone and
 * read once on release; keyboard selection, which has no pointer down, still follows at once.
 */
export interface SelectionGate {
  /**
   * `onHandle`: the gesture drags the edge of a finding. It is not a selection, so nothing is read or
   * passed on until it ends, and its end passes nothing on either.
   */
  pointerDown(options?: { onHandle?: boolean }): void;
  /** Also for pointercancel and window blur, so a gesture that ends elsewhere never leaves the gate shut. */
  pointerUp(): void;
  selectionChange(): void;
}

export function createSelectionGate(
  read: () => string | null,
  commit: (snippet: string | null) => void,
): SelectionGate {
  let held: false | 'select' | 'handle' = false;
  return {
    pointerDown(options) {
      held = options?.onHandle ? 'handle' : 'select';
    },
    pointerUp() {
      const was = held;
      held = false;
      if (was === 'select') commit(read());
    },
    selectionChange() {
      if (!held) commit(read());
    },
  };
}
