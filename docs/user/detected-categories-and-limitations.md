# Detected Categories And Limitations

PromptSkjold detects a beta set of structured and free-text personal or sensitive data categories before paste.

Supported beta sites:

- `chatgpt.com`
- `chat.openai.com`
- `claude.ai`
- `gemini.google.com`
- `copilot.microsoft.com` and `copilot.com`

## Categories

| Group | Categories | On by default |
| --- | --- | --- |
| Identity | `PERSON`, `USERNAME`, `ID_DOCUMENT`, `BIRTH_DATE`, `JOB_TITLE` | Yes |
| Contact | `EMAIL`, `PHONE`, `ADDRESS` | Yes |
| Financial (money and ID numbers) | `CREDIT_CARD`, `IBAN`, `BANK_ACCOUNT`, `SSN`, `CPR`, `FINANCIAL_INFO` | Yes |
| Password | `PASSWORD` | Yes |
| CVR numbers | `CVR` | No |
| Location | `LOCATION` | No |
| Network | `IP_ADDRESS` | No |
| Organization | `ORGANIZATION` | No |
| Low-signal | `URL`, `DATE`, `MISC` | No |

Groups that are off by default can be switched on in the popup or on the options page. Low-signal categories can be noisy, so they are best left off unless you need them.

Job titles, birth dates, salary, places and organisations are details about a person rather than ways to identify one. They are flagged when the same text also contains a name or another direct identifier (an e-mail address, a phone number, a CPR number and so on). "Jeg tjener 42.000 kr. om måneden" on its own is therefore not flagged, while "Mette Hansen tjener 42.000 kr. om måneden" is.

CPR numbers are found written as `010190-1234`, `010190 1234`, `010190.1234`, with a dotted or slashed date (`01.01.90-1234`, `01/01/1990-1234`), and with the non-breaking hyphen, en dash or minus sign that Word and PDFs often use. Ten digits without a separator (`0101901234`) need a CPR word nearby. Invisible characters inside a value and full-width digits are read through, and e-mail addresses written with brackets (`mette (at) gmail (dot) com`) are found. A value split over two lines is not.

## CVR Numbers

Danish company (CVR) numbers are only looked for when **CVR-numre** is switched on. Any 8-digit number, also written as four pairs (`34 85 92 84`), counts as a CVR number when one of these words stands right before it on the same line, in upper or lower case:

- `cvr`, `cvr.`, `CVR:`, `CVR-nr.`, `cvr nr`, `cvr.nr.`, `CVR-nummer`
- `virksomhedsnummer`, `virksomhedsnr.`
- `SE-nr.`, `SE nummer`

An `er`, `nr.` or a colon may sit between the word and the number (`cvr er 48295748`). The CVR check digit is not required: a number that passes it (weights 2, 7, 6, 5, 4, 3, 2, 1; the sum divisible by 11) only gets a higher confidence. A CVR number written without one of these words is not found.

It becomes `[CVR_1]`. While the switch is off, these numbers are treated exactly as before: they are not flagged, and not taken for phone numbers.

## What Pattern Detection Handles Best

Pattern recognizers are strongest when the text has a stable format, such as email addresses, credit card numbers, IBANs, IP addresses, and some phone numbers.

## What Local AI Helps With

Local AI can help identify context-sensitive spans such as person names, organizations, addresses, locations, usernames, passwords, and miscellaneous sensitive phrases. It can still miss spans or flag harmless text.

## Files And Images

When file review is turned on (options, "Check images and PDFs"), these limits apply.

| File type | Read | Limits |
| --- | --- | --- |
| Images: png, jpeg, webp, bmp, gif | OCR | 15 MB. Longest side is scaled down to 3,500 px. |
| PDF | Text layer, and OCR for scanned pages | 25 MB. Text read from up to 500 pages; OCR on the first 20 scanned pages; blacked-out copy up to 20 pages. |
| Word (`.docx`) | Body text | 15 MB. |
| Excel (`.xlsx`) | Text and numbers in every sheet, row by row | 15 MB. Changed cells become plain text and the original value is removed from the file. |
| PowerPoint (`.pptx`) | Slide text, speaker notes, SmartArt text | 15 MB. |
| Plain text: txt, csv, tsv, md, markdown, log, json, xml, html, htm, yaml, yml, ini, eml, vcf, ics, and any other `text/*` type | The text | 5 MB. |
| Configuration, scripts and source code: env (also `.env`), conf, cfg, config, toml, properties, sql, tex, py, js, mjs, cjs, ts, jsx, tsx, java, kt, cs, go, rb, php, rs, swift, c, h, cpp, hpp, r, scala, sh, bash, zsh, ps1, bat, cmd | The text | 5 MB. |

The Local AI reads a file's text for at most 2 minutes, enough for about 200,000 characters on a computer with 8 cores (less on a slower one). Text beyond that is checked by the patterns only, and the review says that part of the file was not fully checked.

**Not read** (the file is passed on without a check): OpenDocument files, old Office files (`.doc`, `.xls`, `.ppt`), `.rtf`, `.heic`, `.tiff`, archives, and any other type. Word headers, footers, footnotes and comments, Excel and PowerPoint comments and charts, and the author and title stored inside Office files are also not read.

Other things to know:

- OCR reads Danish and English. It is good on clean scans and screenshots, and weak on photos, handwriting, curved pages, small tilts and very small text. A picture or scanned page that is turned a quarter turn or upside down is read again in the other directions. When the text still cannot be read clearly, the review or the question before attaching says so, because personal data in it may have been missed. A misread word can hide an identifier from detection (for example `Anszttelsesnr: 004582`).
- Faces, signatures, fingerprints and logos in images are not detected.
- Blacked-out images and PDFs hide only what was found and located. A found item that OCR could not locate on the page is reported in the review and would stay visible. Check the preview.
  - Matching tolerates the usual OCR slips: `I`/`l`/`1`, `O`/`0` and a lost or swapped `æ`, `ø` or `å` count as the same character, and a name, address or email that is one character off is still found. Numbers (CPR, phone, account) must match exactly, so a number OCR misread stays reported rather than guessed.
  - When some items still cannot be located in a PDF, the warning offers "Vedhæft som anonymiseret tekst": a `.txt` made from the text that was read, with the items replaced. It is a transcription, not the document: layout, pictures and signatures are missing, and OCR reading errors in other text (such as amounts) are carried over. Check it before relying on it.
- A blacked-out PDF is made of page pictures, so it is larger and cannot be searched. Its original metadata is not copied.
- Files added by a route the extension does not see are not checked. The extension watches choosing, dropping and pasting files on the supported sites.
- Detection in a file has the same limits as detection in pasted text.

## Known Limits

- Send is held for the site's message box. Text typed in another box (for example the box that opens when you edit an earlier message) is not held; PromptSkjold warns while you type if such a box holds personal data.

- Detection can miss sensitive content.
- Detection can flag text that is not sensitive in context.
- Ambiguous words, short names, code, tables, and unusual formatting can reduce quality.
- Names are found best when typed normally. Names typed in all lowercase, with spelling mistakes, or as speech-to-text (no punctuation, numbers written out) are missed more often, and so are some multi-part names with particles (`victor de la motte`).
- Names that are also public figures, brands, product or pet names are flagged as people. This is deliberate: it is safer to ask than to miss a private person with the same name, and you can leave them unchanged in the review.
- Long job titles (`teamleder for løn og personale`) can be marked only in part, and salary or debt amounts in table rows or less common currencies can be missed.
- Only Latin-script names are read well; Arabic, Cyrillic and other scripts are largely not recognised.
- In an independent test on 260 prompts written in many voices (teenagers, older users, non-native writers, parents, small businesses), about 85% of prompts with personal data were fully covered and about 40% of harmless casual prompts were flagged. On business-style prompts the figures were about 93% and 6%. These are small samples; see `research/codex-eval/`.
- Local AI can be unavailable, slow, or degraded depending on browser and device resources.
- Restoration depends on local placeholder or vault records and may not handle every response rewrite.
- Unsupported sites are outside the first public beta scope.

PromptSkjold supports local review before sending. It does not guarantee perfect detection, prevention, or regulatory compliance.
