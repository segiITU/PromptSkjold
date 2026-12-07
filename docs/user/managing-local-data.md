# Managing Local Data

PromptSkjold stores its data in Chrome extension local storage for your browser profile. The project does not collect this data.

## What May Be Stored

Depending on enabled features and usage, local storage can include:

- extension settings
- placeholder maps for supported conversations
- identity vault records
- replacement mode choices
- allowlist and blocklist entries
- local feedback or correction logs
- if file review is on: the OCR language files (about 6.7 MB, no personal data), kept in the browser's Cache API and IndexedDB

This data can include original sensitive text because placeholder restoration needs a local mapping from placeholders back to the original value.

Not stored: the result of checking a long text or file (2,000 characters or more) is kept in memory for a short while, so checking the same text again with the same settings is instant. It holds at most 24 texts, is never written to disk, and is gone when the Local AI unloads after inactivity or the browser closes.

## Saved Replacements (Identity Vault)

The identity vault, shown as **Gemte erstatninger** (Saved replacements) in the popup and on the options page, keeps consistent replacements across supported conversations and providers. For example, the same name can resolve to the same placeholder on `chatgpt.com`, `chat.openai.com`, `claude.ai`, and `gemini.google.com`.

Vault records are stored locally in the browser profile. They are not placed in Chrome sync storage by this project.

## Feedback Logs

When correction or feedback features are enabled, the extension may keep local records used to adjust detection behavior. These records are local and are not used for training by this project unless you separately create and contribute a sanitized sample outside the extension.

## Clearing Local Data

Use the extension options page for available controls such as clearing feedback, clearing stored mappings, or managing vault records under **Gemte erstatninger**. Removing the extension from Chrome also removes extension-owned local storage for that browser profile.

The OCR language files are part of the extension and are removed with it; there is nothing separate to delete. Files you attach are not stored by the extension; only the replacements made in them are recorded in the identity vault, as for pasted text.

Before sharing screenshots, bug reports, logs, or exported diagnostics, remove real personal data, secrets, private prompts, private responses, and private documents.

## Export Concepts

Future diagnostics may exist as user-initiated local exports. An export should only leave your browser after you deliberately create it and choose to share it. Public issue reports should use synthetic or sanitized examples.
