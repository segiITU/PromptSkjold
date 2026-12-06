# Install From Chrome Web Store

PromptSkjold is distributed through the Chrome Web Store. Use the Web Store listing as the primary install and update path.

## Requirements

- Chrome or Edge on desktop, current stable version.
- A supported beta site:
  - `chatgpt.com`
  - `chat.openai.com`
  - `claude.ai`
  - `gemini.google.com`
  - `copilot.microsoft.com` and `copilot.com`

You can add other chat sites yourself under **Dine egne sider** on the options page; the browser asks for permission for each site. Those sites use a generic adaptation and are not tested by the project. Other browsers are outside the public beta support scope.

### System requirements for Local AI

- The packaged model is about 22 MB and runs on the CPU. No graphics card or WebGPU is needed, and an ordinary computer is enough.
- On 2 GB or less of browser-reported memory, the extension automatically disables Local AI and uses pattern-only detection.
- Between 2 GB and 4 GB, Local AI stays on but you may see a slowdown warning.

See [Local AI explained](local-ai-explained.md#system-requirements) for the full details.

## Install

1. Open the PromptSkjold Chrome Web Store listing.
2. Select **Add to Chrome**.
3. Confirm the Chrome permission prompt.
4. Open or refresh a supported chat tab after installation.
5. Pin the extension if you want quick access to status and settings.

The extension only runs on the supported beta sites listed above and on sites you add yourself. If a supported chat tab was already open during installation, refresh it once so Chrome can inject the content script.

## Updates

Chrome normally updates installed extensions automatically. To check manually:

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Update**.
4. Refresh supported chat tabs after the update finishes.

## Beta Notes

PromptSkjold provides assistive local review before paste. It does not guarantee complete detection, prevention of disclosure, or regulatory compliance.

For developer builds from source, see the repository `README.md`. End-user beta installs should use the Chrome Web Store package.
