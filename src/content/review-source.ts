import type { FileKind } from '../files/kinds';
import { t } from '../shared/i18n/core';

/** What the review is about, shown in the overlay's header: the attached file or the text in the prompt field. */
export type ReviewSource =
  | { kind: 'paste' }
  | { kind: 'prompt' }
  | { kind: 'file'; fileKind: FileKind; name: string; position?: { index: number; total: number } };

const FILE_KEYS = {
  pdf: 'ov.src.pdf',
  docx: 'ov.src.docx',
  xlsx: 'ov.src.xlsx',
  pptx: 'ov.src.pptx',
  text: 'ov.src.text',
  image: 'ov.src.image',
} as const satisfies Record<FileKind, string>;

export function reviewSourceLabel(source: ReviewSource): string {
  if (source.kind === 'paste') return t('ov.src.paste');
  if (source.kind === 'prompt') return t('ov.src.prompt');
  const label = t(FILE_KEYS[source.fileKind], { name: source.name });
  const position = source.position;
  return position && position.total > 1 ? t('ov.fileTitle', { i: position.index, total: position.total, name: label }) : label;
}
