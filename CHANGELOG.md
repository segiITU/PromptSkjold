# Changelog

All notable public changes to PromptSkjold are documented in this file. Entries from before the fork (mentioning Privacy Guardrail) come from the upstream DFKI project.

The project follows public beta release notes for `0.x` versions.

## [Unreleased]

### Your own sites

- When you refuse access to a site you add, it is shown as refused straight away. It could stay on "Sætter beskyttelse op…" for up to five minutes.
- "Prøv igen" now sets the site up again when you had already allowed access but the setup failed. Before, nothing happened.

### Security

- Updated the JSON library inside the detection engine to a version with security fixes. The fixed problems could not be triggered in PromptSkjold.

## [0.6.1] - Public Beta

### Detection

- A CPR number wrapped onto two lines with a dash on either side of the break (`010190` / `-1234`, `010190-` / `1234`) is found and replaced as a whole. Two numbers on separate lines without a dash are still left alone.

### Review and sending

- The review says what it is checking: `PDF-indhold: rapport.pdf`, `Word-indhold: …`, `Tekst i promptfeltet` or `Indsat tekst`. For a PDF, the replace button says that a text copy is attached ("Erstat og vedhæft som tekst").
- Chatbot tabs that were open before PromptSkjold was installed are protected straight away, without reloading the page.

### Look and feel

- The popup is white. Its first tab is called "Status" in Danish, and the status line is centred.
- Under Test, the checked text is shown right under the input and brought into view when the check finishes.

## [0.6.0] - Public Beta

The first release of PromptSkjold, the Danish and English fork of Privacy Guardrail 0.5.0. Everything below is new compared with that version.

### Detection

- A new Danish and English model, fine-tuned and about 22 MB, packaged inside the extension and run on the CPU. Model card: https://huggingface.co/ermias-ai/da-pii-mini-preview-21m
- Danish formats:
  - CPR numbers, also with a dot (`120166.5152`).
  - `+45`/`0045` phone numbers are matched in full. A bare 8-digit number counts as a phone number only with a phone word on the same line, and generic words such as "number" no longer count as one.
  - Bank accounts written as `Reg. 5678 konto 9876543210`. A tab-separated pair of numbers is only taken for an account when `reg` or `konto` stands before it.
- Written dates (`14. maj 1982`, `3 okt. 2024`, `14 May 1982`) and IPv6 addresses.
- E-mail addresses with Danish letters (`søren@firma.dk`).
- A password written straight after its keyword (`Adgangskoden Køkkenhave#82`), and user names and passwords inside web addresses.
- Salary and debt amounts in GBP, NOK, SEK and CHF.
- CVR numbers, under a new "CVR-numre" switch right after Adgangskoder. It is off by default. When on, any 8-digit number (also written `34 85 92 84`) counts as a CVR number when `cvr.`, `CVR:`, `CVR-nr.`, `cvr nr`, `CVR-nummer`, `virksomhedsnummer` or `SE-nr.` stands right before it (an "er" may sit between). The check digit is not required. It is replaced by `[CVR_1]`. While it is off, nothing changes.
- Names with particles such as `í`, `van der` or `de` (`Rói í Dali`) are kept as one name.
- Lowercase text is checked too. Fewer order numbers are taken for phone numbers.
- CPR numbers written with a dotted or slashed date (`01.01.90-1234`, `01/01/1990-1234`) or with the non-breaking hyphen, en dash or minus sign that Word and PDFs put in.
- Invisible characters (zero-width space, soft hyphen) inside a value and full-width digits (`０１０１９０-１２３４`) no longer hide it from the check; the whole value is replaced, invisible characters included.
- E-mail addresses written out with brackets (`mette (at) gmail (dot) com`, `mette[at]firma.dk`) and IBANs in lowercase (`dk5000400440116243`) are found.
- A typed message whose findings are all filtered away (an allowed value, a category switched off, an uncertain match) is sent on the first Enter again.
- A bare web domain such as `ermias.ai` is no longer taken for an e-mail address.
- Job titles, birth dates, salary, places and organisations are flagged when the text also names the person; the welcome guide now says so.
- Only Identitet, Kontakt, Penge og id-numre and Adgangskoder are checked by default. Netværk, Steder, Organisationer and Svage signaler are off until you switch them on, and a category you have already changed keeps your choice. The list now starts with the categories that are on: Identitet, Kontakt, Penge og id-numre and Adgangskoder.
- Known limits are listed in `docs/user/detected-categories-and-limitations.md`.

### Files and pictures

- Pictures, PDFs, scanned PDFs, Word and text files are checked before they are uploaded, with built-in Danish and English OCR. Excel and PowerPoint files are checked when "Tjek Excel- og PowerPoint-filer" is on. It is off by default, and while it is off a clearly visible notice, with a warning sign and a "Slå til" button, says these files go unchecked. The picture switch is now called "Tjek billeder og scannede filer".
- Files are recognised by their content, so a picture or document with no file type, the wrong type or another name is still checked.
- File names are checked. A name such as `Lønseddel_Mette_Hansen_010190.pdf` is shown in the review, and a replaced copy is attached under a cleaned name. A single word in a file name ("clean", "scannet") is no longer taken for a name, so a harmless file attaches without a review.
- Configuration files, scripts and source code (`.env`, `.toml`, `.sql`, `.py`, `.js` and similar) are read as text and checked, since passwords and keys tend to sit there.
- Word, Excel and PowerPoint:
  - Headers, footers, footnotes, endnotes, comments, deleted text, the author and the company are checked along with the body.
  - Cleaned copies lose the file properties, comments, deleted text and the authors of tracked changes. Excel copies also lose their formulas.
  - The review lists what is still not checked: charts, images, embedded files, custom XML and sheet names.
- PDF form fields and PDF comments are read and checked.
- Blacked-out copies tolerate common OCR misreads when finding an item on the page. On synthetic test scans, items left uncovered fell from 13 of 135 to 2. If some items still cannot be found on the page, you can attach an anonymised `.txt` instead ("Vedhæft som anonymiseret tekst").
- A picture or scan that comes out unreadable is read again, turned a quarter turn each way and upside down. Text that still cannot be read clearly (tilted, blurred, handwritten) is reported before the file is attached.
- Long files are checked faster. The model uses up to four processor threads, so a file of 50,000 characters takes about 10 seconds instead of 14, and 20 such files about 3 minutes instead of 5½.
- The Local AI reads the whole of an attached file. It used to stop after 20 seconds, which left most of a long document to the patterns alone; an attached file now gets up to 2 minutes. A file of 200,000 characters (about 100 pages) takes about 35 seconds instead of 21, and on synthetic test documents of that size the names found rose from 104 of 233 to 233 of 233, the addresses from 57 of 80 to 80 of 80, and the wrong findings fell from 253 to 4. A longer file is checked by the Local AI for 2 minutes and by the patterns throughout, and the review says that part of it was checked by patterns only. Pasted and typed text keeps the 20-second limit.
- The "Reading…" indicator shows how much of the file has been checked, as a percentage.
- With several files attached, the first review opens as soon as the first file is checked (for 50,000-character files about 10 seconds, where it could take up to 30), and the review of a long file appears sooner after its check.
- Cancel on the "Reading…" indicator now stops the check of the file being read, Word and text files included. That file and every file still waiting to be checked are left out; files PromptSkjold does not read are attached as usual.
- A file checked again with the same settings shortly after reuses the earlier result. It is kept in memory only and is gone when the Local AI unloads or the browser closes.

### Review and sending

- One person, one replacement. "Sebastian Gilson ... Sebastian ... Gilson" becomes `[PERSON_1]` all three times. This also holds with "Husk på tværs af samtaler" on and in replaced files. A first name shared by two people in the text ("Anna Berg" and "Anna Holm") is not tied to either, and the review preview now numbers people rather than mentions.
- A message is held, not sent, if the check cannot run. Your approval is tied to the exact text you reviewed and to the conversation, so resending, an old paste or cancelling cannot get around the review.
- After the review of a typed message, nothing is sent by itself. "Erstat og indsæt" puts the replaced text in the message box and "Indsæt uændret" leaves your text; you read it and press send. That send goes out without a second review as long as the text is unchanged; the same text typed again later is reviewed again. To have the message sent straight after the review, turn on "Send med det samme efter gennemgang"; the buttons then read "Erstat og send" and "Send uændret". When sending straight away, the replaced text is only sent once the page itself has taken it.
- Text dragged into the message box is reviewed like a paste.
- A chat page that was open while PromptSkjold was switched off is protected as soon as you switch it on, without reloading it.
- In the text review, clicking a finding in the list shows it in the text, which helps in a long text. The right-hand pane is called "Sådan ser den ud", and the "Markér som personoplysning" box no longer covers the review's buttons.
- "Erstat og indsæt" is switched off, with a line saying why, when nothing in the text review is set to be replaced, and Enter does not confirm either. Before, pressing it then pasted or sent the text unchanged. "Indsæt uændret" still does that, and the button comes back as soon as one finding is set to replace again.
- If a site changes and its message box is not found, pressing Enter in the field you are typing in is held and checked like a send. The status chip on the page says the box was taken on a guess.
- You are warned when a box that is not checked on send, such as the box for editing an earlier message, holds personal data.
- If the extension cannot start on a page, a chip stays on the page until you reload it.
- The status shows when the local AI check did not cover all of the text.
- The offer to restore original values after you copy is only shown when you actually copied, so a page script cannot trigger it.
- "Vis originaler" on replies is off by default. Turn on "Vis originaler i svar" in the popup or on the settings page to get it.
- Replacements made in an attached file are not revealed in replies. A reply that only quotes them gets no "Vis originaler" banner and no offer to copy the originals; a reply that also quotes replacements from pasted or typed text reveals only those.
- A new setting, "Når der findes personoplysninger", in the popup, on the settings page and in the welcome guide: "Anonymisér" (the default) or "Kun bloker". With "Kun bloker" a paste with personal data is not inserted, a typed message is not sent and a file or picture is not attached. The review shows the findings with only a close button: nothing can be replaced or sent unchanged. Without findings everything goes through as normal.
- In the text review you can drag the start or end of a highlight to make it larger or smaller. It snaps to whole words; hold Alt for single characters. With the keyboard, Shift+arrow moves the end and Ctrl+Shift+arrow the start of the focused highlight. A highlight cannot become empty or run into another one, and the replacement follows the new edges. Pictures and PDFs that are blacked out work as before.
- Fixed replaced text not being inserted, or inserted at the start of the box, when you pasted into a message box that already held text and marked something in the review (ChatGPT, Claude, Gemini). It now lands where the caret was, and the earlier text is left as it was. If the page does not take the text, a message says so.
- The "Markér som personoplysning" box no longer jumps up and down while you select text in the review. It opens once you let go of the mouse and keeps the same size whatever you select.

### Your own sites and built-in sites

- "Dine egne sider" refuses shared hosting addresses such as `github.io`, `pages.dev` and `vercel.app`. A single site under them, such as `alice.github.io`, is still accepted.
- The settings page shows "set up, but not yet tried" for a site until a check has actually run there.
- Built-in sites are recognised by their exact host name, so an address such as `https://claude.ai.evil.example` no longer counts as Claude.

### What is stored

- "Husk på tværs af samtaler" is off by default for new installs.
- Identity vault:
  - It is now called "Gemte erstatninger" (Saved replacements) in the popup and on the settings page.
  - Entries you have not pinned are removed 90 days after they were last used. Numbering is kept, so a placeholder number is never reused.
  - Editing, deleting, clearing and importing are only possible from the settings page. Imports are validated and do not overwrite conflicting entries.
- The local correction log no longer stores any text, and its records are deleted after 30 days.
- Debug logging is off by default.
- The privacy policy now says that the vault and the correction log are stored unencrypted in your browser profile.
- Original values that are revealed or copied stay inside the extension.

### Security

- A stricter content security policy for the extension's own pages, so the browser refuses any network request to an outside address.
- Office files with a document type declaration or entities are refused before they are opened. An Office file may unpack to at most 40 MB (was 120 MB), and pictures larger than 40 megapixels are refused before they are decoded.
- An unneeded permission was removed, and fewer extension files are reachable from web pages.

### Look and feel

- A new PromptSkjold interface, with new icons, bundled fonts, and the wordmark and logo on the settings page and in the welcome guide.
- The popup shows one status instead of three: "PromptSkjold er klar" with a green light when everything is ready, or the most important problem (checks off, patterns not loaded, Local AI failed, loading or off). The model and pattern status are under "Detaljer" on the Test tab.
- The popup header shows only the version; the AI model is chosen under Indstillinger. When PromptSkjold is switched off, the logo and the toolbar icon turn grey on every tab.
- The Test tab has its own category buttons, all on, so you can try what each category finds without changing your protection.
- The settings page has an "Adfærd" section with the same switches as Indstillinger in the popup, including the main switch. The debugging section is only shown in debug mode, and the system status is shown in the interface language.
- The welcome guide records when you accept the terms, and the popup reminds you until you have. Each category on its setup slide shows examples of what is replaced.
- A short intro on the Beskyttelse tab, category icons in the review, Danish and English controls, and highlighted findings on the Test tab.

### For developers

- Rebuild the WASM after pulling: the Rust crate changed (new CPR, CVR, date, IPv6, amount and password rules).
- The NER model is chosen at build time with `PROMPTSKJOLD_NER_MODEL=<key>` (default `bardsai-mini`), checked against the model registry in `src/shared/ner-models.json`. `npm run fetch:model`, packaging and the required-asset checks follow it. `docs/developer/model-assets.md` has a step-by-step guide to adding and checking a model.
- On Windows, the validation and packaging scripts run npm through Node, and there is a WSL option for Rust tests and WASM builds without MSVC. See `docs/developer/building.md`.
- `npm run check:built-package` checks the security policy in `dist/` and fails on any outside host that has not been reviewed. Release packaging refuses key and certificate files.
- Evaluation:
  - Protection metrics now require full identifier coverage, and incomplete benchmark runs are rejected.
  - There is an evaluation-only holdout set, plus generators for training data.
  - Protection figures from before this change need to be regenerated.

## [0.5.0] - Public Beta

- Privacy Guardrail now recognizes a chat by what is on the page instead of by its web address. It used to carry a list of what a conversation's address looks like on each site, and a site quietly changing that shape was enough to lose your replacements — which happened twice in two releases. A replacement is now filed under a conversation when it is actually seen in that conversation's messages, so a site renaming a chat, redesigning its pages, or serving you a different layout no longer costs you anything. This also works on chat sites the extension has no specific knowledge of.
- Placeholders that come back unchanged can now be restored even when Privacy Guardrail has no record of the conversation at all. Previously a chat it had lost track of offered nothing; the worst case is now that placeholders the AI has garbled — different capitalization, missing brackets — are not offered, while intact ones still are.
- Privacy Guardrail now reviews pastes on a chat page even when it no longer recognizes the site's message box, by using the box you actually pasted into. It used to let those pastes through unreviewed. The popup says quietly when it is working this way, so you can tell that something about the site has changed, and the stronger on-page warning is now reserved for pastes that genuinely were not reviewed.
- The reveal banner now appears on replies even when a site has changed how it marks them up, and its count grows as Privacy Guardrail recognizes more of the conversation instead of being fixed at the moment the banner appeared. Reveal never writes into the message box or any other field you can type in.
- Privacy Guardrail no longer stores your original values against a conversation. What it remembers about a conversation is now only which replacements were used in it; the original values live solely in the identity vault, where the options page lets you see and edit them. A conversation recorded against the wrong page can no longer reveal anything.
- With cross-session memory switched off, no original values are written to durable storage at all. They previously went to a store with no way to inspect them, which meant the setting relocated your data rather than stopping it being kept. Restoration still survives reloading a page and moving between conversations for as long as the browser is open, and nothing outlives the browser session.
- Conversations recorded by earlier versions keep working after the update. Nothing is migrated, rewritten or deleted, and conversations broken by the previous address matching start working again as soon as their placeholders are seen on the page.
- Fixed pastes not being reviewed on chat pages whose message box is inside an encapsulated editor, which read as no message box at all.
- Fixed reviewed text being inserted in the wrong place, or lost, when a site rebuilt its page while the review was running. It now goes back to the box the paste came from.
- Fixed replaced values being forgotten on ChatGPT, in the layout ChatGPT now also serves to signed-in users on the desktop. Version 0.4.2 fixed this for the classic layout, but the newer one gives a conversation a web address of a different shape, which the extension did not recognize as a conversation at all. Sending the first message therefore looked like a switch to a different chat: the replacements recorded while composing were discarded instead of moved across, so replies came back with placeholders that could no longer be turned back into your original values. Beyond the missing reveal, this also reset the numbering, so a later paste in the same chat could reuse a label such as the first person placeholder for a different person. Chats started before this fix still have their replacements filed under the "new chat" screen, but they are no longer lost: intact placeholders in those chats are recognized again from the identity vault.
- Fixed Local AI marking the wrong text in a paste, and missing most of a long one. Detected values were located by searching the paste for each fragment the model returned, so a fragment that occurs more than once could be marked at the wrong occurrence, and the surrounding words could be swept in with it. Positions now come from the model's own tokens. Long text was also split by character count rather than by how much the model can read at once, so roughly the last two thirds of a long paste was never scanned; it is now split by what the model actually reads, including a token-limit check on the final inputs when alignment needs a fallback.
- Hardened Local AI span recovery: identifier repairs preserve confident detections, email-domain repairs keep adjacent companies separate, and literal tokenizer control strings no longer shift highlights onto the wrong occurrence. Multiword confidence now considers each word instead of only the opening word.

## [0.4.2] - Public Beta

- Fixed replaced values being forgotten once a new chat got its own address. Starting a chat, pasting something that was replaced and sending it moves the page from the "new chat" screen to the conversation's own URL, and the replacements stayed filed under the screen you left — so after a reload the reply could no longer be turned back into your original values. They now move with the conversation, and switching between existing chats without a page reload loads the right conversation's replacements.
- Fixed the reveal banner missing replies that arrive in bursts. A reply that paused mid-stream for longer than half a second was only inspected up to that pause, and a reply that was still empty when first checked was written off for good — in both cases the replaced values that arrived afterwards were never offered for reveal.
- Fixed Privacy Guardrail not recognizing the message box on ChatGPT when signed out, so no review was offered before pasting. That ChatGPT layout renders the message box as a plain text field instead of the rich editor the extension was built against. Both layouts are now recognized, and pasting keeps the cursor where you left it in either.
- Fixed the de-anonymization banner not appearing on ChatGPT replies in that same layout.
- Fixed chat sites added by a later release staying inactive for existing installs. The list of supported sites is kept in your settings, and once it had been written it was never reconciled with the sites a newer version knows about — so on a newly supported site the toolbar icon stayed inactive and Local AI never warmed up, while pastes were still reviewed. Updating now adds the sites a release brings with it, without dropping anything already in the list.
- Privacy Guardrail now tells you when it cannot find a chat page's message box. Chat sites change their layout, and when one changes enough that the extension no longer recognizes where you type, pastes went through without review while the extension still looked healthy. Pasting into a page it cannot attach to now shows a warning on the page and a status note explaining that pastes there are not reviewed, until reloading the page restores it.
- Privacy Guardrail now tells you when it has switched itself off. If it fails to start on a page, pastes are no longer reviewed for the rest of that page's visit, and it previously gave no sign of this at all — so you could keep pasting while believing you were covered. It now shows a warning on the page and asks you to reload.
- Renamed the **Intercept clipboard** setting to **Intercept copy**. It only ever governed the offer to restore original values when you copy text out of a chat; it never affected the review of text you paste, which follows the master protection toggle. The old name suggested it covered both directions.
- The privacy policy now has a Clipboard Access section spelling out when the extension reads or writes clipboard content, that it holds no clipboard permissions, and that it runs only on the supported chat sites.

## [0.4.1] - Public Beta

- Reduced the packaged extension from about 408 MB to about 167 MB by shipping the optimized Local AI model. Version 0.4.0 added the tooling for this but still packaged the unoptimized model assets.
- The bundled tokenizer is now 5.6 MB instead of 16.8 MB, and the 4-bit model weights 167 MB instead of 433 MB, because the model vocabulary is restricted to Latin, Greek, and Cyrillic scripts and word embeddings are stored as int8.
- Local AI's vocabulary now covers Latin, Greek, and Cyrillic only. Names and addresses written in other scripts, for example Chinese, Japanese, or Arabic, are less likely to be flagged by Local AI. Pattern detection is unchanged.
- Corrected documentation that still described a selectable full-precision (fp16) model. The extension ships a single 4-bit (q4f16) build for both the WebGPU and the CPU/WASM path.

## [0.4.0] - Public Beta

- Fixed ChatGPT paste interception so the local review flow blocks the native paste before the user approves it.
- Reduced the shipped Local AI package size by deduplicating WASM assets, pruning the tokenizer vocabulary, and quantizing embedding weights to int8.
- Added reproducible tooling and documentation for preparing the optimized BardsAI model assets.

## [0.3.2] - Public Beta

- Added terms of use, release legal notices, and packaged legal documents for GitHub release artifacts
- Surfaced legal and support links in the popup and options UI

## [0.3.1] - Public Beta

- Reused the stored system compatibility check for WebGPU detection, avoiding an extra adapter probe that could fail while Local AI loads
- Improved the supported-page status chip: Local AI model load failures now show the underlying error detail, and CPU fallback is surfaced when Local AI is running without WebGPU
- Made content-script runtime messages best-effort so stale page scripts do not surface errors after the extension is reloaded
- Clarified privacy policy and Chrome Web Store listing wording

## [0.3.0] - Public Beta

Version 0.2.4 was an internal version bump that was never published; its changes are included here.

- Reduced Local AI memory use: both WebGPU model files now ship in ONNX external-data format, removing the multi-gigabyte memory spike while the model loads
- Added a GPU model precision choice to the Local AI model picker (popup and options page): a compact 4-bit (q4f16) default that keeps Local AI around 1 GB of RAM while loaded, and a full-precision (fp16) option that uses slightly more RAM and roughly twice the GPU memory
- Switching the model or precision now reloads Local AI immediately so the change takes effect right away
- Added automatic Local AI warmup while active on a supported chat page on capable systems, with options to control retention and the inactivity unload timeout
- Surfaced raw Local AI model labels in debug output
- Migrated toast notifications to the design system
- Updated privacy and legal disclosures

## [0.2.3] - Public Beta

- Added BETA badge to the popup and options page headers
- Filled in Impressum legal notice with provider, project, and DPO contacts
- Adjusted accent color
- Removed the GitHub Actions CI workflow (validation runs locally via `npm run validate:ci`)

## [0.2.2] - Public Beta

- Shortened extension description to fit the Chrome Web Store 132-character limit

## [0.2.1] - Public Beta

- Reframed extension description and popup messaging
- Added Impressum / legal notice link to README

## [0.2.0] - Public Beta

Initial public beta placeholder.

Planned release notes will cover:

- Chrome desktop beta support for ChatGPT, Claude, and Gemini.
- Local assistive PII review before paste.
- Pattern-based detection and optional packaged Local AI detection.
- Local placeholder mapping and restoration support where available.
- Public documentation for privacy, security, support, contribution, and release workflows.

This beta does not guarantee complete detection, prevention of disclosure, or regulatory compliance.
