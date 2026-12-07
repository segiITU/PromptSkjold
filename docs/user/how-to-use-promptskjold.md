# How To Use PromptSkjold

PromptSkjold reviews pasted text locally before it is inserted into a supported LLM chat page.

Supported beta sites:

- `chatgpt.com`
- `chat.openai.com`
- `claude.ai`
- `gemini.google.com`
- `copilot.microsoft.com` and `copilot.com`

## Paste Review

1. Copy text you want to paste.
2. Paste into a supported chat input.
3. If the paste is long enough to scan, PromptSkjold checks it locally.
4. Review the detected spans before insertion.
5. Keep the spans you want anonymized and ignore spans you do not want changed.
6. Confirm the reviewed paste.

When no supported span is found, the extension allows the paste without showing the full review overlay.

A message you type is checked when you press send. If something is found, the review opens. **Erstat og indsæt** (Replace and insert) puts the replaced text back in the message box, and **Indsæt uændret** (Insert unchanged) leaves your text as it is. Either way nothing is sent until you press send yourself, and that send goes out without a second review as long as you have not changed the text. To have the message sent straight after the review instead, turn on **Send med det samme efter gennemgang** under Indstillinger in the popup.

## Anonymise or Block Only

Under **Når der findes personoplysninger** (When personal data is found), in the popup, on the options page and in the welcome guide, you choose what a finding leads to:

- **Anonymisér** (the default): the review opens, and you can replace what was found before the text or file goes on.
- **Kun bloker** (Block only): the paste is not inserted, the typed message is not sent and the file is not attached. The review shows what was found, marked in your text, with only a close button. Nothing is replaced, and there is no way to send it unchanged. Remove or rewrite the details yourself and try again.

If nothing is found, everything goes through as normal in both modes. If the check cannot run, the message is held as before.

## Attaching Files and Images

This is on by default. You can switch it off with **Tjek billeder og scannede PDF'er** in the popup (Protect tab) or on the options page. The Danish and English text-recognition data is part of the extension, so nothing is downloaded. Nothing you attach is sent anywhere by PromptSkjold.

While it is on, when you choose, drop or paste a file in a supported chat, the file is held back and checked on your computer:

1. A "Reading…" indicator shows while the file is read, with a percentage once the Local AI is working through the text. Scanned PDFs and big images take a few seconds, a document of 50,000 characters (about 25 pages) about 10 seconds, and one of 200,000 characters about 35 seconds. **Cancel** on the indicator (or Esc) stops the check: that file and any files still waiting to be checked are left out.
2. If nothing personal is found, the file is attached as normal.
3. If something is found, a review opens, the same as for pasted text. The file name is shown at the top. **Original** shows the text with the found items underlined in the colour of their category; **Entities** lists them. Click an underlined item to remove it from the list ("Entity removed"); click again to put it back. The confidence slider keeps items whose shown percentage is at or above the slider.
4. Choose what to attach: the file with the items replaced, a blacked-out copy (images and PDFs up to 20 pages), the original, or nothing.

What you get for each type:

- **Images** open with the found text highlighted. **Blacked out** shows a preview of the copy, saved as a `-redacted.png`.
- **PDFs** open as text. You can attach a text file with the items replaced (`name-anonymised.txt`) or a PDF with the found items blacked out. The blacked-out PDF is rebuilt from page pictures, so the text in it cannot be selected or searched.
- **Word (.docx)** keeps its format; the items are replaced in the text.
- **Plain-text files** (txt, csv, tsv, md, log, json, xml, html, yaml, ini, eml, vcf, ics) keep their format. In csv and tsv files, replacements never contain a comma, quote or line break that would break a cell.

If you attach several files at once, the first is checked straight away and the others are checked in the background while you review it, one at a time. Each file's name is shown above its review.

If a file cannot be read, or only part of it could be checked, a dialog titled "Image could not be checked" or "File could not be fully checked" says why and lets you attach it anyway or leave it out. Pages beyond the limits in [Detected Categories And Limitations](detected-categories-and-limitations.md) are not checked, and the dialog says so.

## Placeholders

Accepted spans are replaced with typed placeholders such as:

```text
[EMAIL_1]
[PERSON_1]
[CREDIT_CARD_1]
```

The placeholder map is stored locally so that supported responses can be restored later. Placeholder numbering is stable for the local identity vault where the same original value is reused.

## Ignoring Detections

The review UI lets you ignore a detection for the current paste when it is not sensitive in context. Ignored text is pasted unchanged.

For repeated false positives, use the extension settings to add allowlist entries or adjust category sensitivity.

## Restoration

On supported chat pages, PromptSkjold can show the original values in model responses that contain placeholders. Turn on **Vis originaler i svar** (Show originals in replies) under Indstillinger in the popup to get a **Vis originaler** button on such replies; it is off by default. The originals are shown only on your screen. Restoration depends on the local placeholder or vault record still being available. If the model rewrites a placeholder heavily, restoration may be incomplete.

Replacements made in an attached file are not restored in replies. Only replacements from text you pasted or typed are offered by **Vis originaler** (Reveal originals) and by the offer to copy with originals.

## Canceling A Scan

If a scan is taking too long, use the cancel control. Depending on your settings, the extension may ask whether to paste the original text or drop the pending paste.

PromptSkjold is an assistive beta tool. Review the final text yourself before sending it.
