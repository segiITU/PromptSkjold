import type { BenchmarkExample, BenchmarkGoldSpan } from './contracts';
import type { EntityType } from '../shared/message-types';

/**
 * Synthetic long Danish documents with known personal data, for timing the file check and for measuring
 * recall on texts far longer than the OpenPII examples. Seeded, so every run gets the same documents.
 * Every value is made up; names and streets are common Danish ones, numbers are generated.
 */

const FIRST_NAMES = [
  'Mette', 'Lars', 'Anne', 'Søren', 'Camilla', 'Mikkel', 'Louise', 'Rasmus', 'Ida', 'Frederik',
  'Line', 'Jesper', 'Maria', 'Henrik', 'Sofie', 'Thomas', 'Julie', 'Anders', 'Katrine', 'Martin',
];
const LAST_NAMES = [
  'Hansen', 'Nielsen', 'Jensen', 'Pedersen', 'Andersen', 'Christensen', 'Larsen', 'Sørensen', 'Rasmussen',
  'Jørgensen', 'Petersen', 'Madsen', 'Kristensen', 'Olsen', 'Thomsen', 'Poulsen', 'Johansen', 'Møller',
];
const STREETS = [
  'Vestergade', 'Nørregade', 'Østerbrogade', 'Algade', 'Skolevej', 'Kirkevej', 'Møllevej', 'Søndergade',
  'Strandvejen', 'Bredgade', 'Jernbanegade', 'Klostervej',
];
const TOWNS = [
  ['8000', 'Aarhus C'], ['5000', 'Odense C'], ['2100', 'København Ø'], ['9000', 'Aalborg'], ['7100', 'Vejle'],
  ['6700', 'Esbjerg'], ['4000', 'Roskilde'], ['8900', 'Randers C'],
] as const;
const DOMAINS = ['firma.dk', 'kommune.dk', 'post.dk', 'mail.dk', 'virksomhed.dk'];

/** Neutral prose between the personal data: what fills most of a real report, contract or case file. */
const FILLER = [
  'Projektet er gennemført i samarbejde med flere afdelinger, og resultaterne er samlet i denne rapport.',
  'Der blev afholdt et opfølgende møde, hvor de næste skridt og tidsplanen for implementeringen blev drøftet.',
  'Budgettet for det kommende kvartal fastholdes, men der afsættes en mindre pulje til uforudsete udgifter.',
  'Arbejdsgruppen anbefaler, at retningslinjerne revideres, så de afspejler den nuværende praksis.',
  'Evalueringen viser en markant forbedring i svartider og en højere tilfredshed blandt brugerne.',
  'Alle aftaler er indgået i overensstemmelse med gældende lovgivning og virksomhedens interne politikker.',
  'Næste statusmøde planlægges til begyndelsen af næste måned, hvor de første resultater præsenteres.',
  'The steering committee approved the revised scope and asked for a short written summary of the risks.',
  'Leverandøren har bekræftet, at systemet kan opgraderes uden nedetid i den normale arbejdstid.',
  'Medarbejderne har modtaget undervisning i de nye arbejdsgange, og materialet ligger på intranettet.',
];
/** Repeated on every page of a real document (header/footer); repetition is part of what is measured. */
const BOILERPLATE = 'Fortroligt – kun til intern brug. Side genereret automatisk af dokumentsystemet.';

export type LongDocumentShape = 'prose' | 'table';

export interface LongDocumentOptions {
  targetChars: number;
  seed: number;
  shape?: LongDocumentShape;
  /** Average characters between two pieces of personal data. */
  piiEvery?: number;
}

function rng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

const encoder = new TextEncoder();
const bytes = (text: string): number => encoder.encode(text).length;

function ibanCheckDigits(country: string, bban: string): string {
  const numeric = `${bban}${country}00`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let remainder = 0;
  for (const digit of numeric) remainder = (remainder * 10 + Number(digit)) % 97;
  return String(98 - remainder).padStart(2, '0');
}

class DocumentBuilder {
  text = '';
  private byteLength = 0;
  readonly gold: BenchmarkGoldSpan[] = [];

  add(piece: string): void {
    this.text += piece;
    this.byteLength += bytes(piece);
  }

  value(piece: string, entityType: EntityType): void {
    const start = this.byteLength;
    this.add(piece);
    this.gold.push({ start, end: this.byteLength, entity_type: entityType, text: piece });
  }
}

export function generateLongDocument(options: LongDocumentOptions): BenchmarkExample {
  const random = rng(options.seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const digits = (n: number): string => Array.from({ length: n }, () => Math.floor(random() * 10)).join('');
  const shape = options.shape ?? 'prose';
  const piiEvery = options.piiEvery ?? 700;
  const doc = new DocumentBuilder();

  const person = () => `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
  const cpr = () => {
    const day = 1 + Math.floor(random() * 28);
    const month = 1 + Math.floor(random() * 12);
    const year = 50 + Math.floor(random() * 49);
    return `${String(day).padStart(2, '0')}${String(month).padStart(2, '0')}${year}-${digits(4)}`;
  };
  const phone = () => `${2 + Math.floor(random() * 7)}${digits(1)} ${digits(2)} ${digits(2)} ${digits(2)}`;
  const email = (name: string) =>
    `${name.toLowerCase().replace(/ø/g, 'oe').replace(/æ/g, 'ae').replace(/å/g, 'aa').replace(' ', '.')}@${pick(DOMAINS)}`;
  const iban = () => {
    const bban = digits(14);
    return `DK${ibanCheckDigits('DK', bban)}${bban}`.replace(/(.{4})/g, '$1 ').trim();
  };
  const address = () => {
    const [zip, town] = pick(TOWNS);
    return `${pick(STREETS)} ${1 + Math.floor(random() * 120)}, ${zip} ${town}`;
  };

  let sinceValue = 0;
  let line = 0;
  while (doc.text.length < options.targetChars) {
    line += 1;
    if (line % 25 === 0) {
      doc.add(`\n${BOILERPLATE}\n\n`);
      continue;
    }
    if (sinceValue < piiEvery) {
      const filler = shape === 'table'
        ? `${digits(4)}\t${pick(['Udbetaling', 'Kørsel', 'Materialer', 'Konsulent'])}\t${digits(5)},00 kr.\n`
        : `${pick(FILLER)} `;
      doc.add(filler);
      sinceValue += filler.length;
      continue;
    }
    sinceValue = 0;
    const name = person();
    const kind = Math.floor(random() * 6);
    if (shape === 'table') {
      doc.value(name, 'PERSON');
      doc.add('\t');
      doc.value(cpr(), 'CPR');
      doc.add('\t');
      doc.value(email(name), 'EMAIL');
      doc.add('\t');
      doc.value(phone(), 'PHONE');
      doc.add('\n');
      continue;
    }
    switch (kind) {
      case 0:
        doc.add('\n\nSagen vedrører ');
        doc.value(name, 'PERSON');
        doc.add(', CPR-nr. ');
        doc.value(cpr(), 'CPR');
        doc.add(', som bor på ');
        doc.value(address(), 'ADDRESS');
        doc.add('. ');
        break;
      case 1:
        doc.add('Kontaktperson er ');
        doc.value(name, 'PERSON');
        doc.add(' (e-mail: ');
        doc.value(email(name), 'EMAIL');
        doc.add(', tlf. ');
        doc.value(phone(), 'PHONE');
        doc.add('). ');
        break;
      case 2:
        doc.add('Beløbet udbetales til ');
        doc.value(name, 'PERSON');
        doc.add(' på kontoen ');
        doc.value(iban(), 'IBAN');
        doc.add('. ');
        break;
      case 3:
        doc.add('\nI går talte jeg med ');
        doc.value(name, 'PERSON');
        doc.add(', der kan kontaktes på ');
        doc.value(email(name), 'EMAIL');
        doc.add('. ');
        break;
      case 4:
        doc.add('Please send the signed copy to ');
        doc.value(name, 'PERSON');
        doc.add(' at ');
        doc.value(address(), 'ADDRESS');
        doc.add(' or call ');
        doc.value(`+45 ${phone()}`, 'PHONE');
        doc.add('. ');
        break;
      default:
        doc.add('Medarbejderen ');
        doc.value(name, 'PERSON');
        doc.add(' (CPR ');
        doc.value(cpr(), 'CPR');
        doc.add(') er ansat pr. 1. marts. ');
        break;
    }
  }

  return {
    recordType: 'example',
    id: `long-${shape}-${options.targetChars}-${options.seed}`,
    language: 'da',
    lengthBucket: 'long',
    text: doc.text,
    goldSpans: doc.gold,
    source: { dataset: 'synthetic-long-documents', recordId: String(options.seed), split: 'bench', sourceRow: 0 },
  };
}

/**
 * The gold spans moved onto the text a file reader produced (PDF lines are wrapped, Word cells become tabs), so
 * recall can be scored on the text the detector actually saw. Values are found in order, with any run of
 * whitespace allowed to stand for any other; a value the reader lost is dropped from the gold.
 */
export function relocateGold(example: BenchmarkExample, extracted: string): BenchmarkExample {
  const gold: BenchmarkGoldSpan[] = [];
  let from = 0;
  for (const span of example.goldSpans) {
    const pattern = new RegExp(
      span.text.split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'),
      'g',
    );
    pattern.lastIndex = from;
    const match = pattern.exec(extracted);
    if (!match) continue;
    const start = bytes(extracted.slice(0, match.index));
    gold.push({ ...span, start, end: start + bytes(match[0]), text: match[0] });
    from = match.index + match[0].length;
  }
  return { ...example, text: extracted, goldSpans: gold };
}
