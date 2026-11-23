import type { SiteAdapter } from './site-adapters/adapter-interface';
import { isTextFormControl } from './site-adapters/adapter-interface';
import type {
  CancelDetectionRequest,
  ComposerMatchState,
  DetectPiiRequest,
  DetectionCanceledResponse,
  NerCoverage,
  PiiResultResponse,
  PiiSpan,
} from '../shared/message-types';
import { MIN_PASTE_LENGTH } from '../shared/constants';
import { detectionOptionsFromSettings } from '../shared/detection-config';
import { loadSettings } from '../shared/storage';
import { sendRuntimeMessageBestEffort } from './runtime-messaging';
import { requirePiiResult } from '../shared/detection-result';

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

function isExtensionReloadError(message: string): boolean {
  const normalized = message.toLowerCase();
  return (
    normalized.includes('extension context invalidated') ||
    normalized.includes('context invalidated') ||
    normalized.includes('receiving end does not exist')
  );
}

export type CanceledPasteDecision = 'paste-original' | 'drop';

/**
 * How this page's message box was found for a paste.
 *
 * `adapter` — the site adapter resolved it, the intended case.
 * `generic` — the adapter did not, and the paste target itself was taken as
 *   the message box. Protection held; what the adapter knows about this site
 *   has gone stale.
 * `none` — neither. Text reached the page unreviewed, or reviewed text had
 *   nowhere to land.
 */
export type ComposerMatch = ComposerMatchState;

export interface PasteInterceptorCallbacks {
  onAnalyzing: () => void;
  onNoPii: (text: string) => void;
  onPiiDetected: (text: string, spans: PiiSpan[], timings?: { totalMs: number }) => void;
  onError: (error: string) => void;
  /** The model pass read only part of a very large text (pattern rules covered all of it). */
  onPartialCoverage?: (coverage: NerCoverage) => void;
  onCanceled: (explicitUserCancel?: boolean) => void;
  onExplicitCancelDecision?: (text: string) => Promise<CanceledPasteDecision> | CanceledPasteDecision;
  /**
   * Reports how the page's message box was found, each time it matters.
   *
   * `adapter` is proof on its own and clears any standing warning — a
   * supported site can stop matching for one route or one moment of a page's
   * build and match again afterwards. The other two are only reported for a
   * paste that mattered: enough text to have been reviewed, aimed at
   * something that could have accepted it.
   */
  onComposerLookup?: (match: ComposerMatch) => void;
  /** The reviewed text could not be put into the message box (the page did not take it). */
  onInsertFailed?: (text: string) => void;
}

export interface PasteInterceptorOptions {
  /** Delays detection until the content script has restored its local state. */
  waitForReady?: () => Promise<void>;
}

/**
 * Saved cursor/selection state so we can restore it after async detection.
 * `<textarea>` composers (ChatGPT's current client) keep their caret on
 * `selectionStart`/`selectionEnd`, which no DOM Range can describe, so the
 * two cases are tracked separately.
 */
type SavedSelection =
  | {
      kind: 'range';
      range: Range;
      inputElement: HTMLElement;
      /**
       * The same caret as text offsets into the editor. Rich editors (ProseMirror, Quill) rebuild their DOM
       * while the review is open, which leaves `range` pointing into nodes that are no longer in the page.
       */
      startOffset: number;
      endOffset: number;
    }
  | {
      kind: 'formControl';
      start: number;
      end: number;
      inputElement: HTMLTextAreaElement | HTMLInputElement;
    };

/**
 * Manages paste event interception on a monitored LLM chat page.
 */
export class PasteInterceptor {
  private adapter: SiteAdapter;
  private callbacks: PasteInterceptorCallbacks;
  private enabled = true;
  private requestCounter = 0;
  private readonly requestNamespace = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  private activeRequestId: string | null = null;
  private canceledRequestIds = new Set<string>();
  private savedSelection: SavedSelection | null = null;
  private activePasteText: string | null = null;
  private waitForReady: () => Promise<void>;
  private version = 0;
  private reviewUrl = window.location.href;
  /** Set while a drag that started inside a message box is under way: moving text within it is not new text. */
  private dragFromComposer = false;

  constructor(
    adapter: SiteAdapter,
    callbacks: PasteInterceptorCallbacks,
    options: PasteInterceptorOptions = {},
  ) {
    this.adapter = adapter;
    this.callbacks = callbacks;
    this.waitForReady = options.waitForReady ?? (() => Promise.resolve());
  }

  /** Start listening for paste events on the input element. */
  start(): void {
    // Capture on window so a page-level document listener cannot insert the
    // clipboard contents before the asynchronous review flow holds the paste.
    window.addEventListener('paste', this.handlePaste, true);
    // Text dropped into the message box is new text too, and is reviewed like a paste.
    window.addEventListener('dragstart', this.handleDragStart, true);
    window.addEventListener('dragend', this.handleDragEnd, true);
    window.addEventListener('drop', this.handleDrop, true);
  }

  /** Stop listening for paste events. */
  stop(): void {
    window.removeEventListener('paste', this.handlePaste, true);
    window.removeEventListener('dragstart', this.handleDragStart, true);
    window.removeEventListener('dragend', this.handleDragEnd, true);
    window.removeEventListener('drop', this.handleDrop, true);
    this.version++;
    this.activeRequestId = null;
    this.activePasteText = null;
    this.savedSelection = null;
  }

  /** Identifies the paste whose selection and asynchronous review are current. */
  get reviewVersion(): number {
    return this.version;
  }

  /** Async review/vault callbacks must recheck before touching a later paste. */
  isCurrentReview(version: number): boolean {
    return version === this.version && window.location.href === this.reviewUrl;
  }

  /** Enable or disable interception. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  cancelActiveDetection(): void {
    if (!this.activeRequestId) return;

    const requestId = this.activeRequestId;
    const text = this.activePasteText;
    const version = this.version;
    this.canceledRequestIds.add(requestId);
    this.activeRequestId = null;

    const request: CancelDetectionRequest = {
      type: 'CANCEL_DETECTION',
      payload: { requestId },
    };
    sendRuntimeMessageBestEffort(request);

    this.callbacks.onCanceled(true);
    void this.resolveExplicitCancellation(text, version);
  }

  private handlePaste = (event: ClipboardEvent): void => {
    if (!this.enabled) return;
    this.holdIncomingText(event, composedTarget(event), event.clipboardData?.getData('text/plain'));
  };

  private handleDragStart = (event: DragEvent): void => {
    const target = composedTarget(event);
    const adapterInput = this.adapter.getInputElement();
    this.dragFromComposer = !!target && (
      (!!adapterInput && (adapterInput === target || adapterInput.contains(target as Node))) || isPlausibleComposerTarget(target)
    );
  };

  private handleDragEnd = (): void => {
    this.dragFromComposer = false;
  };

  /**
   * Text dragged in from elsewhere on the page or from another program. Files are left to the attachment check, and
   * text moved within the message box itself is left alone. The drop point becomes the caret the reviewed text is
   * inserted at.
   */
  private handleDrop = (event: DragEvent): void => {
    if (!this.enabled) return;
    const moving = this.dragFromComposer;
    this.dragFromComposer = false;
    if (moving) return;
    const transfer = event.dataTransfer;
    if (!transfer || transfer.files.length > 0 || Array.from(transfer.types).includes('Files')) return;
    const target = composedTarget(event);
    const host = editableHostOf(target);
    if (host && !isTextFormControl(host)) {
      const caret = document.caretRangeFromPoint?.(event.clientX, event.clientY);
      if (caret && host.contains(caret.startContainer)) {
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(caret);
      }
    }
    this.holdIncomingText(event, target, transfer.getData('text/plain'));
  };

  /** Hold text arriving in a message box (a paste or a drop) for review; anything else is left to the page. */
  private holdIncomingText(event: Event, target: EventTarget | null, text: string | undefined): void {
    const adapterInput = this.adapter.getInputElement();

    // A successful lookup is evidence about the adapter regardless of where
    // this paste is aimed, so it is reported before anything else and clears
    // a standing warning even for a paste this interceptor will ignore.
    if (adapterInput) this.callbacks.onComposerLookup?.('adapter');

    const adapterOwnsTarget =
      !!adapterInput && (adapterInput === target || adapterInput.contains(target as Node | null));

    let inputElement: HTMLElement;
    let degraded = false;

    if (adapterOwnsTarget) {
      inputElement = adapterInput as HTMLElement;
    } else if (isPlausibleComposerTarget(target)) {
      // The adapter either found nothing or found something this paste is not
      // going into. Both are the same situation from here: a plausible
      // message box in front of us that the adapter does not vouch for.
      // Taking it is what keeps a vendor redesign from leaving pastes
      // unreviewed; saying so is what keeps that invisible from being fine.
      inputElement = editableHostOf(target) ?? (target as HTMLElement);
      degraded = true;
    } else {
      // A stray Ctrl+V, or a paste into a search or settings field. Neither
      // says anything about this page's message box.
      return;
    }

    if (!text || text.length < MIN_PASTE_LENGTH) return;

    const version = ++this.version;
    this.reviewUrl = window.location.href;
    // Retire the previous request before replacing its selection. Its late
    // result/finalizer must not clear this paste's request or caret state.
    if (this.activeRequestId) {
      const requestId = this.activeRequestId;
      this.canceledRequestIds.add(requestId);
      sendRuntimeMessageBestEffort({ type: 'CANCEL_DETECTION', payload: { requestId } } satisfies CancelDetectionRequest);
      this.activeRequestId = null;
      this.activePasteText = null;
    }

    if (degraded) this.callbacks.onComposerLookup?.('generic');

    // Save the current cursor/selection before preventing default —
    // this lets us insert at the right position after async detection.
    this.savedSelection = null;
    if (isTextFormControl(inputElement)) {
      this.savedSelection = {
        kind: 'formControl',
        start: inputElement.selectionStart ?? inputElement.value.length,
        end: inputElement.selectionEnd ?? inputElement.value.length,
        inputElement,
      };
    } else {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0).cloneRange();
        const startOffset = textOffsetOf(inputElement, range.startContainer, range.startOffset);
        const endOffset = textOffsetOf(inputElement, range.endContainer, range.endOffset);
        this.savedSelection = {
          kind: 'range',
          range,
          inputElement,
          startOffset: startOffset ?? textLengthOf(inputElement),
          endOffset: endOffset ?? startOffset ?? textLengthOf(inputElement),
        };
      }
    }

    // Block the default paste
    event.preventDefault();
    event.stopPropagation();

    void this.processPaste(text, version);
  }

  private async processPaste(text: string, version: number): Promise<void> {
    try {
      await this.waitForReady();
    } catch (error) {
      if (!this.isCurrentReview(version)) return;
      this.callbacks.onError(getErrorMessage(error));
      return;
    }

    if (!this.isCurrentReview(version)) return;

    // Settings can disable interception while the synchronous guard holds an
    // initial page-load paste. Restore that paste once the preference is known.
    if (!this.enabled) {
      this.pasteOriginal(text);
      return;
    }

    this.callbacks.onAnalyzing();
    await this.analyze(text, version);
  }

  private async analyze(text: string, version: number = this.version): Promise<void> {
    if (!this.isCurrentReview(version)) return;
    const requestId = `pg_${this.requestNamespace}_${++this.requestCounter}_${Date.now()}`;
    this.activeRequestId = requestId;
    this.activePasteText = text;

    try {
      const settings = await loadSettings();
      if (this.canceledRequestIds.delete(requestId) || !this.isCurrentReview(version)) {
        return;
      }

      const request: DetectPiiRequest = {
        type: 'DETECT_PII',
        payload: { text, requestId, config: detectionOptionsFromSettings(settings) },
      };

      const response: PiiResultResponse | DetectionCanceledResponse =
        await chrome.runtime.sendMessage(request);

      if (this.canceledRequestIds.delete(requestId) || !this.isCurrentReview(version)) {
        return;
      }

      if (response?.type === 'DETECTION_CANCELED') {
        this.activeRequestId = null;
        this.activePasteText = null;
        this.savedSelection = null;
        this.callbacks.onCanceled(false);
        return;
      }

      const { spans, timings } = requirePiiResult(response).payload;
      if (timings?.nerCoverage?.mode === 'partial') {
        this.callbacks.onPartialCoverage?.(timings.nerCoverage);
      }

      if (spans.length === 0) {
        if (timings?.nerCoverage?.mode === 'partial') {
          throw new Error('Local AI did not check all of this text. Paste held; try a smaller text or review your Local AI settings.');
        }
        this.callbacks.onNoPii(text);
      } else {
        this.callbacks.onPiiDetected(text, spans, timings);
      }
    } catch (err) {
      if (this.canceledRequestIds.delete(requestId) || !this.isCurrentReview(version)) {
        return;
      }

      const errorMessage = getErrorMessage(err);

      if (isExtensionReloadError(errorMessage)) {
        console.warn('[PG:content] Extension reloaded; refresh this page to reattach PromptSkjold.');
        this.savedSelection = null;
        this.callbacks.onError('Extension reloaded. Refresh this page and paste again.');
        return;
      }

      console.error('[PG:content] Detection error:', err);
      this.callbacks.onError(errorMessage);
    } finally {
      if (this.activeRequestId === requestId) {
        this.activeRequestId = null;
        this.activePasteText = null;
      }
    }
  }

  private async resolveExplicitCancellation(text: string | null, version: number): Promise<void> {
    try {
      if (!this.isCurrentReview(version)) return;
      if (text && this.callbacks.onExplicitCancelDecision) {
        const decision = await this.callbacks.onExplicitCancelDecision(text);
        if (!this.isCurrentReview(version)) return;
        if (decision === 'paste-original') {
          this.pasteOriginal(text);
          return;
        }
      }
    } catch (error) {
      if (!this.isCurrentReview(version)) return;
      console.error('[PG:content] Cancel decision failed:', error);
    } finally {
      if (this.isCurrentReview(version)) {
        this.activePasteText = null;
        this.savedSelection = null;
      }
    }
  }

  /** Restore the saved cursor position so text inserts at the original caret. */
  private restoreSelection(): void {
    const saved = this.savedSelection;
    if (!saved) return;
    this.savedSelection = null;

    saved.inputElement.focus();

    if (saved.kind === 'formControl') {
      try {
        saved.inputElement.setSelectionRange(saved.start, saved.end);
      } catch {
        // Input types such as `email` reject setSelectionRange; the insert
        // still lands, just at the caret the browser chose on focus.
      }
      return;
    }

    const selection = window.getSelection();
    if (selection) {
      // The saved range is live: when the editor replaces its nodes while the review is open, the browser
      // moves it to the start of the editor. It is only trusted while it still covers the same text offsets;
      // otherwise the caret is rebuilt from those offsets in the editor's current DOM.
      const root = saved.inputElement;
      const intact =
        textOffsetOf(root, saved.range.startContainer, saved.range.startOffset) === saved.startOffset &&
        textOffsetOf(root, saved.range.endContainer, saved.range.endOffset) === saved.endOffset;
      selection.removeAllRanges();
      selection.addRange(intact ? saved.range : rangeAtTextOffsets(root, saved.startOffset, saved.endOffset));
    }
  }

  /** Insert original text into input (fallback on error). */
  pasteOriginal(text: string): void {
    this.insertIntoComposer(text);
  }

  /** Insert anonymized text into input. */
  pasteAnonymized(text: string): void {
    this.insertIntoComposer(text);
  }

  /**
   * Insert into the message box the paste came from.
   *
   * The target comes from the selection saved at paste time, not from a fresh
   * adapter lookup. Review is asynchronous, and asking the adapter again
   * afterwards means the insert can land somewhere else than the text was
   * taken from — or nowhere, if the adapter has stopped matching in between,
   * which is exactly when reviewed text must not be dropped.
   *
   * The adapter is consulted only when there is no saved selection, which is
   * an insert with no paste behind it.
   */
  private insertIntoComposer(text: string): void {
    const input = this.savedSelection?.inputElement ?? this.adapter.getInputElement();
    if (!input) {
      // The review ran and its result has nowhere to land. That used to be a
      // bare `if (input)` with no else, which is the same silence this signal
      // exists to end.
      this.callbacks.onComposerLookup?.('none');
      return;
    }

    this.restoreSelection();
    const before = composerText(input);
    this.adapter.insertText(input, text);
    // Some editors apply an insert a moment later; only a box that is still unchanged then has refused it.
    if (composerText(input) !== before) return;
    setTimeout(() => {
      if (composerText(input) === before) this.callbacks.onInsertFailed?.(text);
    }, INSERT_CHECK_MS);
  }
}

/** How long an editor may take to apply an insert before it counts as refused. */
const INSERT_CHECK_MS = 300;

function composerText(element: HTMLElement): string {
  return isTextFormControl(element) ? element.value : element.textContent ?? '';
}

function textLengthOf(root: Node): number {
  return root.textContent?.length ?? 0;
}

/** The position (container, offset) as an offset into the concatenated text of `root`, or null outside it. */
export function textOffsetOf(root: Node, container: Node, offset: number): number | null {
  if (container !== root && !root.contains(container)) return null;
  let before = 0;
  let target: Node | null;
  if (container.nodeType === Node.TEXT_NODE) {
    target = container;
  } else {
    // An element position: the text before its `offset`-th child.
    target = container.childNodes[offset] ?? null;
    if (!target) {
      // After the last child: everything up to the end of `container`.
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (container === node || container.contains(node) || precedes(node, container)) before += node.textContent?.length ?? 0;
      }
      return before;
    }
    offset = 0;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node === target) return before + offset;
    if (target.contains(node) || !precedes(node, target)) return before;
    before += node.textContent?.length ?? 0;
  }
  return before;
}

function precedes(a: Node, b: Node): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

/** A range in `root`'s current DOM covering the text offsets `start`..`end` (clamped to its text). */
export function rangeAtTextOffsets(root: Node, start: number, end: number): Range {
  const range = document.createRange();
  const place = (offset: number, setter: (node: Node, at: number) => void): void => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let last: Node | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (offset <= seen + length) return setter(node, offset - seen);
      seen += length;
      last = node;
    }
    if (last) setter(last, last.textContent?.length ?? 0);
    else setter(root, root.childNodes.length);
  };
  place(start, (node, at) => range.setStart(node, at));
  place(Math.max(start, end), (node, at) => range.setEnd(node, at));
  return range;
}

/**
 * The paste's real target.
 *
 * `event.target` is retargeted at the shadow host for a composer inside a
 * shadow root, which reads as "the message box is missing" when it is merely
 * encapsulated. `composedPath()[0]` is the node the user actually typed into.
 */
function composedTarget(event: Event): EventTarget | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  return path[0] ?? event.target;
}

/**
 * The editable element `target` belongs to: itself for a form control, the
 * `contenteditable` host for a node inside a rich editor. Insertion has to
 * address the host, not the paragraph the caret happened to be in.
 */
export function editableHostOf(target: EventTarget | null): HTMLElement | null {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') return null;
  if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') return element;
  return element.closest<HTMLElement>(
    '[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]',
  ) ?? (element.isContentEditable ? element : null);
}

/**
 * True when this paste target could plausibly be this page's message box —
 * the precondition for taking a paste the adapter did not vouch for.
 *
 * Two things are excluded. A target that accepts no text at all: a stray
 * Ctrl+V outside any field still reaches this listener, and says nothing
 * about the adapter. And a single-line `<input>`: every composer on every
 * supported site is a textarea or a contenteditable, so a paste into a search
 * or settings field is not evidence that the site's message box moved.
 *
 * Duck-typed rather than `instanceof`-checked so it also holds for elements
 * from another realm, matching `isTextFormControl`.
 */
export function isPlausibleComposerTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') return false;
  if (element.tagName === 'TEXTAREA') return true;
  // `isContentEditable` is the direct answer — and the only one that holds
  // for `contenteditable="plaintext-only"` or an inner node of an editable
  // host — but it is not implemented everywhere the tests run, so the
  // attribute lookup backs it up.
  if (element.isContentEditable) return true;
  return element.closest(
    '[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]',
  ) !== null;
}
