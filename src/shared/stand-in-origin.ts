/**
 * Where the stand-ins of the conversation on screen came from: pasted or typed text, or an attached file.
 *
 * A reply that quotes an attached file's stand-ins gets no "Vis originaler" banner and no copy-with-originals
 * offer for them: only stand-ins that also went in as text are revealed. A stand-in counts as text as soon as
 * it was emitted from text once, in this session or (as an unmarked token of the stored record) an earlier one.
 *
 * No DOM, no storage, no `chrome.*` access.
 */
export type StandInOrigin = 'text' | 'file';

export class StandInOrigins {
  /** Emitted from a file in this session, and not (yet) from text. */
  private sessionFile = new Set<string>();
  /** Emitted from text in this session. */
  private sessionText = new Set<string>();
  /** From the stored record: tokens marked as file-only, and the others (text). */
  private recordFile = new Set<string>();
  private recordText = new Set<string>();

  /** Take in the stored record of the conversation now on screen. What this session emitted is kept. */
  load(record: { tokens: readonly string[]; fileTokens: readonly string[] }): void {
    this.recordFile = new Set(record.fileTokens);
    this.recordText = new Set(record.tokens.filter((token) => !this.recordFile.has(token)));
  }

  /** Forget this session's notes too: the tab moved on to another conversation. */
  clear(): void {
    this.sessionFile.clear();
    this.sessionText.clear();
    this.recordFile.clear();
    this.recordText.clear();
  }

  note(tokens: Iterable<string>, origin: StandInOrigin): void {
    for (const token of tokens) {
      if (origin === 'text') {
        this.sessionText.add(token);
        this.sessionFile.delete(token);
      } else if (!this.isText(token)) {
        this.sessionFile.add(token);
      }
    }
  }

  /** Tokens to keep out of reveal. */
  withheld(): Set<string> {
    const result = new Set<string>();
    for (const token of [...this.recordFile, ...this.sessionFile]) {
      if (!this.sessionText.has(token)) result.add(token);
    }
    return result;
  }

  /** What to write to the stored record: file marks to add, and marks to drop because text used the token. */
  marksToStore(): { add: string[]; remove: string[] } {
    return { add: [...this.sessionFile], remove: [...this.sessionText] };
  }

  private isText(token: string): boolean {
    return this.sessionText.has(token) || this.recordText.has(token);
  }
}
