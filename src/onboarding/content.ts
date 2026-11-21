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
  da: 'PromptSkjold er et hjælpeværktøj, ikke en garanti. Det kan overse personoplysninger eller markere oplysninger ved en fejl. Det erstatter hverken din egen vurdering eller en manuel gennemgang, før du sender.',
  en: 'PromptSkjold is an aid, not a guarantee. It can miss personal data or flag the wrong thing, and it does not replace your own judgement or a manual review before you send.',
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
  replaceLanguage: { da: 'Sprog i erstatningsteksten', en: 'Language of replacements' },
  replaceAuto: { da: 'Samme sprog som teksten', en: 'Match the text' },
  replaceDa: { da: 'Dansk', en: 'Danish' },
  replaceEn: { da: 'Engelsk', en: 'English' },
  pinTitle: { da: 'Tip: fastgør PromptSkjold', en: 'Tip: pin PromptSkjold' },
  pinBody: {
    da: 'Klik på puslespilsikonet i browserens værktøjslinje og derefter på tegnestiften ud for PromptSkjold, så det altid er lige ved hånden.',
    en: "Click the puzzle-piece icon in the browser's toolbar and choose the pin next to PromptSkjold so it is always at hand.",
  },
  demoFound: { da: '5 følsomme oplysninger fundet', en: '5 sensitive items found' },
  demoButton: { da: 'Erstat og indsæt', en: 'Replace & paste' },
  demoReplaced: { da: '5 oplysninger erstattet', en: '5 items replaced' },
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
 * items marked, and with them replaced. `ph` is the placeholder the item gets.
 */
export type DemoPart = { t: string; ph?: string };
export const DEMO: Record<Lang, DemoPart[]> = {
  da: [
    { t: 'Hej, jeg hedder ' }, { t: 'Sebastian Gilson', ph: '[PERSON_1]' },
    { t: ', og jeg er ' }, { t: 'AI-udvikler', ph: '[JOB_TITLE_1]' },
    { t: ' hos ' }, { t: 'ermias.ai', ph: '[EMAIL_1]' },
    { t: '. Mit CPR-nummer er ' }, { t: '121212-1212', ph: '[CPR_1]' },
    { t: ', og jeg tjener omkring ' }, { t: '100 kr.', ph: '[FINANCIAL_INFO_1]' },
    { t: ' om måneden – heraf bruger jeg 20 kr. om måneden på lakrids.' },
  ],
  en: [
    { t: 'Hi, my name is ' }, { t: 'Sebastian Gilson', ph: '[PERSON_1]' },
    { t: ', and I am an ' }, { t: 'AI developer', ph: '[JOB_TITLE_1]' },
    { t: ' at ' }, { t: 'ermias.ai', ph: '[EMAIL_1]' },
    { t: '. My CPR number is ' }, { t: '121212-1212', ph: '[CPR_1]' },
    { t: ', and I earn about ' }, { t: '100 kr.', ph: '[FINANCIAL_INFO_1]' },
    { t: ' a month – of which I spend 20 kr. a month on liquorice.' },
  ],
};

export const EXTERNAL_LINKS = {
  repo: 'https://github.com/segiITU/PromptSkjold',
  issues: 'https://github.com/segiITU/PromptSkjold/issues/new/choose',
  contributing: 'https://github.com/segiITU/PromptSkjold/blob/main/CONTRIBUTING.md',
  ermias: 'https://ermias.ai',
} as const;

/** The categories offered on the last slide, with what each covers. */
export const FLAG_GROUPS: Array<{ id: GroupName; label: Text; covers: Text }> = [
  { id: 'Identity', label: { da: 'Navne og identitet', en: 'Names and identity' }, covers: { da: 'navne, brugernavne, ID-dokumenter, fødselsdato, stilling', en: 'names, usernames, ID documents, birth date, job title' } },
  { id: 'Contact', label: { da: 'Kontaktoplysninger', en: 'Contact details' }, covers: { da: 'e-mailadresser, telefonnumre, adresser', en: 'email addresses, phone numbers, addresses' } },
  { id: 'Financial', label: { da: 'Økonomi og CPR-numre', en: 'Money and CPR numbers' }, covers: { da: 'kortnumre, IBAN-numre, kontonumre, CPR-numre, løn', en: 'card numbers, IBANs, account numbers, CPR numbers, salary' } },
  { id: 'Password', label: { da: 'Adgangskoder og nøgler', en: 'Passwords and keys' }, covers: { da: 'adgangskoder, API-nøgler, tokens', en: 'passwords, API keys, tokens' } },
  { id: 'Company', label: { da: 'CVR-numre', en: 'CVR numbers' }, covers: { da: 'virksomheders CVR-numre, når der står CVR ved', en: 'Danish company numbers, when labelled CVR' } },
  { id: 'Location', label: { da: 'Steder', en: 'Places' }, covers: { da: 'byer og lande', en: 'towns and countries' } },
  { id: 'Network', label: { da: 'Netværk', en: 'Network' }, covers: { da: 'IP-adresser', en: 'IP addresses' } },
  { id: 'Organization', label: { da: 'Organisationer', en: 'Organisations' }, covers: { da: 'virksomheder og arbejdspladser', en: 'companies and workplaces' } },
];
