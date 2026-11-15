import { editableHostOf, isPlausibleComposerTarget } from './paste-interceptor';
import { readComposerText } from './submit-interceptor';

/** How a field the user is working in relates to the message box the site adapter knows. */
export type FieldKind = 'adapter' | 'generic' | 'unvouched';

export interface FieldWatchDeps {
  /** The message box as the site adapter finds it right now. */
  adapterInput(): HTMLElement | null;
  /** How many personal-data items the local check finds in `text` (after the user's own filters). */
  countFindings(text: string): Promise<number>;
  /**
   * Called when the user starts working in a multi-line field:
   * `adapter` the site's message box; `generic` the adapter finds no message box, so this field is taken in
   * its place; `unvouched` another field (an edit box, a settings field) whose text is not checked on send.
   */
  onField(kind: FieldKind): void;
  /** A field that is not checked on send now holds `count` personal-data items. Reported once per field until it is clean again. */
  onUncheckedFindings(count: number): void;
  /** Shortest text worth checking. */
  minLength: number;
  /** Quiet time after the last key press before a field is checked. */
  debounceMs?: number;
}

const DEFAULT_DEBOUNCE_MS = 1200;

/**
 * Watches the multi-line fields the user types in.
 *
 * Send is only held for the message box. Text typed into any other box on the page (the box that opens when
 * an earlier message is edited, a settings field) goes out when the site decides, and the extension cannot
 * tell which key or button does that. What it can do is read such a box while the user types and say so when
 * it holds personal data, instead of letting it pass with nothing said.
 *
 * It also reports, at the moment the user starts typing, whether the adapter still finds the message box.
 * That used to be found out only by a paste.
 */
export class FieldWatch {
  private enabled = false;
  private timers = new WeakMap<HTMLElement, number>();
  private lastChecked = new WeakMap<HTMLElement, string>();
  private warned = new WeakSet<HTMLElement>();

  constructor(private readonly deps: FieldWatchDeps) {}

  start(): void {
    window.addEventListener('focusin', this.onFocus, true);
    window.addEventListener('input', this.onInput, true);
  }

  stop(): void {
    window.removeEventListener('focusin', this.onFocus, true);
    window.removeEventListener('input', this.onInput, true);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  /** The field an event is aimed at and how it relates to the adapter's message box; null for anything else. */
  private classify(event: Event): { host: HTMLElement; kind: FieldKind } | null {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const target = path[0] ?? event.target;
    if (!isPlausibleComposerTarget(target)) return null;
    const host = editableHostOf(target) ?? (target as HTMLElement);
    // The extension's own dialogs have text fields too.
    if (host.closest?.('[class^="pg-"], [id^="pg-"]')) return null;
    const adapterInput = this.deps.adapterInput();
    if (!adapterInput) return { host, kind: 'generic' };
    if (adapterInput === host || adapterInput.contains(host) || host.contains(adapterInput)) return { host, kind: 'adapter' };
    return { host, kind: 'unvouched' };
  }

  private readonly onFocus = (event: Event): void => {
    if (!this.enabled) return;
    const field = this.classify(event);
    if (field) this.deps.onField(field.kind);
  };

  private readonly onInput = (event: Event): void => {
    if (!this.enabled) return;
    const field = this.classify(event);
    if (!field) return;
    this.deps.onField(field.kind);
    // The message box (found or taken on a guess) is checked when it is sent.
    if (field.kind !== 'unvouched') return;

    const { host } = field;
    const pending = this.timers.get(host);
    if (pending !== undefined) window.clearTimeout(pending);
    this.timers.set(
      host,
      window.setTimeout(() => {
        this.timers.delete(host);
        void this.check(host);
      }, this.deps.debounceMs ?? DEFAULT_DEBOUNCE_MS),
    );
  };

  private async check(host: HTMLElement): Promise<void> {
    if (!this.enabled || !host.isConnected) return;
    const text = readComposerText(host);
    if (text === this.lastChecked.get(host)) return;
    this.lastChecked.set(host, text);
    if (text.trim().length < this.deps.minLength) {
      this.warned.delete(host);
      return;
    }
    let count: number;
    try {
      count = await this.deps.countFindings(text);
    } catch {
      // A check that could not run says nothing either way; the next key press tries again.
      this.lastChecked.delete(host);
      return;
    }
    if (count === 0) {
      this.warned.delete(host);
      return;
    }
    if (this.warned.has(host)) return;
    this.warned.add(host);
    this.deps.onUncheckedFindings(count);
  }
}
