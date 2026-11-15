# PromptSkjold technical guide

This guide explains how the PromptSkjold browser extension works, for a reader who has not seen the project before and has not built a browser extension. It covers the idea first and the code second. Every statement about behaviour comes from the source files named next to it, so you can open the file and check.

The guide describes the repository as it stood at commit `42ddde8` (version 0.5.0 in `manifest.json` and `package.json`). Work was in progress in the tree while it was written; see [Recent changes to verify](#recent-changes-to-verify) at the end.

A note on names: PromptSkjold is a fork of DFKI's "Privacy Guardrail" extension. Many identifiers still carry the old name: storage keys start with `pg_`, log lines with `[PG:...]`, file headers say "Privacy Guardrail", and the Rust crate is called `privacy-guardrail-wasm`. They all refer to this extension. `TODO.md` lists these as rebrand leftovers.

## Contents

1. [What the extension does](#1-what-the-extension-does)
2. [Browser-extension basics](#2-browser-extension-basics)
3. [Repository map](#3-repository-map)
4. [The runtime pieces in detail](#4-the-runtime-pieces-in-detail)
5. [Data and privacy model](#5-data-and-privacy-model)
6. [The model](#6-the-model)
7. [Build, test and release](#7-build-test-and-release)
8. [Where do I change X?](#8-where-do-i-change-x)
9. [Glossary](#9-glossary)
10. [Recent changes to verify](#recent-changes-to-verify)

---

## 1. What the extension does

### In plain words

PromptSkjold runs on AI chat websites (ChatGPT, Claude, Gemini, Copilot, and sites the user adds). When the user pastes text, presses send on a typed message, or attaches a file, the extension holds that action, looks for personal data in the content, and shows a review window listing what it found. The user chooses what to replace. The chosen items are swapped for stand-ins before anything reaches the chat site. A stand-in is either a **placeholder** such as `[PERSON_1]` or a **synthetic value**, which is an invented but realistic value such as `Mads Askelvig`.

When the chat site answers and the answer contains those stand-ins, the extension offers to show the original values again. This happens only in the user's browser. The chat site never receives the originals.

Finding personal data is done by two detectors that run on the user's machine:

- A **pattern layer** written in Rust and compiled to WebAssembly (WASM). It uses regular expressions, checksums and keyword context. It finds things with a fixed shape: email addresses, CPR numbers, phone numbers, card numbers, IBANs, API keys and similar.
- A small **named entity recognition (NER) model**, which is a neural network that labels words in a sentence. It finds things without a fixed shape: names, organisations, addresses, places.

Files are handled by reading their text first. Images and scanned PDF pages go through optical character recognition (OCR, reading text from pixels) with Tesseract. PDFs with a text layer are read with pdf.js. Word, Excel and PowerPoint files are unzipped with fflate and their XML is read directly.

### The four execution contexts

A Chrome extension is not one program. It is several small programs that run in different places and talk by sending messages. Section 2 explains each one. This picture shows which part of PromptSkjold runs where:

```
 Chat page tab (for example chatgpt.com)
 +----------------------------------------------------------------+
 | Page's own JavaScript ("MAIN world")                           |
 |   content/clipboard-interceptor-page.js  (reports copies)      |
 |        | window.postMessage                                    |
 |        v                                                       |
 | Content script ("isolated world")                              |
 |   content/content-script.js                                    |
 |   paste / submit / attachment interceptors, review overlay,    |
 |   reveal banner, clipboard toast, status chip                  |
 +-------------------------|--------------------------------------+
                           | chrome.runtime.sendMessage
                           v
 Service worker  background/service-worker.js
   routes messages, owns the identity vault, creates and closes
   the offscreen document, sets the toolbar icon
                           | chrome.runtime.sendMessage
                           | (OFFSCREEN_REQUEST envelope)
                           v
 Offscreen document  offscreen/offscreen.html + offscreen.js
   NER model (transformers.js + ONNX Runtime Web, WASM)
   Rust pattern layer (WASM)
   Tesseract OCR, pdf.js

 Extension pages (own tabs or the toolbar popup)
   popup/popup.html, options/options.html, onboarding/onboarding.html
```

### Walk-through 1: a paste

The user copies a paragraph and presses Ctrl+V in the ChatGPT message box.

| Step | What happens | Where |
| --- | --- | --- |
| 1 | Chrome loaded the content script when the page started loading. At module load the script built a `PasteInterceptor` and called `start()`, which registers a `paste` listener on `window` in the capture phase (the phase that runs before the page's own handlers). | `src/content/content-script.ts` (the lines after `const interceptor = new PasteInterceptor(...)`), `PasteInterceptor.start` in `src/content/paste-interceptor.ts` |
| 2 | `handlePaste` runs. It asks the site adapter for the message box, decides whether this paste is aimed at it, reads the `text/plain` clipboard data, and ignores text shorter than `MIN_PASTE_LENGTH` (10 characters, `src/shared/constants.ts`). It saves the caret position, then calls `preventDefault()` and `stopPropagation()` so the page never sees the paste. | `PasteInterceptor.handlePaste` |
| 3 | `processPaste` waits until the content script has loaded its settings (`waitForReady`), shows the scanning indicator (`onAnalyzing`), and `analyze` sends a `DETECT_PII` message with the text and a request id. | `PasteInterceptor.processPaste`, `PasteInterceptor.analyze` |
| 4 | The service worker receives `DETECT_PII`, rebuilds the detection options from its own copy of the settings, makes sure the offscreen document exists, and forwards the request inside an `OFFSCREEN_REQUEST` envelope. | `handleMessage` in `src/background/service-worker.ts`, `sendOffscreenRequest` in `src/shared/offscreen-protocol.ts` |
| 5 | The offscreen document checks that the envelope really came from the service worker, then runs `detectWithExternalNer`: the NER model reads the text, its findings and the text go into the Rust pipeline, and the merged result is cleaned by `applySpanPostFilters`. | `src/offscreen/offscreen.ts`, `src/offscreen/detection.ts`, `src/offscreen/ner-provider.ts`, `src/offscreen/wasm-bridge.ts`, `crate/src/pipeline.rs`, `src/offscreen/span-post-filter.ts` |
| 6 | The answer (`PII_RESULT` with a list of spans) travels back the same way. | `offscreen.ts`, `service-worker.ts` |
| 7 | No findings: a short "nothing found" indicator is shown and the original text is inserted. Findings: `showReviewOverlay` filters them against the user's settings and opens the review overlay. | `onNoPii` / `onPiiDetected` callbacks and `showReviewOverlay` in `content-script.ts`, `prepareReviewSpans` in `src/content/review-spans.ts` |
| 8 | The user confirms. The approved spans are replaced, either through the service worker's vault operation (when "remember across conversations" is on) or with a per-page `EntityMap`. The new text is inserted at the saved caret through the adapter. | `onConfirm` inside `showReviewOverlay`, `requestVaultOperation` in `src/shared/vault-client.ts`, `anonymize` in `src/shared/anonymizer.ts`, `PasteInterceptor.pasteAnonymized` |
| 9 | The stand-ins that were inserted are remembered for this tab and filed under the current conversation, so they can be resolved later. | `sessionPlaceholders`, `rebuildScope`, `recordEmittedTokens` in `content-script.ts` |
| 10 | When a reply contains a stand-in, a banner appears above the reply with a button that shows the originals. Copying such text raises a toast that offers to put the originals on the clipboard. | `ResponseObserver` in `src/content/response-observer.ts`, `attachDeAnonBanner` in `src/ui/banner/de-anon-banner.ts`, `ClipboardInterceptor` in `src/content/clipboard-interceptor.ts` |

The same flow as a sequence diagram:

```mermaid
sequenceDiagram
    participant U as User
    participant C as Content script
    participant S as Service worker
    participant O as Offscreen document
    U->>C: Ctrl+V (paste held)
    C->>S: DETECT_PII {text, requestId}
    S->>O: OFFSCREEN_REQUEST {DETECT_PII}
    O->>O: NER model, then Rust pipeline, then post filters
    O-->>S: PII_RESULT {spans}
    S-->>C: PII_RESULT {spans}
    C->>U: review overlay
    U->>C: confirm
    C->>S: VAULT_OPERATION anonymize (if vault is on)
    S-->>C: replaced text + vault
    C->>U: replaced text inserted in the message box
```

### Walk-through 2: a typed message being sent

The user types a message and presses Enter. Nothing was pasted, so the paste interceptor never ran.

| Step | What happens | Where |
| --- | --- | --- |
| 1 | `SubmitInterceptor.start()` registered capture-phase listeners on `window` for `keydown`, `click` and `submit`. | `src/content/submit-interceptor.ts` |
| 2 | `handleKeydown` sees Enter without Shift or Alt, not during IME composition, with the event target inside the adapter's message box. `handleClick` does the same for a click on an element matching the adapter's `sendButtonSelectors`. `handleSubmit` covers a form submit that contains the message box. | `SubmitInterceptor.handleKeydown`, `handleClick`, `handleSubmit` |
| 3 | `intercept` reads the message box with `readComposerText`. Empty text is let through. Otherwise the event is stopped with `preventDefault()` and `stopImmediatePropagation()`, and the box, its text and the page URL are remembered as a snapshot. | `SubmitInterceptor.intercept` |
| 4 | `analyze` sends `DETECT_PII`, exactly like a paste. | `SubmitInterceptor.analyze` |
| 5 | No findings: `submitOriginal` calls `triggerSend`, which clicks the site's own send button (waiting up to one second for it to become enabled) or, when no button is found, dispatches a synthetic Enter key event. The interceptor recognises its own action and lets it pass. | `SubmitInterceptor.triggerSend`, the `syntheticAction` and `syntheticKeys` fields |
| 6 | Findings: the review overlay opens with `submitSink`. "Replace" calls `submitReplaced`, which selects the whole box, inserts the replaced text through the adapter and then triggers send. "Send unchanged" calls `submitOriginal`. Closing the overlay calls `abandon` and shows "not sent". | `submitSink` in `content-script.ts`, `SubmitInterceptor.submitReplaced` |
| 7 | Before any send, `ensureSnapshot` checks that the same box still holds the same text on the same URL. If not, nothing is sent and the user is told to press send again. | `SubmitInterceptor.ensureSnapshot` |
| 8 | If the scan fails, the message is not sent ("fail closed"). Pressing send again within 15 seconds, with the same box, text and URL, sends it unscanned so the user is never stuck. | `SubmitInterceptor.failScan`, `FAILED_SCAN_RETRY_WINDOW_MS` |

Known limit, from `FORK_NOTES.md`: Enter is always treated as "send", so users who have set a site to send on Ctrl+Enter have plain Enter held.

---

## 2. Browser-extension basics

This section explains only what you need to follow the rest.

### manifest.json

Every extension has a `manifest.json` at its root. It tells the browser what the extension is and what it may do. PromptSkjold uses **Manifest V3**, the current format for Chrome and Edge. The file is `manifest.json` in the repository root and is copied unchanged into the build by webpack.

| Manifest field | Value in this repo | Meaning |
| --- | --- | --- |
| `permissions` | `storage`, `offscreen`, `scripting`, `activeTab` | Browser features the extension may use. Reasons are in `docs/release/chrome-permissions.md`. |
| `host_permissions` | six `https://` patterns for ChatGPT, Claude, Gemini, Copilot | Sites the extension may act on from installation. |
| `optional_host_permissions` | `https://*/*` | Not granted at install. The browser asks the user for one site at a time when they add a site. |
| `background.service_worker` | `background/service-worker.js` | The background program. |
| `content_scripts` | two entries, same six sites, both `run_at: document_start` | Scripts injected into matching pages. The second entry has `"world": "MAIN"`. |
| `action.default_popup` | `popup/popup.html` | The small window shown when the toolbar icon is clicked. |
| `options_page` | `options/options.html` | The settings page. |
| `content_security_policy.extension_pages` | `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'` | Extension pages may only run scripts from the package, plus WebAssembly. |
| `default_locale` | `da` | Name and description come from `_locales/da/messages.json` and `_locales/en/messages.json`. |

There is no `web_accessible_resources` entry. That means web pages cannot load any file from the extension. `scripts/build-page-assets.js` and `src/ui/shared/page-fonts.ts` explain why: exposing files would let a chat site detect that the extension is installed.

`scripts/check-extension-permissions.js` compares the manifest against fixed lists and fails the build if they differ.

### Content scripts: isolated world and MAIN world

A **content script** is JavaScript that the browser injects into a web page. It can read and change the page's DOM (the tree of elements that makes up the page). By default it runs in an **isolated world**: it shares the DOM with the page but has its own JavaScript variables, and the page's scripts cannot see or call it. It can use a limited set of `chrome.*` APIs, including `chrome.runtime.sendMessage` and `chrome.storage`.

A script can instead be injected into the **MAIN world**, which is the page's own JavaScript environment. There it can replace page functions, but it has no access to `chrome.*` APIs and the page can see everything it does.

PromptSkjold has one of each:

- `src/content/content-script.ts` (isolated world) does almost everything on the page.
- `src/content/clipboard-interceptor-page.ts` (MAIN world) does one small job: it wraps `navigator.clipboard.writeText` and `navigator.clipboard.write` so that when the page's own "Copy" button writes to the clipboard, the copied text is reported to the isolated world with `window.postMessage`. It is needed because the isolated world cannot observe the page's calls to those functions.

A comment in `content-script.ts` (`watchConversationUrl`) notes one consequence of the isolated world: patching `history.pushState` there would never see the page's own navigation calls, so the script polls the URL every 500 ms instead.

### The service worker

In Manifest V3 the background program is a **service worker**: a script with no page and no DOM, which the browser starts when an event arrives and may stop when it is idle. Variables in it can vanish between events, so anything that must last goes in storage.

`src/background/service-worker.ts` is the hub. Content scripts and extension pages send it messages; it forwards detection work to the offscreen document, is the only writer of the identity vault, and manages the toolbar icon.

### The offscreen document

A service worker cannot run long, memory-heavy work reliably, and it has no DOM or canvas. Chrome provides the **offscreen document** for this: a hidden extension page that the service worker creates with `chrome.offscreen.createDocument` and can close again. It needs the `offscreen` permission.

PromptSkjold's offscreen document is `src/offscreen/offscreen.html` with `src/offscreen/offscreen.ts`. It hosts the NER model, the Rust/WASM pattern layer, Tesseract and pdf.js. A second, much lighter offscreen page, `src/system-check/system-check-offscreen.html`, only reads the browser's reported memory and WebGPU availability.

`FORK_NOTES.md` states that Firefox is not supported because the build relies on this API.

### Extension pages

Extension pages are normal HTML pages served from the extension's own origin (`chrome-extension://<id>/...`). They have full access to the extension's `chrome.*` APIs. This repo has three, all built with Svelte 5:

| Page | Source | Opened |
| --- | --- | --- |
| Popup | `src/popup/` | by clicking the toolbar icon |
| Options | `src/options/` | from the popup or the browser's extension settings |
| Onboarding (welcome guide) | `src/onboarding/` | once, in a new tab, after a fresh install (`openOnboardingOnInstall` in `src/shared/onboarding-storage.ts`) |

### chrome.storage areas

`chrome.storage` is a key-value store that belongs to the extension. It has several areas. This repo uses two:

- `chrome.storage.local`: stays on disk in the browser profile until removed. Not synchronised to other devices.
- `chrome.storage.session`: kept in memory and cleared when the browser closes. By default content scripts cannot read it. The service worker calls `setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' })` at start-up so they can (`allowContentScriptSessionStorage` in `service-worker.ts`).

The header comment of `src/shared/identity-vault.ts` says the vault is deliberately not placed in `chrome.storage.sync`, because its contents are personal data in plain text. Section 5 lists every key.

Any context can listen for changes with `chrome.storage.onChanged`. The code uses this a lot instead of messages: the content script reloads settings and the vault when their keys change, and the service worker re-syncs user sites when that key changes.

### Message passing

The contexts cannot call each other's functions. They send JSON messages:

| Mechanism | Used for | Example in this repo |
| --- | --- | --- |
| `chrome.runtime.sendMessage(msg)` | content script or extension page to service worker; service worker to offscreen document | `DETECT_PII`, `VAULT_OPERATION`, `OFFSCREEN_REQUEST` |
| `chrome.tabs.sendMessage(tabId, msg)` | extension page to a content script | `SETTINGS_UPDATED` from the popup (`broadcastSettings` in `src/popup/popup-model.svelte.ts`), `GET_PAGE_PROTECTION_STATE` |
| `window.postMessage(msg, '*')` | MAIN-world script to isolated-world script in the same tab | `WRITE_INTERCEPTED` from `clipboard-interceptor-page.ts` |

A `chrome.runtime.sendMessage` call is delivered to every listening extension context except the sender. So both the service worker and the offscreen document see every runtime message, and each must decide which ones are for it. The service worker accepts only the types listed in `isBackgroundRequest`. The offscreen document accepts only messages wrapped in an `OFFSCREEN_REQUEST` envelope whose sender is the service worker (`isWorkerOffscreenRequest` in `src/shared/offscreen-protocol.ts`); a comment there says public runtime broadcasts must never start offscreen work directly.

A listener that will answer later must return `true` to keep the reply channel open. You will see `return true;` at the end of the listeners for that reason.

---

## 3. Repository map

### Top level

| Path | Purpose |
| --- | --- |
| `manifest.json` | The extension manifest (section 2). |
| `_locales/` | `da` and `en` `messages.json` with the extension name and description used by the manifest. |
| `src/` | All TypeScript and Svelte source of the extension (next table). |
| `crate/` | The Rust pattern layer. `crate/src/` is the source, `crate/pkg/` is the generated WASM package (git-ignored), `crate/target/` is Cargo's build directory (git-ignored). |
| `scripts/` | Node scripts for building, checking, packaging and model preparation. |
| `tests/` | Jest unit tests, grouped like `src/` (`background`, `content`, `files`, `ocr`, `offscreen`, `shared`, `ui`, ...), plus `fixtures/`, `mocks/`, `redteam/`, `release/` and `scripts/`. |
| `e2e/live/` | Playwright tests that load the built extension in Chromium. Its `README.md` is in German and still uses the upstream name. |
| `vendor-data/` | Small third-party data files that are committed: the model's tokenizer and config (`vendor-data/model/bardsai-mini-da-en/`) and the Tesseract language data (`vendor-data/ocr/dan.traineddata`, `eng.traineddata`). |
| `generated/` | Git-ignored. `npm run fetch:model` puts the prepared model here (`generated/models/ner/bardsai-mini-da-en/`). |
| `dist/` | Git-ignored build output. This is the folder you load into the browser. |
| `release/` | Git-ignored zip and checksum written by `npm run package:release`. |
| `docs/` | `adr/` (architecture decision records), `developer/`, `user/`, `release/`, `security/`, `design/`, `legal/`. |
| `design/` | Logo source images. |
| `tools/` | Python scripts used when the model was made smaller (`prune_vocab.py`, `quantize_embeddings_int8.py`, `validate_pruned_model.py`). Not part of the extension build. |
| `webpack.config.js`, `tsconfig*.json`, `svelte.config.js`, `jest*.config.js` | Build and test configuration. |
| `README.md`, `FORK_NOTES.md`, `TODO.md`, `CHANGELOG.md`, `PRIVACY.md`, `TERMS.md`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, `LICENSE`, `NOTICE`, ... | Project documents. `FORK_NOTES.md` lists what this fork changed; `TODO.md` lists open work. |

### Under src/

| Folder | Runs in | Purpose |
| --- | --- | --- |
| `src/background/` | service worker | Message routing, offscreen document lifecycle, vault operations, user-added sites. |
| `src/content/` | content script (plus one MAIN-world file) | Interceptors, response observation, conversation bookkeeping, site adapters. |
| `src/offscreen/` | offscreen document | Detection: NER provider, WASM bridge, post filters, OCR and PDF handling. |
| `src/shared/` | every context | Types, storage helpers, the vault, anonymising and restoring, defaults, translations, design tokens. |
| `src/files/` | content script (and partly offscreen) | Recognising file types, reading and rewriting Word, Excel, PowerPoint and text files. |
| `src/ocr/` | offscreen document | OCR engine interface, Tesseract engine, image preparation, locating words, PDF text extraction, a minimal PDF writer. |
| `src/ui/` | content script | In-page UI: review overlay, banner, toast, status chip, scanning indicator, dialogs. |
| `src/popup/`, `src/options/`, `src/onboarding/` | extension pages | The three Svelte pages. |
| `src/system-check/` | second offscreen document | Reads `navigator.deviceMemory` and WebGPU availability. |
| `src/benchmark/` | Node | A detection benchmark harness used by `npm run benchmark:openpii` (not read in detail for this guide). |
| `src/assets/` | static | Icons, fonts, logo. |

The webpack entry points (`webpack.config.js`, `entry`) show which files are the roots of each bundle: `background/service-worker`, `content/content-script`, `content/clipboard-interceptor-page`, `offscreen/offscreen`, `system-check/system-check-offscreen`, `popup/popup`, `options/options`, `onboarding/onboarding`. `splitChunks` is off because each entry must be self-contained.

---

## 4. The runtime pieces in detail

### 4.1 src/content/: what runs on the chat page

#### content-script.ts, the orchestrator

`content-script.ts` wires everything together. It does not contain detection logic. Read it in this order:

1. **Adapter selection.** `selectAdapter()` picks a site adapter from `window.location.hostname`.
2. **State.** Module-level variables hold the settings, the in-memory `EntityMap`, the current conversation URL, the tab ledger (`sessionPlaceholders`), the current conversation record, the tokens observed on the page, the current scope, and the list of attached banners.
3. **Interceptors are created and started at module load**, before `init()` has finished. A comment explains why: the script runs at `document_start`, and registering the capture-phase listeners synchronously means page scripts cannot win the race while local state is still loading. The interceptors wait on the `pasteInterceptorReady` promise before they scan.
4. **`init()`** loads settings and the UI language, enables or disables the interceptors, waits for `document.body`, shows the low-memory modal if needed, creates the status chip, computes adaptive thresholds, loads the vault and the conversation record, releases the ready promise, subscribes to `chrome.storage.onChanged`, and starts the URL watcher, the transcript watcher, the response observer and the clipboard interceptor.
5. **If `init()` throws**, the catch block disables both interceptors, releases any held paste, logs an error unconditionally and shows an indicator that review is off for this page.

The central function is `showReviewOverlay(originalText, rawSpans, timings, sink, options)`. A **sink** (`ReviewSink`) says where the outcome goes. There is one for pastes (`pasteSink`), one for submits (`submitSink`), and ad hoc sinks for files. The function:

- filters the spans with `prepareReviewSpans`;
- if nothing is left, inserts the original (or shows a notes dialog for a file);
- otherwise opens `ReviewOverlay` and, on confirm, replaces the approved spans, hands the text to the sink, adds the emitted stand-ins to the tab ledger, rebuilds the scope and records the tokens.

Before any callback acts, `reviewStillCurrent()` checks that the URL has not changed and that no newer paste or submit has superseded this review. A stale review shows a "changed" indicator and does nothing.

`content-script.ts` also contains the file-specific glue: `scanLocalFile` (Office and text files are read in the content script, then sent as text to `DETECT_PII`), `redactImage` (paints black boxes on a canvas copy of an image), `blackOutPdf`, `anonymizeForTextCopy`, `reviewImageFile`, and the `AttachmentInterceptor` dependency object.

Two message types are answered here: `GET_PAGE_PROTECTION_STATE` (the popup asks how the message box was last found) and `SETTINGS_UPDATED`.

#### paste-interceptor.ts

`PasteInterceptor` holds a paste, runs detection and inserts the result. Points worth knowing:

- **Finding the target.** `handlePaste` uses `event.composedPath()[0]` (function `composedTarget`) so a message box inside a shadow root is found. If the adapter's message box owns the target, that is used. If not, but the target is a `<textarea>` or `contenteditable` element (`isPlausibleComposerTarget`), it is used anyway and reported as `'generic'`. A paste into a single-line `<input>` or outside any field is ignored.
- **`ComposerMatch`** has three values: `'adapter'`, `'generic'`, `'none'`. `'none'` means reviewed text had nowhere to be inserted; `reportComposerLookup` in `content-script.ts` then logs a warning unconditionally and the status chip shows `composer-not-found`.
- **Versions.** Each paste increments `version`. Every asynchronous step checks `isCurrentReview(version)` so a late result from an older paste cannot touch a newer one. A new paste cancels the previous request with `CANCEL_DETECTION`.
- **Insertion** (`insertIntoComposer`) targets the element saved at paste time, not a fresh adapter lookup, so the text lands where it was taken from.
- **Partial model coverage with no findings** is treated as an error and the paste is held (the `throw` inside `analyze`).
- **Explicit cancel.** `cancelActiveDetection` asks the callback what to do with the text. The setting `cancelDetectionBehavior` (`ask`, `paste-original`, `drop`) and `CancelDecisionDialog` handle this in `chooseAfterExplicitScanCancel` (`content-script.ts`).

#### submit-interceptor.ts

Covered in walk-through 2. Extra details:

- `readComposerText` joins the block children of a rich editor with single newlines, so that the span offsets returned by detection refer to exactly the string that is later replaced.
- A click on a send control when no message box can be read is held and reported through `onComposerMissing`.
- The `busy` flag means only one review runs at a time; further submit events during a review are swallowed.

#### attachment-interceptor.ts

`AttachmentInterceptor` holds files that are chosen through a file input, dropped, or pasted. It listens in the capture phase for `input`, `change`, `drop` and `paste`.

- Only real user events are handled: `isUserEvent` returns `event.isTrusted`. The threat model (`docs/security/threat-model.md`) explains that a page script therefore cannot make the extension read a file.
- For a file input, the handler stops the event, clears `input.value` so the page cannot read the originals, and runs `filter(files)`. Allowed files are handed back with `setInputFiles`, which sets `input.files` and dispatches `input` and `change` events while the `redelivering` flag makes the interceptor ignore its own events.
- For a drop, the page is sent a synthetic `dragleave` so its drop-zone overlay closes (`endPageDrag`). Allowed files go into the page's own file input if one is found (`findImageInput`), otherwise a synthetic `drop` is dispatched.
- For a paste with files, allowed files go the same way, and any text that came with them is re-dispatched as a synthetic `paste` event.
- `filter` first settles what each file is (`resolveFileKinds` in `src/files/sniff.ts`), then scans files one after another in a queue and reviews them in order.
- `checkOne` decides per file: not a readable kind, pass through; too large, ask; scan failed, ask; nothing found and nothing unread, pass through; otherwise call `reviewText` (PDF, Office, text) or `reviewImage`.
- Excel and PowerPoint files pass through unchecked unless `officeCheckEnabled` is on (`canHandle`); `noticeForSkippedFiles` then shows a notice with a button to turn the check on.

Size limits used here: 15 MB for images (`MAX_SCAN_BYTES`), 25 MB for PDFs (`MAX_PDF_SCAN_BYTES`), 15 MB for Office files (`MAX_OFFICE_BYTES` in `src/files/ooxml-text.ts`), 5 MB for text files (`MAX_TEXT_FILE_BYTES` in `src/files/text-file.ts`).

#### clipboard-interceptor.ts and clipboard-interceptor-page.ts

These two files offer "replace with originals" when the user copies text that contains stand-ins.

- `clipboard-interceptor-page.ts` (MAIN world) calls the original clipboard function first, then posts `{ source: 'pg-clipboard-intercept', kind: 'WRITE_INTERCEPTED', text, requestId }`. It only reports text inward. Its header comment calls it a one-way bridge.
- `ClipboardInterceptor` (isolated world) has two triggers: that message, and `copy` DOM events on `document` in both capture and bubble phase (for Ctrl+C and for pages that use `clipboardData.setData`). Duplicate triggers within 250 ms are dropped.
- Because the message source string is public, any page script could send the message. `onWindowMessage` therefore acts only while `navigator.userActivation.isActive` is true.
- The copied text is resolved against the current scope. If something resolves, `ClipboardToast` is shown. On "Replace", the isolated world writes the restored text with `navigator.clipboard.writeText`. Originals are never sent through a page-visible message.

#### response-observer.ts

`ResponseObserver` asks the adapter to watch for reply elements (`adapter.observeResponses`), then attaches its own `MutationObserver` to each reply. Replies stream in over time, so checks are debounced by `RESPONSE_DEBOUNCE_MS` (500 ms). When the text contains something shaped like a placeholder (`hasPotentialPlaceholderShape`) or a known synthetic value, it calls `onResponseWithPlaceholders`, and `content-script.ts` tries to attach a banner. `collectResponseText` also reads the `.value` of `<input>` and `<textarea>` elements inside the reply.

#### transcript-scan.ts

This file reads the page without any site knowledge. Its header explains why: adapter selectors can stop matching when a site changes, and restoration must not depend on them.

- `readTranscriptText(root, composer)` walks all text nodes under `document.body`, skipping `<script>`, `<style>`, `<noscript>`, `<template>` and every editable region. Shadow roots are not entered, which also keeps the extension's own UI out.
- `observedTokens(text)` returns every strictly formed token `[TYPE_n]` whose type is one of `ENTITY_TYPES`.
- `visibleTokens(tokens, text)` returns which of the given tokens appear, by exact match.

`scanPage()` in `content-script.ts` uses all three. It runs on debounced page mutations, on URL change and after a paste.

#### conversation-filing.ts

Chat sites create the conversation on the first send and then change the URL. Tokens recorded while composing were filed under the old URL. `ConversationFiler` moves them: when a token from this tab's ledger is seen rendered on the page and is filed under a different URL, it calls `moveConversationTokens(from, to, tokens)` (`src/shared/storage.ts`). It makes no decision about what a URL change meant. `docs/adr/0001-conversation-scope-from-evidence.md` records why the earlier approach of matching each site's URL pattern was dropped.

#### banner-anchor.ts

If the adapter's reply selectors match nothing on the page, `attachLooseBanners` (`content-script.ts`) uses `findLooseTokenAnchors` to find a block element around each resolvable token. It skips editable regions, the user's own messages, and navigation, sidebars, headers and footers, and it refuses any ancestor that holds 80 % or more of the page's text. Adapters with `canTellReplies === false` (the generic adapter) never get loose banners.

#### Site adapters

A **site adapter** hides the differences between chat sites. The interface is `SiteAdapter` in `src/content/site-adapters/adapter-interface.ts`:

| Member | Purpose |
| --- | --- |
| `name` | For log lines. |
| `sendButtonSelectors` | CSS selectors for the send control (optional). |
| `getInputElement()` | The message box. |
| `getResponseElements()` | The reply elements currently on the page. |
| `getUserMessageElements()` | The user's own messages (optional). |
| `canTellReplies` | `false` when the adapter cannot tell replies from user messages. |
| `insertText(element, text)` | Insert text so the site's framework notices. |
| `observeResponses(callback)` | Watch for new replies. |

`insertTextCompat` in the same file is the shared insertion helper. It tries `document.execCommand('insertText')` first because that keeps the site's editor state in sync, and falls back to setting the value through the native setter (for `<textarea>`) or the Range API (for `contenteditable`), followed by an `input` event.

How one is chosen: `selectAdapter()` in `content-script.ts` compares the hostname.

| Hostname | Adapter | File |
| --- | --- | --- |
| contains `chatgpt.com` or `chat.openai.com` | `ChatGptAdapter` | `chatgpt-adapter.ts` |
| contains `claude.ai` | `ClaudeAdapter` | `claude-adapter.ts` |
| contains `gemini.google.com` | `GeminiAdapter` | `gemini-adapter.ts` |
| `copilot.microsoft.com`, `copilot.com` or a subdomain of it | `CopilotAdapter` | `copilot-adapter.ts` |
| anything else | `GenericAdapter` | `generic-adapter.ts` |

`ChatGptAdapter` has a long header comment describing two different ChatGPT page builds and matches both. `GenericAdapter` is used on sites the user added. It looks for `[contenteditable="true"][role="textbox"]`, then any `[contenteditable="true"]`, then a `<textarea>`; its send selector is `form button[type="submit"]`; it returns no reply elements and sets `canTellReplies = false`, so no reveal banner is shown on those sites. Paste, submit and attachment interception and the clipboard toast still apply.

The ADR states the design rule: adapters are hints, not gates. A selector that stops matching should cost precision, not protection. The `'generic'` paste fallback and the loose banner fallback are the code for that rule.

### 4.2 src/background/: the service worker

#### service-worker.ts

**Message routing.** The `chrome.runtime.onMessage` listener first offers the message to `handleVaultMessage`. Otherwise, if `isBackgroundRequest(message)` is true, it calls `handleMessage`, a `switch` on `message.type`:

| Message | What the worker does |
| --- | --- |
| `DETECT_PII` | Rebuild config from settings, forward to offscreen, validate the reply with `requirePiiResult`, return it. A failure becomes `DETECTION_FAILED`, never an empty success. |
| `OCR_IMAGE` | If `imageCheckEnabled` is off, answer `status: 'not-installed'`. Otherwise set an "OCR" badge on the tab's toolbar icon and forward. |
| `REDACT_PDF` | Same pattern with a "PDF" badge. |
| `CANCEL_DETECTION` | Remember the id, answer at once, then ask the offscreen document to cancel. If it does not answer within 500 ms, close the offscreen document (`cancelOffscreenBestEffort`). |
| `GET_NER_STATUS`, `WARM_UP_LOCAL_AI` | Ask the offscreen document for model status, or load the model. |
| `SUPPORTED_PAGE_ACTIVITY` | Record that the user is active on a supported tab (see warm-up). |
| `GET_SYSTEM_COMPATIBILITY_STATUS`, `RE_RUN_SYSTEM_CHECK`, `APPLY_CRITICAL_RECOMMENDATION`, `DISMISS_CRITICAL_LOCAL_AI_MODAL`, `SET_LOCAL_AI_DETECTION` | The memory and WebGPU check and the Local AI on/off state. |
| `LOG_FEEDBACK` | Append to the feedback log. |
| `OPEN_OPTIONS_PAGE` | Open a tab with the given URL. |

**Offscreen document lifecycle.**

- `ensureOffscreen()` creates the document if `chrome.offscreen.hasDocument()` is false, then `waitForOffscreenReady()` pings it (`OFFSCREEN_PING` / `OFFSCREEN_PONG`) until its listener is attached. Concurrent callers share one creation promise and one handshake promise.
- `withOffscreenOperation(fn)` wraps every use: it counts busy operations, and when the count returns to zero it calls `scheduleOffscreenIdleUnload()`.
- `scheduleOffscreenIdleUnload()` closes the document after `settings.localAiUnloadTimeoutMs` without activity (default 600,000 ms; `null` means never). If `keepLocalAiLoadedWhileActive` is on and the user was active on a supported foreground tab within `LOCAL_AI_ACTIVITY_WINDOW_MS` (30 s), that activity also counts.
- The `chrome.storage.onChanged` listener closes the document when Local AI is switched off, when the extension is switched off, or when the model artifact setting changes.

**Warm-up.** Loading the model takes time, so the worker can load it before the first paste.

- The content script sends `SUPPORTED_PAGE_ACTIVITY` on pointer, key, scroll and focus events, at most once per `LOCAL_AI_ACTIVITY_HEARTBEAT_MS` (15 s) (`startSupportedPageActivityHeartbeat` in `content-script.ts`).
- `recordSupportedPageActivity` checks that the sender is the active tab on a supported URL, then calls `warmUpLocalAiFromActivity`.
- That function proceeds only if `autoWarmLocalAiOnActiveSupportedPage` is on and `shouldAutoWarmLocalAi` (`src/shared/local-ai-warmup-gate.ts`) agrees. As written, the gate requires Local AI state `enabled`, memory tier `ok`, and WebGPU not reported `unavailable`.
- `warmUpOnce` runs a detection on a fixed sample sentence and reads the status. `warmUpWithRetry` retries a transient failure twice (after 2 s and 10 s) on a fresh offscreen document. `persistWarmupOutcome` records the result; a failed load sets `nerProvider` to `off` and records the failure.

**System check.** `collectPassiveSignals` closes the detection document, opens `system-check/system-check-offscreen.html`, asks it for `navigator.deviceMemory` and WebGPU availability (`src/system-check/passive-signals.ts`), and closes it. `src/shared/system-compatibility-policy.ts` turns the memory figure into a tier: 2 GB or less is `critical`, up to 4 GB is `warning`, more is `ok`. On `critical`, `applyCriticalLocalAiRecommendation` switches Local AI off, and the content script shows `CriticalLocalAiModal` once.

**Icon.** `updateIcon(tab)` sets the active icon set when the extension is enabled and the tab's URL is a built-in site (`isCuratedUrl`) or a user-added site (`findUserSiteHost`), and the inactive set otherwise. It runs on tab activation, tab update, and settings or site-list changes.

**Install and start-up.** `chrome.runtime.onInstalled` writes normalised settings, runs the system check, removes OCR data left by older versions, syncs user sites, purges expired feedback, opens the welcome guide on a fresh install, and updates the icon. `chrome.runtime.onStartup` purges feedback and syncs user sites.

#### vault-operations.ts

The service worker is the only writer of the identity vault. `requestVaultOperation` (`src/shared/vault-client.ts`) sends `{ type: 'VAULT_OPERATION', payload }`; `handleVaultMessage` runs it.

- `createVaultOperationExecutor` keeps a promise queue, so operations run one at a time. Two tabs that anonymise at the same moment cannot allocate the same placeholder number.
- Each operation loads the vault, runs `reconcile` (repairs counters, duplicate ids, duplicate placeholders and colliding synthetic values), performs the operation, and saves.
- Operation kinds (`VaultOperation` in `vault-client.ts`): `anonymize`, `update`, `delete`, `clear-unpinned`, `import`.
- `anonymize` validates the spans with `assertSpans` (offsets must be on character boundaries, must not overlap, and the text at the offsets must equal `span.text`), calls `anonymizeWithVault`, and returns the new text, the replacements, and `[replacement, original]` pairs.
- `handleVaultMessage` answers `VAULT_ERROR` when `sender.id` is set and differs from the extension's own id.

#### user-sites.ts (background) and src/shared/user-sites.ts

Adding a site works like this:

1. The popup or options page calls `addUserSite(host)` (`src/shared/user-sites.ts`). It must run inside a click handler, because `chrome.permissions.request` needs a user gesture. It stores the host under `pg_user_sites` and a `pending` status under `pg_user_site_status`.
2. `parseSiteInput` validates what the user typed. It accepts only `https`, rejects ports, IP addresses, built-in hosts, duplicates, `co.uk`-style suffixes and shared-hosting suffixes such as `github.io`.
3. The service worker reacts to the storage change and to `chrome.permissions.onAdded` by calling `syncUserSites()` (`src/background/user-sites.ts`). For each site with a granted permission it registers two content scripts with `chrome.scripting.registerContentScripts` (the isolated script and the MAIN-world script, `persistAcrossSessions: true`), confirms they are registered, injects them into tabs already open on that host, and stores status `active`.
4. Removing a site unregisters the scripts and calls `chrome.permissions.remove`.

Status values are `pending`, `active` and `error` (reasons `permission-denied` and `register-failed`). A site still pending after `PENDING_GRACE_MS` (5 minutes) is shown as refused (`effectiveStatus`).

### 4.3 src/offscreen/: detection

#### offscreen.ts

The entry point. Its listener handles `OFFSCREEN_PING`, `CANCEL_DETECTION`, `GET_NER_STATUS`, `OCR_IMAGE`, `REDACT_PDF` and `DETECT_PII`. Each running job has an `AbortController` in the `activeDetections` map, keyed by request id, so `CANCEL_DETECTION` can abort it. A cancel that arrives before its request is remembered for five minutes in `canceledDetections`.

#### detection.ts

`detectWithExternalNer(text, config, signal)` is the detection entry point:

```
text
 |
 +--> externalNerSpansFor()      NER model -> spans (may be empty)
 |
 +--> detectPii(text, config, nerSpans)     Rust pipeline via WASM
 |
 +--> reattachNerRawLabels()     debug aid
 |
 +--> applySpanPostFilters()     TypeScript clean-up
 |
 v
{ spans, nerMs, nerCoverage }
```

"External" means the model runs outside the Rust code. The Rust crate has a stub for running a model itself (`crate/src/ner.rs` returns nothing and `is_model_loaded()` returns `false`), so all model findings come from TypeScript.

`externalNerSpansFor` also maintains the model status (`idle`, `loading`, `ready`, `unavailable`, `failed`) and broadcasts `NER_STATUS_CHANGED` when it changes, so the popup and options page can update. If the model cannot be used, it returns no spans and a coverage object with `mode: 'partial'` and `reason: 'model-unavailable'`. The pattern layer still runs. The callers treat "partial coverage and no findings" as a failure rather than as a clean result (see `PasteInterceptor.analyze` and `SubmitInterceptor.analyze`).

#### ner-provider.ts

This is the largest file. It turns text into model findings.

**Loading** (`ensurePipeline` inside `createTransformersNerProvider`):

1. Choose the device. The model definition for the shipped model sets `preferredDevice: 'wasm'` (`NER_MODELS` in `src/shared/constants.ts`), so WebGPU is not used for it.
2. Check that every required file exists in the package with `fetch(url, { method: 'HEAD' })` on `chrome-extension://` URLs (`assertRequiredAssetsAvailable`). A missing file raises `NerProviderUnavailableError` with the message "Missing transformer NER assets: ...".
3. Import `@huggingface/transformers` and configure it in `configureTransformersEnvironment`: `allowRemoteModels = false`, `allowLocalModels = true`, `localModelPath` set to the packaged `models/` folder, browser, file-system and WASM caches off, ONNX Runtime WASM files taken from `vendor/onnxruntime-web/`, one thread, no proxy worker.
4. Build a `token-classification` pipeline with `local_files_only: true`.

Providers are cached per model key in `cachedTransformersProviders`, so the model loads once per offscreen document.

**Chunking.** The model can read a limited number of tokens at once (a token is a word piece). `planChunks` splits the text:

- Preferred: `chunkTextByTokens`, windows of at most 480 tokens (`DEFAULT_NER_MAX_TOKENS_PER_CHUNK`) with 64 tokens of overlap (`DEFAULT_NER_CHUNK_OVERLAP_TOKENS`), cut on token boundaries.
- Fallback when token alignment is not good enough: `chunkTextForNer`, windows of at most 800 characters (`FALLBACK_MAX_CHUNK_CHARS`) with 256 characters of overlap.
- `fitChunkToTokenBudget` re-tokenises each chunk and halves any that still exceeds the limit.

**Offsets.** transformers.js does not report where each prediction sits in the text. `src/offscreen/token-offsets.ts` recovers this: `alignTokensToText` walks the tokenizer's pieces and the source text together and returns a character range per token; `alignmentCoverage` reports the share of tokens placed. If coverage is at least 0.8 (`MIN_ALIGNMENT_COVERAGE`), the pipeline is run with `aggregation_strategy: 'none'` and `alignedTokensToSpans` builds spans from per-token predictions. Otherwise the older `transformerOutputToSpans` searches for each predicted word in the text and logs a warning that positions are approximate.

`alignedTokensToSpans` groups adjacent tokens of the same type, completes partial words, and then applies three repairs: `closeIntraRunGaps` (rejoin an identifier split by a mislabelled middle piece), `joinNameParticles` (join "Peter" and "Berg" around "van der"), and `stitchEmailDomains`.

**Coverage and long texts.** For texts of 20,000 characters or more (`DEFAULT_LONG_TEXT_CHARS`), `detectChunked` sorts chunks by density of capitalised words and stops once 20 seconds have passed (`DEFAULT_LONG_TEXT_BUDGET_MS`). It reports an `NerCoverage` object: `mode` is `'partial'` if not every chunk was read. The pattern layer always reads the whole text. The content script shows the share that was read (`reportPartialCoverage`).

**After inference**, `detect` applies, in order: `mergeOverlappingNerSpans` (chunks overlap, so the same entity can be found twice), `applyNerThresholdPolicy` (per-type score thresholds, section 6), `trimTrailingPunctuation`, and `dropNerNoise`.

#### ner-noise-filter.ts

`isNerNoise` drops model findings whose whole text is a word that is never personal data (log levels, HTTP verbs, `null`, `user`, `kunde`, form labels such as `fornavn`), and `LOCATION` findings that are a bare country, continent, sea, island or region name. The lists are in the file.

#### wasm-bridge.ts

Loads the wasm-bindgen wrapper from `crate/pkg/privacy_guardrail_wasm.js` (bundled) and the binary from `wasm/privacy_guardrail_wasm_bg.wasm` (a packaged file). `detectPii(text, config, externalNerSpans)` serialises the config and spans to JSON, calls `detect_pii_with_external_spans` (or `detect_pii` when there are no model spans), and parses the JSON result.

#### span-post-filter.ts

`applySpanPostFilters(text, spans)` runs four steps on the merged result:

1. `dropPlaceholdersAndBadAccounts`: drops findings inside the extension's own `[TYPE_n]` labels, `example.com`-style email addresses, obvious test phone numbers such as `12345678`, the generic account numbers the extension itself writes, and model-guessed bank accounts that do not look like one. `TODO.md` notes these filters are deliberate, so test data must look real.
2. `mergeSplitSpans`: joins pieces that belong together, such as street plus postcode and town, or first name plus last name.
3. `anchorAttributes`: keeps `ORGANIZATION`, `LOCATION`, `JOB_TITLE`, `BIRTH_DATE` and `FINANCIAL_INFO` findings only when a direct identifier (a name, an email, a number, ...) is detected within `ATTRIBUTE_ANCHOR_CHARS` (1000). The reasoning in the header: a job title or a town matters only when it belongs to an identifiable person.
4. `propagateNames`: once a person is detected, later bare occurrences of their first name or surname (4 letters or more, capitalised, not in a stop list) are flagged too, with score 0.6.

#### ocr-handler.ts

`runOcr(requestId, dataUrl, config, signal)` handles `OCR_IMAGE`. Runtime messages cannot carry binary data, so the file arrives as a base64 `data:` URL.

- If the bytes are a PDF, `runPdf` takes over (below).
- Otherwise `decodeImage` reads the declared pixel size from the header first (`imageDimensions` in `src/files/image-size.ts`) and refuses anything above 40 megapixels (`MAX_IMAGE_PIXELS`) before decoding.
- The image is converted to grey, scaled by `prepareForOcr` (`src/ocr/preprocess.ts`), and read by the Tesseract engine.
- The recognised text goes through `detectWithExternalNer`, the same detection as pasted text.
- `locateItems` (`src/ocr/locate.ts`) finds the pixel boxes of each finding so they can be blacked out; boxes are scaled back to the original image.

The Tesseract engine is created on first use and disposed 60 seconds after the last file (`ENGINE_IDLE_MS`).

`runPdf` opens the PDF with `openPdf` (`src/offscreen/pdf-loader.ts`, pdf.js with `isEvalSupported: false`) and calls `extractPdfText` (`src/ocr/pdf.ts`):

- At most 500 pages are read (`MAX_PDF_PAGES`).
- A page with at least 20 characters of text layer (`MIN_TEXT_LAYER_CHARS`) is read as text. Form field values and comment text are added (`annotationsToText`).
- A page with less is treated as a scan, drawn at 200 DPI and sent to OCR, for at most 20 pages per PDF (`MAX_OCR_PAGES`).
- The result records per page how it was read, how many scans were left unread, and whether the document was truncated.

#### pdf-redact.ts

`redactPdf(bytes, itemTexts, readWords, signal)` makes the blacked-out copy, for PDFs of at most 20 pages (`MAX_BLACKOUT_PAGES`). Each page is drawn to a canvas at 150 DPI, the words on it are located (from the text layer via `textLayerWords` in `pdf-text-boxes.ts`, or by OCR for scans), every occurrence of the items is painted black (`locateEverywhere`), and the page is kept as a JPEG. `buildPdfFromJpegs` (`src/ocr/pdf-writer.ts`) writes a new PDF that contains only those pictures, so the text underneath is gone. Items that were not found on any page are returned in `missed`; `blackOutPdf` in `content-script.ts` then asks the user and can offer an anonymised text copy instead.

### 4.4 crate/: the Rust pattern layer

The crate compiles to WebAssembly. `Cargo.toml` shows its dependencies: `wasm-bindgen`, `serde`, `serde_json`, `regex`, `js-sys`.

| File | Contents |
| --- | --- |
| `lib.rs` | The functions exported to JavaScript: `init`, `detect_pii`, `detect_pii_with_external_spans`, `is_ner_ready`, `default_config`. Input and output are JSON strings. |
| `types.rs` | `EntityType` (21 variants, serialised as `PERSON`, `CREDIT_CARD`, ...), `DetectionSource` (`regex`, `ner`, `manual`), `PiiSpan`, `PipelineConfig` (defaults: `min_confidence` 0.5, `context_boost` 0.15, `context_window` 5). |
| `regex_recognizers.rs` | All patterns and their base scores; `detect_regex(text)`. |
| `checksum.rs` | Validators: Luhn for cards, mod 97 for IBAN, a calendar-date check for CPR, and plausibility checks for secrets, usernames, document numbers and amounts. |
| `context.rs` | Keyword lists per entity type and `apply_context_boost`. |
| `merger.rs` | `union_cross_source_overlaps` and `merge_spans`. |
| `pipeline.rs` | `detect_with_external_spans`, which runs the stages in order, and the per-type model thresholds. |
| `ner.rs`, `tokenizer.rs` | Stubs. No model runs in Rust. |

**What the pattern layer detects** (from the recognizer tables in `regex_recognizers.rs`):

| Group | Recognizers |
| --- | --- |
| Plain patterns (`RECOGNIZERS`) | Email, phone (international and Danish, including a bare 8-digit form with a low base score of 0.36), US SSN, CPR (with separator, and a bare form with a low base score), Danish bank account, credit card, IPv4, IBAN, date. |
| Secrets (`SECRET_RECOGNIZERS`, reported as `PASSWORD`) | Provider tokens (AWS, GitHub, OpenAI/Anthropic-style, Stripe, Slack, Google, JWT), private key blocks, `user:password@` in URLs, and values after password keywords in English and Danish. |
| Keyword-anchored (`CONTEXTUAL_RECOGNIZERS`) | Bank account written with `reg`/`konto` labels, usernames (assignments, worded, home-folder paths, `@handles`), passport and licence numbers (`ID_DOCUMENT`), birth dates, birthplace (as `LOCATION`), job titles, workplaces (as `ORGANIZATION`), salary and debt (`FINANCIAL_INFO`). Only the value after the keyword is reported. |

The file also contains guards against false phone numbers (amounts grouped in threes, date fragments, rows of years, numbers after id words such as `Sagsnr.`); see `phone_match_is_noise`.

**Pipeline stages** (`detect_with_external_spans` in `pipeline.rs`):

1. Run the regex recognizers.
2. Take the external model spans and validate them (`valid_external_ner_spans`): source must be `ner`, offsets must be inside the text and on character boundaries, the score must be between 0 and 1. The span text is re-read from the offsets.
3. Model findings of type card, IBAN, CPR and SSN must pass the same checksum as pattern findings. Model "phone" findings must pass the same noise test.
4. Pattern findings that fail their checksum are dropped. A phone-shaped fragment inside a validated card, IBAN or CPR is dropped.
5. Context boost: if a keyword for the span's type appears within `context_window` tokens, add `context_boost` to the score (capped at 1.0). For phones the keyword must be on the same line.
6. Merge (next paragraph).
7. Drop spans below their threshold: `min_confidence` for pattern and manual spans; for model spans the higher of `min_confidence` and `ner_min_confidence(type)`.

**How rule spans and model spans are merged** (`merger.rs`):

- First, `union_cross_source_overlaps`. For types whose extent is a judgement call (`PERSON`, `ADDRESS`, `LOCATION`, `ORGANIZATION`, `JOB_TITLE`), when a pattern span and a model span of the same type overlap, both are widened to cover their union. Structured types keep their exact extent.
- Then `merge_spans` sorts by start and keeps one span per overlapping group. `should_replace` compares precedence first, then score:

| Precedence | Spans |
| --- | --- |
| 3 | `manual` source |
| 2 | Pattern spans of "authoritative structured" types: card, IBAN, SSN, CPR, password, email, phone, IP address, date, ID document, birth date, job title, financial info |
| 1 | All other pattern spans and all model spans |

So a pattern-detected card number beats an overlapping model guess even if the model's score is higher (there is a test for exactly this in `merger.rs`).

**Offsets are UTF-8 byte offsets.** This is the detail most likely to cause a bug in new code. Rust strings are UTF-8, so `PiiSpan.start` and `PiiSpan.end` count bytes. JavaScript strings are UTF-16, so `text.slice(start, end)` with those numbers is wrong as soon as the text contains a non-ASCII character such as `æ`, `ø`, `å` or an emoji. Always convert with `src/shared/text-offsets.ts`:

```ts
import { byteOffsetToStringIndex, stringIndexToByteOffset, sliceTextByByteOffsets } from '../shared/text-offsets';

const spanText = sliceTextByByteOffsets(text, span.start, span.end);
```

The model side converts its character ranges to bytes before handing spans to Rust (`stringIndexToByteOffset` in `alignedTokensToSpans`). The anonymizer converts back: the `Replacement` objects it returns use string indices (`src/shared/anonymizer.ts`).

### 4.5 src/shared/: code used in every context

#### message-types.ts, the message contract

This file defines the shapes shared across contexts: `EntityType` and `ENTITY_TYPES` (must match the Rust enum), `PiiSpan`, `Settings`, `NerCoverage`, `NerStatus`, and one interface per message, combined in the `Message` union. Two message types are defined elsewhere: `VAULT_OPERATION` in `vault-client.ts` and `OFFSCREEN_REQUEST` in `offscreen-protocol.ts`.

#### storage.ts

- `loadSettings` / `saveSettings` read and write `pg_settings`. Every read goes through `normalizeSettings`, which fills in defaults and repairs invalid values. It also unions the stored `curatedUrls` with the current defaults, so a site added in a later release reaches existing users.
- Feedback log: `logFeedback`, `getFeedbackLog`, `purgeExpiredFeedback`, `clearFeedback`. Entries older than 30 days (`FEEDBACK_MAX_AGE_MS`) are dropped, at most 1000 are kept, and `context`/`text` fields written by older versions are stripped.
- Conversation records: `loadConversationRecord`, `saveConversationTokens`, `saveSessionConversationPairs`, `moveConversationTokens`, `conversationRecordExists`, `ownedEntries`, `clearEntityMaps`. Section 5 explains the shapes.

#### identity-vault.ts

The **identity vault** is a table of every value the extension has replaced, with its stand-ins. One `IdentityRecord` holds `originalText`, `normalizedKey` (trimmed, whitespace collapsed, lower case), `entityType`, `placeholder`, `syntheticValue`, `replacementMode`, `pinned`, timestamps and a usage count. `IdentityVaultData` adds per-type `counters`.

Key functions: `loadIdentityVault`, `saveIdentityVault` (called only from the service worker), `findRecord` (lookup by normalised text and type), `upsertEntity` (find or create; the counter advances only on creation, so the same name always gets the same number), `activeReplacement` (placeholder or synthetic, depending on the record's mode), `updateRecord`, `deleteRecord`, and `migratedSynthetic` / `inLocale` (move an English synthetic value to a Danish one when the text is Danish).

#### anonymizer.ts and entity-map.ts

- `EntityMap` is a two-way map between stand-ins and originals for one page, with its own per-type counters. `add(span)` allocates a placeholder; `addExternal(replacement, original)` records a stand-in chosen by the vault.
- `anonymize(text, spans, entityMap)` is the path without the vault: placeholders only, numbered per `EntityMap`.
- `anonymizeWithVault(text, spans, vault, defaultMode, existingMap, locale)` is the vault path, called from `vault-operations.ts`.

Both walk the spans in order, convert byte offsets to string indices, and build the new text.

#### synthetic-pool.ts

`generateSyntheticValue(entityType, index, { locale })` returns an invented value. Names, towns, organisations and addresses come from fixed pools, with Danish pools used when the text is Danish (`looksDanish` in `src/shared/language.ts`). Numbers follow fixed generic patterns: for Danish text, CPR `123456-7890` counting up, phone `+45 12345678` counting up, account `1234 1234567890` counting up. `PASSWORD`, `URL` and `DATE` return `null`, as do the types not listed in `SYNTHETIC_CAPABLE_TYPES`, and the caller falls back to the placeholder. When a pool runs out, a numeric suffix is appended (`pickFromPool`).

#### conversation-scope.ts

`buildConversationScope(sources)` returns a `ConversationScope`: the set of stand-ins that may be turned back into originals on the current page, with `resolve(text)`, `has(token)`, `mightResolve(text)` and `size`. Section 5 explains the idea. The function is pure, and `rebuildScope()` in `content-script.ts` calls it again whenever any input changes.

#### placeholder-resolver.ts and placeholder-variants.ts

Chat models often alter placeholders: `[PERSON_1]` comes back as `PERSON 1`, `person_1` or `[Person_1`. `placeholder-variants.ts` handles this.

- `parsePlaceholder('[PERSON_1]')` returns `{ type: 'PERSON', index: 1 }`, or `null` for anything not strictly formed.
- `buildVariantRegex` accepts optional brackets on either side, `_` or a space or nothing as separator, and any letter case.
- `findVariantMatches(text, knownPlaceholders)` only matches variants of placeholders in the known set, so unrelated tokens such as `HTTP_2` are never touched. It processes higher numbers first so `PERSON_12` is not read as `PERSON_1`.
- `hasPotentialPlaceholderShape` is a cheap pre-check.

`resolveText(text, entityMap, options)` in `placeholder-resolver.ts` is the single resolver used by the banner and the clipboard toast. Pass 1 matches placeholders tolerantly. Pass 2 matches the remaining keys literally on whole-word boundaries: synthetic values, and placeholders listed in `options.strictOnly`. It returns the matches and the fully restored text.

#### de-anonymizer.ts

Older, simpler restore functions: `deAnonymize(text, entityMap)` and `deAnonymizeWithVault(text, vault)`, plus `findPlaceholders`, `hasPlaceholders` and `hasReversibleContent`. `content-script.ts` does not import this file; the page UI resolves through `conversation-scope.ts` and `placeholder-resolver.ts`.

#### sensitivity-resolver.ts

Translates the user's sensitivity slider into a score threshold per entity type. `CATEGORY_THRESHOLDS` gives each type a `baseline` and a `delta`. `resolveThreshold(settings, type)` maps the slider position (0 to 1; `settings.minConfidence`, or a per-group override in `individual` mode) onto the range from `baseline + delta` (slider at 0, fewest findings) to `baseline - delta` (slider at 1, most findings). `minResolvedThreshold` is the lowest of these and is what the pipeline receives as `min_confidence`, so the pipeline never removes a span that the review step would keep.

#### feedback.ts

- `computeAdaptiveThresholds(base)` reads the feedback log and shifts a type's threshold by up to 0.2 depending on how often the user dismissed findings of that type versus added missed ones.
- `applyAllowlistToText` removes findings covered by an allowlist entry. `applyBlocklist` adds a finding with score 1.0 and source `manual` for every blocklist match. Patterns are whole-word, case-insensitive, with `*` as a wildcard for word characters (`src/shared/pattern-matcher.ts`).

`prepareReviewSpans` (`src/content/review-spans.ts`) applies these in order: category group filter, allowlist, threshold (adaptive if present, otherwise resolved), blocklist, and optional tagging of findings inside code blocks.

#### user-sites.ts

Described in 4.2.

#### constants.ts

Defaults and fixed numbers. `DEFAULT_SETTINGS` is the source of every default setting. Selected values:

| Setting | Default |
| --- | --- |
| `enabled` | `true` |
| `debug` | `false` |
| `minConfidence` | `0.5` |
| `nerProvider` / `nerModel` | `'transformers'` / `'bardsai-mini'` |
| `identityVaultEnabled` ("remember across conversations") | `false` |
| `defaultReplacementMode` | `'placeholder'` |
| `clipboardInterceptEnabled` | `true` |
| `cancelDetectionBehavior` | `'ask'` |
| `localAiUnloadTimeoutMs` | `600000` |
| `imageCheckEnabled` | `true` |
| `officeCheckEnabled` (Excel and PowerPoint) | `false` |
| `syntheticLocale` | `'auto'` |
| `theme` | `'dark'` |

The file also holds `DEFAULT_CURATED_URLS`, `NER_MODELS`, `DEFAULT_NER_MODEL`, the `placeholder(type, index)` formatter and `PLACEHOLDER_REGEX`. Category groups and which are on by default are in `src/shared/category-groups.ts` (all on except `Low-signal`, which holds `URL`, `DATE` and `MISC`).

#### i18n

`src/shared/i18n/core.ts` is a small translation layer with no framework dependency, so content scripts, shadow DOM pieces and Svelte pages can all use it.

- Messages live in `src/shared/i18n/messages/<surface>.<lang>.ts` for the surfaces `common`, `overlay`, `popup`, `options`, `inpage`. `da.ts` and `en.ts` spread them into one dictionary each.
- Danish is the source language. `MessageKey` is derived from the Danish dictionary and `en` is typed `Record<MessageKey, string>`, so a key missing in English is a type error.
- `t(key, params)` translates; `tn(base, n)` picks `base.one` or `base.other`.
- The preference (`'auto'`, `'da'`, `'en'`) is stored under `pk_ui_language`. The default is Danish regardless of browser language.
- `src/shared/i18n/store.ts` wraps this in Svelte stores (`$tr('key')`).

Two sets of strings sit outside this system: the welcome guide text in `src/onboarding/content.ts` and the add-a-site strings in `src/shared/user-sites-strings.ts`. A few messages in the interceptors are hard-coded English strings (for example the errors in `SubmitInterceptor.failScan` and `pdfNotes`).

### 4.6 src/files/ and src/ocr/: files

**Deciding what a file is.** `fileKind(file)` in `src/files/kinds.ts` returns `'image' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'text'` or `null`, from the MIME type and extension. A file with an empty or generic type is "sniffed": `resolveFileKinds` (`src/files/sniff.ts`) reads the first 32 bytes (`sniffBinaryKind`) and, for a zip, lists the names inside to tell Word, Excel and PowerPoint apart.

**Per file type:**

| Kind | Read by | Where | What the user can attach instead |
| --- | --- | --- | --- |
| Image (png, jpeg, webp, bmp, gif) | Tesseract OCR | offscreen (`ocr-handler.ts`) | A PNG copy with black boxes over the approved items (`redactImage` in `content-script.ts`), named `<name>-redacted.png`. |
| PDF | pdf.js text layer, OCR for scanned pages | offscreen (`runPdf`) | A `.txt` with the items replaced (`buildPlainTextCopy`), or a blacked-out PDF made of page pictures when every page was read and the PDF has at most 20 pages (`canBlackout` in `AttachmentInterceptor.checkOne`). |
| Word `.docx` | `extractDocxText` (`src/files/docx.ts`) | content script | A `.docx` with replacements made inside the text runs (`buildDocx`), so formatting stays. |
| Excel `.xlsx` | `extractXlsxText` (`src/files/xlsx.ts`) | content script | A `.xlsx` where changed cells become inline text and unused shared strings are emptied (`buildXlsx`). |
| PowerPoint `.pptx` | `extractPptxText` (`src/files/pptx.ts`) | content script | A `.pptx` with replacements inside the text runs (`buildPptx`). |
| Text (txt, csv, tsv, md, log, json, xml, html, yaml, ini, eml, vcf, ics, ...) | `file.text()` | content script | The same format with replacements applied (`buildTextFile`); for csv and tsv, replacements are made cell-safe (`makeCellSafe`). |

Copies get `-anonymised` or `-redacted` in the name. The file name itself is scanned too (`scanName` in `content-script.ts`); findings in the name are reviewed together with the text (`joinNameAndBody` in `src/files/file-name.ts`), and the copy gets the replaced name or a neutral `dokument-<n>`.

**Office details** (`src/files/ooxml-text.ts`, `ooxml-strip.ts`):

- `readZipParts` inspects the zip directory before inflating anything and refuses archives with more than 10,000 parts, a part larger than 20 MB unpacked, more than 40 MB unpacked in total, or duplicate part names.
- `parseXml` refuses any XML that contains `<!DOCTYPE` or `<!ENTITY`.
- Word: body, headers, footers, footnotes and endnotes are read and replaced. `hiddenOfficeText` and `hiddenWordText` append the text of parts that the copy will drop (document properties such as author and company, comments, tracked deletions, author names on tracked changes), so those are checked too.
- The rebuilt copy removes document properties and comment parts (`removePrivateParts`), deleted text and comment anchors (`cleanWordParts`).
- `uncheckedOfficeParts` lists what is still carried over unread (charts, media, embedded files, custom XML, sheet names) so the review can say so.

**OCR details** (`src/ocr/`):

- `engine.ts` is a small registry so another OCR engine could be added. `tesseract-engine.ts` is the only implementation.
- `TesseractEngine.load` reads `dan.traineddata` and `eng.traineddata` from the package (`openBundledPack` in `asset-store.ts`) and writes them into tesseract.js's IndexedDB cache, then creates the worker with `cacheMethod: 'readOnly'` and a `langPath` that points nowhere useful, so a cache miss fails instead of reaching a CDN.
- `pack-manifest.ts` pins the SHA-256 of both language files; its comment says a unit test checks the shipped files against these.
- `preprocess.ts` scales images so letters are about 24 px high and caps the longest side at 3500 px. A comment notes that deskew is not implemented.
- `postprocess.ts` repairs misread `@` signs in email addresses.
- `locate.ts` matches each finding back to OCR words, tolerating common misreads (`I`/`l`/`1`, `O`/`0`, lost `æ`/`ø`/`å`). Numbers must match exactly.

### 4.7 src/ui/: in-page UI

Everything the extension draws on the chat page lives in `src/ui/`.

| Piece | File | Shown when |
| --- | --- | --- |
| Review overlay | `overlay/overlay.ts`, `overlay-model.ts`, `overlay-view.ts`, `ReviewOverlay.svelte`, `overlay/components/` | Findings need review. |
| Reveal banner | `banner/de-anon-banner.ts` | A reply contains resolvable stand-ins. |
| Clipboard toast | `clipboard-toast/clipboard-toast.ts` | Copied text contains resolvable stand-ins. |
| Page status chip | `page-status-chip/page-status-chip.ts` | Protection is degraded (reasons in `src/shared/page-status-chip-reason.ts`: no message box found, model failed, low memory, pattern-only, ...). |
| Scanning indicator | `scanning-indicator/scanning-indicator.ts` | A scan or OCR run is in progress; has a cancel button. |
| Cancel decision dialog | `cancel-decision-dialog/` | The user cancelled a paste scan and the setting is `ask`. |
| Image check dialog | `image-check-dialog/` | A file could not be read, is too large, or has unread parts. |
| Office notice | `office-notice/office-notice.ts` | An Excel or PowerPoint file passed unchecked, or a file type cannot be read. |
| Critical Local AI modal | `critical-local-ai-modal/` | Local AI was switched off because of low memory (once). |

**The review overlay** is the only Svelte component on the chat page. `ReviewOverlay` (`overlay.ts`) is a thin wrapper: it creates a host element, attaches a shadow root, injects the stylesheet as a string (webpack has a special rule for `overlay-styles.css`), mounts the Svelte component, and handles Enter (confirm) and Escape (cancel). While it is open it sets `inert` on the rest of the page. `OverlayModel` holds the state in Svelte stores (which findings are on, the threshold slider, manual additions) and turns user actions into callbacks and feedback entries. `buildOverlayView` (`overlay-view.ts`) is a pure function that produces escaped HTML for the two panes, "your text" and "what will be sent".

**Why shadow DOM, and why closed.** A **shadow root** is a separate DOM subtree attached to an element. Page CSS does not leak in and the extension's CSS does not leak out, so the UI looks the same on every site. `shadow-design-system.ts` starts with `:host { all: initial; }` for that reason. A shadow root can be `open` (page scripts can reach it through `element.shadowRoot`) or `closed` (they cannot).

The surfaces that show or lead to original values use `mode: 'closed'`: the review overlay, the reveal banner and its reveal layer, the clipboard toast, the scanning indicator and the office notice. A comment in `de-anon-banner.ts` gives the reason for the reveal layer: originals stay in the isolated world's closed shadow tree, because appending them to the provider's ordinary DOM would disclose them to its scripts. In the code as read, the status chip and the three dialogs (cancel decision, image check, critical Local AI) use `mode: 'open'`.

`transcript-scan.ts` relies on shadow roots as well: it does not enter them, so the extension's own UI is never mistaken for page content.

Fonts are a related detail. Chrome ignores `@font-face` inside a shadow root, and exposing font files to pages would make the extension detectable. `scripts/build-page-assets.js` therefore embeds the fonts as base64 in `page-assets.generated.ts`, and `ensurePageFonts` registers them with the FontFace API.

### 4.8 src/popup, src/options, src/onboarding, src/system-check

**Popup** (`src/popup/`). `popup.ts` loads the language and mounts `App.svelte`. State and actions are in `popup-model.svelte.ts` (`createAppModels`). There are four tabs, defined in `tabs`: `protect`, `detect`, `test`, `settings`. The header has the master on/off switch. The popup:

- saves settings and broadcasts `SETTINGS_UPDATED` to all tabs (`broadcastSettings`);
- asks the service worker for model and system status;
- asks the active tab's content script how its message box was last found (`GET_PAGE_PROTECTION_STATE`);
- runs test detections through `DETECT_PII`, shown with `segmentText` (`test-highlight.ts`);
- offers to add the current site (`AddSiteBanner.svelte`, using the `activeTab` permission).

**Options** (`src/options/`). `App.svelte` lists the sections in page order: system compatibility, sites, sensitivity, allowlist, blocklist, vault, cancel behaviour, code blocks, synthetic language, OCR and file checks, interface language, support, and a debug card. Logic is in `options-model.svelte.ts`. Vault edits go through `requestVaultOperation`, not direct storage writes.

**Onboarding** (`src/onboarding/`). A four-slide welcome guide (`SLIDE_IDS` in `content.ts`: `how`, `sites`, `setup`, `about`). The first slide requires ticking acceptance of the terms before continuing. Opening the page marks onboarding as done (`markOnboardingDone`).

**System check** (`src/system-check/`). Described in 4.2.

---

## 5. Data and privacy model

### What is stored where

| Key | Area | Written by | Contents |
| --- | --- | --- | --- |
| `pg_settings` | `local` | any context via `saveSettings` | The `Settings` object, including the allowlist and blocklist patterns the user entered. |
| `pg_identity_vault` | `local` | service worker only (`saveIdentityVault`) | Every replaced original value next to its placeholder and synthetic value, plus counters. Written only while "remember across conversations" is on. |
| `pg_conversation_records` | `local` | content script (`saveConversationTokens`, `moveConversationTokens`) | Per conversation URL: a list of stand-in tokens. No originals. |
| `pg_conversation_records` | `session` | content script (`saveSessionConversationPairs`) | Per conversation URL: `token -> original` pairs. Used when the vault is off. Gone when the browser closes. |
| `pg_entity_maps` | `local` | versions up to 0.4.2 | Legacy `token -> original` pairs. Still read, never rewritten (comment at `LEGACY_ENTITY_MAPS_KEY` in `storage.ts`). |
| `pg_feedback` | `local` | content script, service worker | Correction log: detected type, corrected type, timestamp. No text. 30 days, at most 1000 entries. |
| `pg_user_sites` | `local` | popup, options, onboarding | Hosts the user added. |
| `pg_user_site_status` | `local` | service worker (and the page that asked, on refusal) | Set-up state per added host. |
| `pg_system_check` | `local` | service worker | Memory tier, WebGPU availability, Local AI state. |
| `pg_onboarding` | `local` | onboarding page | Whether the guide has been shown. |
| `pk_ui_language` | `local` | popup, options | UI language preference. |
| IndexedDB (tesseract.js cache) | extension origin | `TesseractEngine.load` | The two OCR language files. No user data. |

In memory only, in each tab's content script: the `EntityMap`, the tab ledger, the loaded vault copy, and the current scope.

### The identity vault

With "remember across conversations" **on** (`identityVaultEnabled: true`):

- Replacement goes through the service worker. The same original always gets the same stand-in, in every tab, on every site, across browser restarts.
- Counters only go up, so `[PERSON_7]` means one identity for the life of the profile.
- The originals are stored on disk in `chrome.storage.local`, **not encrypted**. `docs/security/threat-model.md` states this and the reasoning: other websites and extensions cannot read it, but malware, a backup or a copy of the profile can.

With it **off** (the default):

- Replacement uses the tab's `EntityMap`. Numbering continues from the pairs stored for the current conversation (`loadConversationScope` in `content-script.ts`).
- The pairs are kept in `chrome.storage.session` so restoration survives a reload, and disappear when the browser closes.

### Conversation records and the scope idea

Restoring has a precision problem. Matching is deliberately tolerant so that `person 7` still resolves to `[PERSON_7]`. If every stand-in ever issued were a candidate on every page, ordinary text such as "location 1" could be "restored" by mistake. The **scope** is the answer: the set of stand-ins that may be resolved on the page in front of the user. The ADR (`docs/adr/0001-conversation-scope-from-evidence.md`) says narrowing the candidates is the scope's only job; it exists for precision, not privacy.

`buildConversationScope` combines three sources:

| Source | What it is | How it may match |
| --- | --- | --- |
| Conversation record | Tokens filed under the current URL (plus pairs from session or legacy records) | Tolerant |
| Tab ledger | Stand-ins this tab inserted into a message box (`sessionPlaceholders` with their originals) | Tolerant |
| Observed tokens | Strictly formed `[TYPE_n]` tokens visible on the page that the vault knows | Exact form only (`strictOnly`) |

The first two are evidence that this conversation used the token. The third only says the exact string is on screen, so it resolves only in that exact form. It needs no record, URL or adapter, which is why a site redesign cannot remove restoration completely (when the vault is on).

Two supporting rules from `content-script.ts`:

- `adoptConversation(next)`: when the URL changes, the tab ledger is cleared only if a record already exists under the new URL. That is the one piece of proof that the user switched to another existing conversation. Otherwise the ledger stays, so a conversation the site has just named keeps its tokens.
- `ownedEntries` (`storage.ts`): the "new chat" URL is shared by every tab that is composing a first message, so a tab only ever files or persists the tokens it inserted itself.

### What never leaves the machine, and what enforces it

The extension code contains no call that sends user content to a server. Several things back this up:

| Control | Where | What it does |
| --- | --- | --- |
| Static network scan | `scripts/check-privacy-boundary.js`, run by `npm run check:privacy-boundary` and in CI | Scans `src/` for `fetch(`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `EventSource`, remote `importScripts` and remote `<script src>`. Two findings are allowed: the `HEAD` existence check in `src/offscreen/ner-provider.ts` and the read of packaged OCR files in `src/ocr/asset-store.ts`. Both use `chrome-extension://` URLs. |
| Dependency name scan | same script | Fails if `package.json` lists a package whose name looks like analytics, telemetry or crash reporting. |
| Model loading config check | same script (`checkTransformersLocalOnlyConfig`) | Requires the lines that set `allowRemoteModels = false`, the local model path, and the cache switches to be present in `ner-provider.ts`. |
| Content security policy | `manifest.json` | Extension pages run only packaged scripts and WebAssembly. |
| No web-accessible resources | `manifest.json`, checked by `scripts/check-extension-permissions.js` | Pages cannot load extension files. |
| Fixed permission lists | `scripts/check-extension-permissions.js` | The manifest must match exactly; `tabs` is refused. |
| Envelope and sender checks | `isWorkerOffscreenRequest`, `handleVaultMessage` | Offscreen work and vault operations are not started by arbitrary messages. |
| Originals stay out of the page | `clipboard-interceptor.ts`, `de-anon-banner.ts` | Restored text is written from the isolated world or shown in a closed shadow root. |

Be precise about what the static scan proves. It is a text search over `src/` and over dependency names. It does not analyse the code inside `node_modules`. The transformers.js and tesseract.js configuration described in 4.3 and 4.6 is what keeps those libraries from fetching anything. `docs/release/privacy-boundary.md` describes the process for adding a new allowed network primitive.

The build tooling does use the network, at build time only: `scripts/fetch-model.js` downloads the model weights from Hugging Face.

### Known limits

These come from `FORK_NOTES.md`, `TODO.md`, `docs/user/detected-categories-and-limitations.md` and `docs/security/threat-model.md`.

- **Detection misses things and flags harmless things.** The tool is an aid. Nothing in the project claims legal compliance.
- **Site selectors can break.** Submit interception, file attach and Copilot are verified against mock pages and by hand on some sites. Copilot's selectors are unverified on the live site because it needs a sign-in.
- **Not intercepted:** edit-message boxes, voice input, files added by a route other than choosing, dropping or pasting. Enter is always treated as send.
- **Files not read:** `.odt/.ods/.odp`, old `.doc/.xls/.ppt`, `.rtf`, `.heic`, `.tiff`, archives. They pass through with a notice. Excel sheet names, charts, embedded files and custom XML are carried over unread.
- **OCR:** weak on photos, handwriting, rotated or tilted pages and very small text. A misread word can hide an identifier. A blacked-out copy hides only what was found and located.
- **Model:** weakest on speech-to-text output, text with many typos, lower-case multi-part names, long job titles, and names that are also brands. Names in non-Latin scripts are largely not recognised.
- **Pattern gaps listed in `TODO.md`:** dot-separated CPR, bare 10-digit CPR without context, written-out dates, IPv6, Amex and 14-digit cards, lower-case IBAN.
- **Synthetic values can be detected again** if replaced text is checked a second time (`TODO.md`). Placeholders are handled.
- **Storage is not encrypted**, as described above.
- **Office files are unzipped and parsed on the chat page's thread.** Moving this into the offscreen document is an open item.
- **User-added sites** use the generic adapter, get no reveal banner, and are not part of any automated check.
- **Firefox is not supported.**

### Documentation that disagrees with the code

While reading for this guide, a few documents did not match the source. Trust the code and fix the documents when you touch them:

- `docs/security/threat-model.md` has a section "OCR Data Download" that describes downloading language data at runtime. `src/ocr/asset-store.ts`, `src/ocr/pack-manifest.ts` and `docs/release/privacy-boundary.md` show the files ship in the package and nothing is downloaded. The same document lists four content-script sites (no Copilot) and names custom sites as a non-goal, while the manifest and `src/background/user-sites.ts` support both.
- `docs/user/detected-categories-and-limitations.md` says Word headers, footers, footnotes and comments are not read. `src/files/docx.ts` reads headers, footers, footnotes and endnotes and checks comment and property text.
- `docs/developer/model-assets.md`, `docs/developer/building.md` and `e2e/live/README.md` still describe the larger multilingual BardsAI model in places. `ACTIVE_NER_MODELS` in `constants.ts` contains only `bardsai-mini`.
- `src/content/site-adapters/chatgpt-adapter.ts` refers to `conversation-continuity.ts`; the file in the tree is `conversation-filing.ts`. `placeholder-variants.ts` refers to `docs/prd-placeholder-restoration-robustness.md` and `preprocess.ts` to `docs/OCR.md`; neither is in the repository.
- `TODO.md` says so itself: `docs/user/` was written for the upstream project and parts are out of date.

---

## 6. The model

### Where the weights come from

The model weights are not in the repository. Three pieces are involved:

| Piece | Location | In git? |
| --- | --- | --- |
| Tokenizer and config (`config.json`, `tokenizer.json`, `tokenizer_config.json`) | `vendor-data/model/bardsai-mini-da-en/` | yes |
| Weights (`onnx/model_quantized.onnx`) | downloaded to `generated/models/ner/bardsai-mini-da-en/` | no |
| Packaged copy | `dist/models/ner/bardsai-mini-da-en/` | no |

`npm run fetch:model` runs `scripts/fetch-model.js`. It copies the three small files, downloads `model_int8mm_embq.onnx` from the Hugging Face repository `ermias-ai/da-pii-mini-preview-21m`, checks it against a pinned SHA-256 (`29dfc1c3...`), and saves it as `onnx/model_quantized.onnx`. If the file is already present with the right hash, nothing is downloaded.

Webpack copies the prepared folder into the build (`getNerAssetCopyPatterns` in `scripts/extension-packaging.js`) together with the ONNX Runtime Web files into `dist/vendor/onnxruntime-web/`. Without the weights the build still succeeds and the extension works in pattern-only mode, unless `NER_MODEL_ASSETS_REQUIRED=1` is set, which makes missing assets fatal.

What the model is, according to `FORK_NOTES.md` and the comment in `NER_MODELS`: a 22 MB int8 build of `bardsai/eu-pii-multi-mini-preview` (mMiniLMv2-L6-H384), fine-tuned for Danish and English with the vocabulary pruned to those languages. `vendor-data/model/bardsai-mini-da-en/config.json` gives `model_type: xlm-roberta`, 69 label ids and a vocabulary of 25,671 entries.

`docs/developer/model-assets.md` has the details and the licensing notes. Most of that document describes an optional larger model that is not packaged.

### Labels and how they map to entity types

The model predicts its own label names. `BARDSAI_LABEL_MAP` in `src/offscreen/ner-provider.ts` maps them to the extension's `EntityType`. `normalizeLabel` first strips the `B-`/`I-` prefix and upper-cases.

| Model label | Entity type |
| --- | --- |
| `PERSON_NAME`, `PERSON_ALIAS` | `PERSON` |
| `ORGANIZATION_NAME`, `ORGANIZATION_IDENTIFIER` | `ORGANIZATION` |
| `LOCATION`, `GEO_LOCATION` | `LOCATION` |
| `POSTAL_ADDRESS` | `ADDRESS` |
| `EMAIL_ADDRESS` | `EMAIL` |
| `PHONE_NUMBER` | `PHONE` |
| `PAYMENT_CARD`, `PAYMENT_CARD_SECURITY` | `CREDIT_CARD` |
| `BANK_ACCOUNT_IDENTIFIER` | `BANK_ACCOUNT` |
| `AUTH_SECRET` | `PASSWORD` |
| `CONTACT_HANDLE` | `USERNAME` |
| `IDENTIFYING_LINK` | `URL` |
| `IP_ADDRESS` | `IP_ADDRESS` |
| `DATE_OF_BIRTH` | `BIRTH_DATE` |
| `DOCUMENT_IDENTIFIER` | `ID_DOCUMENT` |
| `PERSON_ROLE_OR_TITLE` | `JOB_TITLE` |
| `FINANCIAL_AMOUNT` | `FINANCIAL_INFO` |
| `ACCOUNT_IDENTIFIER`, `PERSON_IDENTIFIER`, `PERSON_ATTRIBUTE`, `PROPER_NAME`, `DEVICE_IDENTIFIER`, `VEHICLE_IDENTIFIER`, `DOCUMENT_REFERENCE`, `HEALTH_DATA`, `BIOMETRIC_DATA`, `ETHNIC_ORIGIN`, `POLITICAL_OPINION`, `RELIGION_OR_BELIEF`, `SEXUAL_ORIENTATION`, `TRADE_UNION_MEMBERSHIP`, `CRIMINAL_OFFENCE_DATA` | `MISC` |

`MISC` belongs to the `Low-signal` category group, which is off by default (`GROUP_DEFAULT_ON` in `category-groups.ts`), so these findings are hidden unless the user turns the group on. A comment at `ACCOUNT_IDENTIFIER` explains why that label is kept there. A label not in the map produces no finding.

The file also contains label maps for other models (`AI4PRIVACY_LABEL_MAP`, `HIKMAAI_LABEL_MAP`) that are not active.

### Thresholds

A model finding has to pass up to three score checks, in this order:

| # | Check | Where | Values for the shipped model |
| --- | --- | --- | --- |
| 1 | Model-specific gate in TypeScript | `BARDSAI_NER_THRESHOLD_BY_ENTITY_TYPE`, applied by `applyNerThresholdPolicy` in `ner-provider.ts` | `ORGANIZATION`, `BANK_ACCOUNT` 0.50; `PERSON`, `LOCATION`, `ADDRESS` 0.55; `URL`, `USERNAME`, `PASSWORD` 0.60; `ID_DOCUMENT`, `BIRTH_DATE`, `JOB_TITLE`, `FINANCIAL_INFO`, `MISC` 0.70; `EMAIL`, `PHONE`, `CREDIT_CARD`, `SSN`, `CPR`, `IBAN`, `DATE` 0.80; `IP_ADDRESS` 0.97 |
| 2 | Final gate in Rust | `ner_min_confidence` and `confidence_threshold_for` in `crate/src/pipeline.rs` | The higher of `min_confidence` and a per-type value: 0.50 to 0.60 for the soft types, 0.80 for structured types, 0.70 for `MISC` |
| 3 | Review gate | `prepareReviewSpans` in `src/content/review-spans.ts` | The adaptive threshold for the type if the feedback log produced one, otherwise `resolveThreshold(settings, type)` |

A comment in `pipeline.rs` says tables 1 and 2 must stay in step, because a span that passes the TypeScript gate but not the Rust gate is dropped silently. Reading the two tables as they stand: for `ID_DOCUMENT`, `BIRTH_DATE`, `JOB_TITLE` and `FINANCIAL_INFO` the TypeScript value for this model is 0.70 and the Rust value is 0.80, so the effective floor for model findings of those types is 0.80. Pattern findings of the same types are not affected, because the per-type table applies only to source `ner`.

Pattern findings are checked against `min_confidence` in Rust and then against the review gate. Their base scores are in the recognizer tables in `regex_recognizers.rs`.

---

## 7. Build, test and release

Step-by-step instructions are in [`building.md`](building.md) and [`releasing.md`](releasing.md). This section explains what the pieces are.

### The build in one picture

```
crate/src/*.rs --cargo build (wasm32)--> wasm-bindgen --> crate/pkg/        (npm run build:wasm)

src/shared/design/tokens.json --build-tokens.js--> tokens.vars.css,
                                                    design-tokens.generated.ts
src/assets/fonts --build-page-assets.js--> page-assets.generated.ts

src/**/*.ts, *.svelte ----------------------+
crate/pkg (JS wrapper + .wasm) -------------+
manifest.json, _locales, assets, fonts -----+--webpack--> dist/            (npm run build:ext)
vendor-data/ocr/*.traineddata --------------+
generated/models/ner/... (if present) ------+
node_modules: ORT wasm, tesseract, pdf.js --+
```

### package.json scripts

| Script | What it runs |
| --- | --- |
| `build:wasm` | `scripts/rust.js build`: `cargo build --release --target wasm32-unknown-unknown`, then `wasm-bindgen --target web` into `crate/pkg`. With `PROMPTSKJOLD_USE_WSL=1` on Windows, both run inside WSL. |
| `fetch:model` | `scripts/fetch-model.js` (section 6). |
| `build:tokens` | `scripts/build-tokens.js` and `scripts/build-page-assets.js`. |
| `build:ext` | The two generators, then `webpack --mode production`. |
| `build` | `build:wasm` then `build:ext`. |
| `dev` | The two generators, then webpack in watch mode. |
| `test` | Jest with `jest.config.js` (tests under `tests/`). |
| `test:rust` | `scripts/rust.js test`: `cargo test` in `crate/`. |
| `check:svelte` | `svelte-check`. |
| `check:permissions` | `scripts/check-extension-permissions.js`. |
| `check:privacy-boundary` | `scripts/check-privacy-boundary.js`. |
| `version:set`, `version:check` | `scripts/version.js`: keep `package.json`, `package-lock.json`, `manifest.json` and `CHANGELOG.md` on one version. |
| `validate:ci` | `scripts/validate.js ci`. |
| `validate:release-strict` | `scripts/validate.js release-strict`. |
| `package:release`, `package:dry-run` | `scripts/package-release.js`. |
| `test:e2e:harness` | Playwright with `e2e/live/playwright.harness.config.ts`. |
| `test:e2e:live` | `scripts/run-live-e2e.js`, against real chat sites. |
| `test:ner:model` | Jest with `jest.local-model.config.js`, tests under `tests-local/` (git-ignored). |
| `prepare:model:*`, `convert:model:*`, `optimize:model:bardsai` | Preparation scripts for other models, not needed for the default build. |
| `benchmark:openpii*` | Benchmark scripts. |

### webpack.config.js

- Eight entry points (section 3), output as `[name].js` under `dist/`, no code splitting.
- Loaders: `ts-loader` for TypeScript, `svelte-loader` with runes enabled for Svelte, CSS extracted to files, except `src/ui/overlay/overlay-styles.css`, which is exported as a string for the shadow root.
- `parser: { url: false }` for transformers.js, ONNX Runtime Web, pdf.js and `crate/pkg`. The comment explains: otherwise webpack would emit duplicate copies of the `.wasm` files they reference; the runtime uses the copies staged by `CopyPlugin`.
- `CopyPlugin` copies the manifest, locales, legal files, assets, fonts, the crate's `.wasm` to `dist/wasm/`, the Tesseract worker and core and the pdf.js worker to `dist/ocr/`, the language data to `dist/ocr/lang/`, and the model and ONNX Runtime files.
- `LocalNerAssetsPlugin` (from `scripts/extension-packaging.js`) reports or fails on missing model assets, depending on `NER_MODEL_ASSETS_REQUIRED`.
- `TermsHtmlPlugin` renders `TERMS.md` to `TERMS.html`.
- `HtmlWebpackPlugin` produces the five HTML pages.

After changing Rust code you must run `npm run build:wasm` again; `TODO.md` warns that `crate/pkg` and `dist/wasm` are build products and a stale WASM file is a common trap.

### scripts/validate.js

Two modes, each a fixed sequence of npm scripts:

| `ci` | `release-strict` |
| --- | --- |
| WASM build | Version alignment |
| Jest | Permission audit |
| svelte-check | Privacy boundary check |
| Version alignment | Jest |
| Permission audit | svelte-check |
| Privacy boundary check | Rust tests |
| Rust tests | WASM build |
| Extension build (model optional) | Extension build with `NER_MODEL_ASSETS_REQUIRED=1` |

There is no lint step; `releasing.md` notes there is no ESLint setup in the tree.

### scripts/package-release.js

`createReleasePackage` requires a clean git worktree (not in dry-run mode), checks version alignment and that model and runtime assets are present, builds, and zips `dist/` into `release/prompt-skjold-<version>.zip` with a `.sha256` file. It refuses entries under a list of private or generated prefixes (`FORBIDDEN_PACKAGE_PREFIXES`), key and certificate files (`.pem`, `.key`, `.crx`, `.p12`, `.pfx`), and requires the legal files (`REQUIRED_PACKAGE_FILES`).

### Tests

- **Jest** (`tests/`). `jest.config.js` uses `ts-jest` in a Node environment, stubs Svelte and CSS imports (`tests/mocks/`), and sets up Chrome API mocks in `tests/setup.ts`. Tests mirror the source folders. `tests/fixtures/site-dom/` holds HTML snapshots of the chat sites for the adapter tests, and `tests/fixtures/office/` holds Office files. `tests/scripts/` tests the build scripts themselves.
- **Rust** tests are inline `#[cfg(test)]` modules in each file under `crate/src/`.
- **Playwright harness** (`e2e/live/playwright.harness.config.ts`). Loads the built extension in headless Chromium against mock chat pages and runs the spec files matched by `testMatch`: the local and extension harness, submit interception, Office attach, restoration privacy, vault concurrency, onboarding, user sites, and an NER smoke test. No real chat site is contacted.
- **Live suite** (`npm run test:e2e:live`). Runs against the signed-out pages of real providers in a visible browser. It is a manual check, not part of CI (`e2e/live/README.md`).

### .github/workflows/ci.yml

One workflow, `CI`, on pushes to `main`, pull requests and manual dispatch, with two jobs:

1. `validate`: Node 20, stable Rust with the `wasm32-unknown-unknown` target, `wasm-bindgen-cli` 0.2.118, `npm ci`, `npm run validate:ci`, then uploads `dist/` as an artifact.
2. `e2e` (after `validate`): installs Chromium, type-checks the e2e code (`tsc --noEmit --project tsconfig.live-e2e.json`), downloads the `dist/` artifact, runs `npm run test:e2e:harness`.

The model is not in the repository, so CI exercises pattern-only detection. `FORK_NOTES.md` says model-backed checks stay local.

---

## 8. Where do I change X?

| Task | Files to touch |
| --- | --- |
| **Add a built-in chat site with its own adapter** | New class implementing `SiteAdapter` in `src/content/site-adapters/`. Add a branch in `selectAdapter()` (`src/content/content-script.ts`). Add the origin to `host_permissions` and to both `content_scripts[].matches` in `manifest.json`, to `DEFAULT_CURATED_URLS` (`src/shared/constants.ts`), and to `SUPPORTED_HOST_PERMISSIONS` (`scripts/check-extension-permissions.js`). Add a DOM snapshot under `tests/fixtures/site-dom/` and extend `tests/content/site-dom-fixtures.test.ts`. Update `docs/release/chrome-permissions.md`. |
| **Offer a site as a one-click suggestion only** | `SUGGESTED_SITES` in `src/shared/suggested-sites.ts`. It will use `GenericAdapter`. |
| **Add a pattern rule for an existing entity type** | Add the regex and an entry in `RECOGNIZERS`, `CONTEXTUAL_RECOGNIZERS` or `SECRET_RECOGNIZERS` in `crate/src/regex_recognizers.rs`. Add a validator in `crate/src/checksum.rs` if the value can be checked. Add context keywords in `crate/src/context.rs` if a nearby word should raise the score. Add tests in the same Rust file. Run `npm run test:rust` and `npm run build:wasm`. |
| **Add a new entity type** | `EntityType` and `label()` in `crate/src/types.rs`; `EntityType` and `ENTITY_TYPES` in `src/shared/message-types.ts`; a group in `src/shared/category-groups.ts`; `CATEGORY_THRESHOLDS` in `src/shared/sensitivity-resolver.ts`; both threshold tables in `src/offscreen/ner-provider.ts`; `ner_min_confidence` and, if needed, `is_authoritative_structured_type` in the crate; `keywords_for` in `context.rs`; `src/shared/synthetic-pool.ts` if it should have synthetic values; `src/shared/design/categories.ts` for its icon and colour; label strings in the i18n message files. The TypeScript `Record<EntityType, ...>` types and the Rust `match` statements will fail to compile until each is done. |
| **Change a model score threshold** | Both `BARDSAI_NER_THRESHOLD_BY_ENTITY_TYPE` (`src/offscreen/ner-provider.ts`) and `ner_min_confidence` (`crate/src/pipeline.rs`). |
| **Stop the model flagging a harmless word** | The lists in `src/offscreen/ner-noise-filter.ts`. |
| **Change a default setting** | `DEFAULT_SETTINGS` in `src/shared/constants.ts`. For a new setting also add the field to `Settings` in `src/shared/message-types.ts` and a validation line in `normalizeSettings` (`src/shared/storage.ts`), then the control in `src/popup/` or `src/options/`. Existing users keep their stored value; `normalizeSettings` only fills in what is missing or invalid. |
| **Add a UI string in Danish and English** | Add the key to `src/shared/i18n/messages/<surface>.da.ts` and the same key to `<surface>.en.ts`. Use `t('key')` in TypeScript or `$tr('key')` in Svelte. For plurals add `key.one` and `key.other` and call `tn('key', n)`. Welcome guide text is in `src/onboarding/content.ts`; add-a-site text is in `src/shared/user-sites-strings.ts`; the extension name and description are in `_locales/`. |
| **Add a file type** | `FileKind`, `declaredKind` and, for binary formats, `sniffBinaryKind` in `src/files/kinds.ts` (and `sniff.ts` for zip-based formats). A reader and a writer module in `src/files/`. `readLocalText` and `buildReplacedFile` in `src/content/file-review.ts`. The `scan` function in the `AttachmentInterceptor` dependencies and `scanLocalFile` in `src/content/content-script.ts`. `maxScanBytes` in `src/content/attachment-interceptor.ts`. If it needs the offscreen document (like images and PDFs), `src/offscreen/ocr-handler.ts`. Update the table in `docs/user/detected-categories-and-limitations.md`. |
| **Add a message between contexts** | Interface and `Message` union in `src/shared/message-types.ts`. For the service worker: `isBackgroundRequest` and a `case` in `handleMessage` (`src/background/service-worker.ts`). If the offscreen document must handle it: the `OffscreenOperation` type and the list in `isWorkerOffscreenRequest` (`src/shared/offscreen-protocol.ts`), and a branch in `src/offscreen/offscreen.ts`. |
| **Change what the review overlay shows** | State and actions: `src/ui/overlay/overlay-model.ts`. Rendering of the two text panes: `overlay-view.ts`. Layout: `ReviewOverlay.svelte` and `overlay/components/`. Styles: `overlay-styles.css`. |
| **Change a colour or spacing token** | `src/shared/design/tokens.json`, then `npm run build:tokens`. Do not edit the generated files. |
| **Change the model that ships** | `NER_MODELS` and `DEFAULT_NER_MODEL` in `src/shared/constants.ts`; the label map and thresholds in `ner-provider.ts`; `scripts/fetch-model.js`; the active model constants in `scripts/extension-packaging.js`; `vendor-data/model/`. |
| **Add a permission** | `manifest.json` and the lists in `scripts/check-extension-permissions.js`, plus the justification in `docs/release/chrome-permissions.md`. |
| **Add a network call** | Read `docs/release/privacy-boundary.md` first. The call must be justified and added to `ALLOWED_RUNTIME_FINDINGS` in `scripts/check-privacy-boundary.js`, or the check fails. |

---

## 9. Glossary

| Term | Meaning in this code base |
| --- | --- |
| **Adapter** (site adapter) | An object implementing `SiteAdapter` that knows one chat site's DOM: where the message box, send button and replies are, and how to insert text. |
| **Allowlist / blocklist** | User-entered patterns. Allowlist matches are never flagged; blocklist matches are always flagged (`src/shared/feedback.ts`). |
| **Anchor** | Two unrelated uses. In `span-post-filter.ts`: a direct identifier near an attribute finding. In `banner-anchor.ts`: the element a reveal banner attaches above. |
| **Banner** (reveal or de-anon banner) | The small bar above a reply that offers to show original values. |
| **Capture phase** | The first phase of DOM event delivery, from `window` down to the target. Listeners registered with `true` as the third argument run here, before the page's ordinary handlers. |
| **Chunk** | A slice of a long text small enough for the model to read at once. |
| **Composer** | The chat site's message box. |
| **Content script** | Extension code injected into a web page (section 2). |
| **Conversation record** | What is stored about one conversation URL: a list of tokens, or token and original pairs in session storage. |
| **Coverage** (`NerCoverage`) | How much of a long text the model read. The pattern layer always reads all of it. |
| **Entity type** | The category of a finding: `PERSON`, `EMAIL`, `CPR`, ... (`ENTITY_TYPES`). |
| **Entity map** (`EntityMap`) | A per-page two-way map between stand-ins and originals. |
| **Fail closed** | When a check cannot run, block the action instead of letting it through. |
| **Filing** | Recording a token under the conversation URL where it is seen rendered (`ConversationFiler`). |
| **Isolated world / MAIN world** | The two JavaScript environments a content script can run in (section 2). |
| **Ledger** (tab ledger) | The set of stand-ins this tab inserted into a message box during this page session (`sessionPlaceholders`). |
| **Local AI** | The UI's name for the NER model. |
| **NER** | Named entity recognition: a model that labels words as names, places and so on. |
| **Offscreen document** | A hidden extension page that hosts heavy work (section 2). |
| **OCR** | Optical character recognition: reading text from an image. |
| **ONNX / ONNX Runtime Web** | A file format for neural networks and the library that runs them in the browser. |
| **OOXML** | The zip-of-XML format behind `.docx`, `.xlsx` and `.pptx`. |
| **PII** | Personally identifiable information. Used throughout the code for "personal data". |
| **Placeholder** | A typed, numbered stand-in such as `[PERSON_1]`. |
| **Post filter** | The TypeScript clean-up after the Rust pipeline (`applySpanPostFilters`). |
| **Provider** | Two uses: an NER provider (`NerProvider`, the object that runs a model) and, in tests and docs, a chat site. |
| **Redact / black out** | Paint over part of an image or PDF page so the text is gone. |
| **Resolve** | Turn stand-ins in a text back into originals (`resolveText`). |
| **Scope** (conversation scope) | The set of stand-ins that may be resolved on the current page (section 5). |
| **Service worker** | The extension's background script (section 2). |
| **Shadow DOM / shadow root** | An encapsulated DOM subtree; `closed` means page scripts cannot reach inside. |
| **Sink** (`ReviewSink`) | Where a review's outcome goes: into the message box, into a send, or into a file. |
| **Span** (`PiiSpan`) | One finding: start and end as UTF-8 byte offsets, entity type, score, text, and source (`regex`, `ner` or `manual`). |
| **Stand-in** | Used in this guide for "placeholder or synthetic value". The code says "replacement" or "token". |
| **Synthetic value** | An invented, realistic stand-in such as `Mads Askelvig`. |
| **Token** | Two uses: a stand-in as it appears in text (conversation code), and a word piece produced by the model's tokenizer (NER code). |
| **Vault** (identity vault) | The stored table of originals and their stand-ins, kept across conversations when the setting is on. |
| **Warm-up** | Loading the model before the first scan so the first scan is fast. |
| **WASM** | WebAssembly, a compact binary format that browsers run at near-native speed. The Rust crate, ONNX Runtime and Tesseract all run as WASM. |

---

## Changes made after this guide was written (2026-11-15)

The sections above describe the code as it stood just before these changes. Where they disagree, this list is right. File paths are relative to the repository root.

- **Typed text when the adapter finds no message box.** `src/content/submit-interceptor.ts`: `composerFor` now takes the multi-line field being typed in as the message box when `adapter.getInputElement()` returns null (it reuses `isPlausibleComposerTarget` and `editableHostOf`, now exported from `paste-interceptor.ts`), calls the new `onGenericComposer` callback, and holds Enter, send-button clicks and form submits for it. A clean text is re-sent as a synthetic Enter; if the page did not act on it, a line break is inserted. `src/content/field-watch.ts` (`FieldWatch`) listens for focus and input in multi-line fields: it reports how the field relates to the adapter's box, and for a field that is not checked on send it runs detection after a pause and shows a warning once if personal data is found. This replaces the earlier behaviour where the "message box not found" state could only be raised by a paste.
- **Extension-off chip.** `src/shared/page-status-chip-reason.ts` has a new reason `protection-off`, raised from the `init()` failure path in `content-script.ts`, so the state stays on screen until reload.
- **OCR orientation and unclear reads.** `src/ocr/orientation.ts` (`readAnyRotation`, `rotateGray`, `unrotateBox`, `readQuality`, `isUnclearRead`). `src/offscreen/ocr-handler.ts` reads through it: one read when the first result is clear or the picture has no letter-like marks, otherwise up to three more reads at 90, 270 and 180 degrees, keeping the best. Boxes are mapped back to the original picture. `OcrResultResponse.payload.unclear` and `pdf.unclearScans` carry the result; `unclearNotes` in `attachment-interceptor.ts` turns it into review notes or a question, and `ImageReviewArgs` has a new `notes` field. Deskew for small tilts is not implemented.
- **Content security policy.** `manifest.json` `content_security_policy.extension_pages` now sets `default-src 'self'` and `connect-src 'self' data: blob:` among other directives; `worker-src` must not be set to `blob:` (Chrome refuses it and the extension does not start). `scripts/check-privacy-boundary.js` has `checkManifestCsp` and `checkBuiltPackage` (reviewed-host list); `npm run check:built-package` runs them against `dist/` and is part of `scripts/validate.js`.
- **Vault.** `src/shared/identity-vault.ts`: `VAULT_RETENTION_DAYS` (90) and `dropExpiredRecords`, applied on every vault operation and at browser start (`purgeExpiredVaultRecords` in `src/background/vault-operations.ts`). `handleVaultMessage` accepts anything other than `anonymize` only from extension pages (`isExtensionPageSender`, which checks `sender.url`). `src/background/options-url.ts` (`isOwnOptionsUrl`) limits the `OPEN_OPTIONS_PAGE` message to this extension's options page.
- **User-added sites.** New storage key `pg_user_site_verified` (host to time of the first check), written by the content script (`recordCheckRan` in `content-script.ts`) and read by the options card and popup banner, which show "set up, but not yet tried" until it is set. `SHARED_HOSTING_SUFFIXES` is longer. `selectAdapter` matches exact hosts and subdomains.
- **Detection (Rust).** `crate/src/regex_recognizers.rs`: dot as a CPR separator, written dates with day first (Danish and English), `IPV6_RE`; `crate/src/checksum.rs` `validate_ip_value` rejects code lookalikes such as `f64::MAX`.
- Tests: `tests/ocr/orientation.test.ts`, `tests/content/field-watch.test.ts`, `tests/content/submit-fallback.test.ts`, `tests/background/vault-guards.test.ts`, and additions to the attachment, chip and privacy-boundary tests and to `e2e/live/user-sites.spec.ts`.
