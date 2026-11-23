import type { GroupName } from '../shared/message-types';

/**
 * Everything the welcome guide says, as plain data, so the wording can change
 * and the page can be restyled without touching the logic.
 */
export type Lang = 'da' | 'en';
export type Text = Record<Lang, string>;

export const SLIDE_IDS = ['how', 'sites', 'setup', 'about'] as const;
export type SlideId = (typeof SLIDE_IDS)[number];

export const SLIDES: Record<SlideId, { title: Text; body: Text }> = {
  how: {
    title: { da: 'Sådan beskytter PromptSkjold dig', en: 'How PromptSkjold protects you' },
    body: {
      da: "PromptSkjold tjekker det, du skriver, indsætter eller vedhæfter, på din egen computer, før det sendes til en AI-chat. Det gælder også billeder, scannede PDF'er og Word-filer: Teksten i dem læses lokalt (OCR) og tjekkes på samme måde. Excel- og PowerPoint-filer tjekkes kun, hvis du selv slår det til. Finder PromptSkjold personoplysninger som CPR-numre, navne eller kontonumre, kan du erstatte dem og sende beskeden videre. Intet forlader din computer, og du behøver ingen konto.",
      en: 'Before anything you type, paste or attach is sent to an AI chat, PromptSkjold checks it on your own computer. That includes images, scanned PDFs and Word files: the text in them is read locally (OCR) and checked the same way. Excel and PowerPoint files are only checked if you turn that on. If it finds personal data, such as CPR numbers, names or account numbers, you can replace it and send on. Nothing leaves your computer, and there is no account.',
    },
  },
  sites: {
    title: { da: 'Vælg, hvilke sider der skal beskyttes', en: 'Choose which sites to protect' },
    body: {
      da: 'PromptSkjold beskytter dig fra start på ChatGPT, Claude, Gemini og Copilot. Bruger du en anden AI-chat, kan du tilføje den her eller senere. Skriv adressen, og giv PromptSkjold adgang til den pågældende side, når browseren beder om det.',
      en: 'ChatGPT, Claude, Gemini and Copilot are protected from the start. If you use another chat, add it here or later: type the address and allow access to just that site when the browser asks.',
    },
  },
  setup: {
    title: { da: 'Tilpas indstillingerne', en: 'Set up' },
    body: {
      da: 'Standardindstillingerne passer til de fleste. Du kan altid ændre dem under Indstillinger.',
      en: 'The defaults suit most people. You can change them any time in the settings.',
    },
  },
  about: {
    title: { da: 'Åben kildekode', en: 'Open source' },
    body: {
      da: 'PromptSkjold har åben kildekode (Apache-2.0), så alle kan se i koden, hvordan det fungerer. Oplever du en fejl, eller overser PromptSkjold noget, kan du rapportere det på GitHub. Brug gerne opdigtede eksempler i stedet for rigtige personoplysninger. Har du lyst til at hjælpe, er du meget velkommen til at bidrage.',
      en: 'PromptSkjold is open source (Apache-2.0), so anyone can read what it does. If you hit a bug or it misses something, report it on GitHub, using made-up examples rather than real personal data. If you would like to help, contributions are very welcome.',
    },
  },
};

/** The limits notice shown on the first slide. */
export const LIMITS: Text = {
  da: 'PromptSkjold er et hjælpeværktøj til at identificere, blokere og anonymisere persondata, inden de bliver sendt til en AI-chatbot, og bruges på eget ansvar. Det kan overse personoplysninger eller markere oplysninger ved en fejl. Ved at bruge denne applikation er du indforstået med, at det hverken erstatter din egen vurdering eller en manuel gennemgang, før du sender tekst eller dokumenter til en AI-chatbot.',
  en: 'PromptSkjold is an aid for identifying, blocking and anonymising personal data before it is sent to an AI chatbot, and it is used at your own risk. It can miss personal data or flag the wrong thing. By using this application, you accept that it does not replace your own judgement or a manual review before you send text or documents to an AI chatbot.',
};

export const UI: Record<string, Text> = {
  next: { da: 'Næste', en: 'Next' },
  back: { da: 'Tilbage', en: 'Back' },
  done: { da: 'Færdig', en: 'Done' },
  language: { da: 'English', en: 'Dansk' },
  builtIn: { da: 'Beskyttet fra start', en: 'Protected from the start' },
  imageCheck: { da: 'Tjek billeder og scannede filer', en: 'Check images and scanned files' },
  imageCheckHint: { da: 'Læser tekst i billeder og scannede dokumenter, før de sendes', en: 'Reads text in images and scanned documents before they are sent' },
  officeCheck: { da: 'Tjek Excel- og PowerPoint-filer', en: 'Check Excel and PowerPoint files' },
  officeCheckHint: { da: 'Slået fra som standard, da det kan tage lang tid at tjekke store filer.', en: 'Off by default: large files can be slow to check.' },
  modeTitle: { da: 'Når der findes personoplysninger', en: 'When personal data is found' },
  modeAnonymize: { da: 'Anonymisér', en: 'Anonymise' },
  modeAnonymizeHint: { da: 'Vis det, der er fundet, og lad mig erstatte det, før det sendes.', en: 'Show what was found and let me replace it before it is sent.' },
  modeBlock: { da: 'Kun bloker', en: 'Block only' },
  modeBlockHint: { da: 'Stop indsættelsen, beskeden eller filen, og vis kun, hvad der blev fundet.', en: 'Stop the paste, the message or the file and only show what was found.' },
  flagTitle: { da: 'Hvad skal markeres?', en: 'What should be flagged?' },
  flagContext: {
    da: 'Stilling, fødselsdato, løn, steder og organisationer markeres, når de står i samme tekst som et navn eller en anden oplysning, der peger på en bestemt person.',
    en: 'Job titles, birth dates, salary, places and organisations are flagged when they appear in the same text as a name or another detail that points to a specific person.',
  },
  flagExamples: { da: 'Eksempler på, hvad der erstattes', en: 'Examples of what is replaced' },
  flagBecomes: { da: 'bliver til', en: 'becomes' },
  pinTitle: { da: 'Tip: fastgør PromptSkjold', en: 'Tip: pin PromptSkjold' },
  pinBody: {
    da: 'Klik på puslespilsikonet i browserens værktøjslinje og derefter på tegnestiften ud for PromptSkjold, så det altid er lige ved hånden.',
    en: "Click the puzzle-piece icon in the browser's toolbar and choose the pin next to PromptSkjold so it is always at hand.",
  },
  demoFound: { da: '4 følsomme oplysninger fundet', en: '4 sensitive items found' },
  demoButton: { da: 'Erstat og indsæt', en: 'Replace & paste' },
  demoReplaced: { da: '4 oplysninger erstattet', en: '4 items replaced' },
  demoLabel: { da: 'Eksempel på en besked før og efter anonymisering', en: 'Example message before and after anonymisation' },
  termsLabel: {
    da: 'Jeg forstår, at jeg bruger PromptSkjold på eget ansvar, og accepterer vilkårene.',
    en: 'I understand that PromptSkjold is used at my own risk, and I accept the terms.',
  },
  termsLink: { da: 'Læs vilkårene', en: 'Read the terms' },
  reportBug: { da: 'Rapportér en fejl', en: 'Report a bug' },
  contribute: { da: 'Bidrag', en: 'Contribute' },
  viewCode: { da: 'Se koden', en: 'View the code' },
  ctaTitle: { da: 'Lavet af ermias.ai', en: 'Made by ermias.ai' },
  ctaBody: { da: 'Vil du høre mere om vores arbejde med AI og privatliv?', en: 'Want to hear more about our work on AI and privacy?' },
  ctaButton: { da: 'Besøg ermias.ai', en: 'Visit ermias.ai' },
  demoAddButton: { da: 'Tilføj', en: 'Add' },
  demoActive: { da: 'PromptSkjold er aktivt på siden', en: 'PromptSkjold is active on this site' },
};

/**
 * The demo sentence, split so the same text can be shown plain, with the found
 * items marked, and with them replaced. `ph` is the placeholder the item gets. Checked against the real
 * detector: it finds exactly these items, with these spans, and nothing else.
 */
export type DemoPart = { t: string; ph?: string };
export const DEMO: Record<Lang, DemoPart[]> = {
  da: [
    { t: 'Hej, jeg hedder ' }, { t: 'Sebastian Gilson', ph: '[PERSON_1]' },
    { t: ', og jeg er ' }, { t: 'AI-udvikler', ph: '[JOB_TITLE_1]' },
    { t: '. Mit CPR-nummer er ' }, { t: '121212-1212', ph: '[CPR_1]' },
    { t: ', og jeg tjener ' }, { t: '100 kr.', ph: '[FINANCIAL_INFO_1]' },
    { t: ' om måneden – heraf bruger jeg 20 kr. om måneden på lakrids.' },
  ],
  en: [
    { t: 'Hi, my name is ' }, { t: 'Sebastian Gilson', ph: '[PERSON_1]' },
    { t: ', and I am an ' }, { t: 'AI developer', ph: '[JOB_TITLE_1]' },
    { t: '. My CPR number is ' }, { t: '121212-1212', ph: '[CPR_1]' },
    { t: ', and I earn ' }, { t: '100 kr.', ph: '[FINANCIAL_INFO_1]' },
    { t: ' a month – of which I spend 20 kr. a month on sweets.' },
  ],
};

export const EXTERNAL_LINKS = {
  repo: 'https://github.com/segiITU/PromptSkjold',
  issues: 'https://github.com/segiITU/PromptSkjold/issues/new/choose',
  contributing: 'https://github.com/segiITU/PromptSkjold/blob/main/CONTRIBUTING.md',
  ermias: 'https://ermias.ai',
} as const;

/** A detected value and the placeholder it becomes. */
export type FlagExample = { v: string; ph: string };

/**
 * The categories offered on the setup slide, with what each covers and examples of what PromptSkjold
 * replaces. Every example was checked against the real detector (pattern rules and the local AI model) in
 * an ordinary Danish sentence: keep it that way when adding one.
 */
export const FLAG_GROUPS: Array<{ id: GroupName; label: Text; covers: Text; examples: FlagExample[] }> = [
  { id: 'Identity', label: { da: 'Navne og identitet', en: 'Names and identity' }, covers: { da: 'navne, brugernavne, ID-dokumenter, fødselsdato, stilling', en: 'names, usernames, ID documents, birth date, job title' }, examples: [{ v: 'Mette Hansen', ph: '[PERSON_1]' }, { v: 'mette_h88', ph: '[USERNAME_1]' }, { v: '204516873', ph: '[ID_DOCUMENT_1]' }, { v: '14.03.1985', ph: '[BIRTH_DATE_1]' }, { v: 'sygeplejerske', ph: '[JOB_TITLE_1]' }] },
  { id: 'Contact', label: { da: 'Kontaktoplysninger', en: 'Contact details' }, covers: { da: 'e-mailadresser, telefonnumre, adresser', en: 'email addresses, phone numbers, addresses' }, examples: [{ v: 'mette.hansen@mail.dk', ph: '[EMAIL_1]' }, { v: '+45 20 12 34 56', ph: '[PHONE_1]' }, { v: 'Nyropsgade 30, 2. sal, 1780 København V', ph: '[ADDRESS_1]' }] },
  { id: 'Financial', label: { da: 'Økonomi og CPR-numre', en: 'Money and CPR numbers' }, covers: { da: 'kortnumre, IBAN-numre, kontonumre, CPR-numre, løn', en: 'card numbers, IBANs, account numbers, CPR numbers, salary' }, examples: [{ v: '4111 1111 1111 1111', ph: '[CREDIT_CARD_1]' }, { v: 'DK50 0040 0440 1162 43', ph: '[IBAN_1]' }, { v: '0012345678', ph: '[BANK_ACCOUNT_1]' }, { v: '010190-1234', ph: '[CPR_1]' }, { v: '42.000 kr.', ph: '[FINANCIAL_INFO_1]' }] },
  { id: 'Password', label: { da: 'Adgangskoder og nøgler', en: 'Passwords and keys' }, covers: { da: 'adgangskoder, API-nøgler, tokens', en: 'passwords, API keys, tokens' }, examples: [{ v: 'Sommer2024!', ph: '[PASSWORD_1]' }, { v: 'sk-live-7fK29xQpL3mZ8vR1', ph: '[PASSWORD_2]' }] },
  { id: 'Company', label: { da: 'CVR-numre', en: 'CVR numbers' }, covers: { da: 'virksomheders CVR-numre, når der står CVR ved', en: 'Danish company numbers, when labelled CVR' }, examples: [{ v: '12345678', ph: '[CVR_1]' }] },
  { id: 'Location', label: { da: 'Steder', en: 'Places' }, covers: { da: 'byer og lande', en: 'towns and countries' }, examples: [{ v: 'Odense', ph: '[LOCATION_1]' }, { v: 'Aalborg', ph: '[LOCATION_2]' }] },
  { id: 'Network', label: { da: 'Netværk', en: 'Network' }, covers: { da: 'IP-adresser', en: 'IP addresses' }, examples: [{ v: '192.168.1.20', ph: '[IP_ADDRESS_1]' }] },
  { id: 'Organization', label: { da: 'Organisationer', en: 'Organisations' }, covers: { da: 'virksomheder og arbejdspladser', en: 'companies and workplaces' }, examples: [{ v: 'Novo Nordisk', ph: '[ORGANIZATION_1]' }, { v: 'Region Syddanmark', ph: '[ORGANIZATION_2]' }] },
];
