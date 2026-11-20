/**
 * Decides when a text selection in the review reaches the "Marker som personoplysning" dialog.
 *
 * `selectionchange` fires on every mouse move of a drag. Passing each half-made selection on made the dialog
 * close and reopen (replaying its entrance) whenever the selection went empty and back, and resize with every
 * line the live snippet wrapped onto. While a pointer button is held the selection is therefore left alone and
 * read once on release; keyboard selection, which has no pointer down, still follows at once.
 */
export interface SelectionGate {
  pointerDown(): void;
  /** Also for pointercancel and window blur, so a gesture that ends elsewhere never leaves the gate shut. */
  pointerUp(): void;
  selectionChange(): void;
}

export function createSelectionGate(
  read: () => string | null,
  commit: (snippet: string | null) => void,
): SelectionGate {
  let held = false;
  return {
    pointerDown() {
      held = true;
    },
    pointerUp() {
      if (!held) return;
      held = false;
      commit(read());
    },
    selectionChange() {
      if (!held) commit(read());
    },
  };
}
