const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');

// The pages are copied to dist/ as they are, so each one must name its own bundle.
describe('extension pages', () => {
  it.each([
    ['popup/popup', true],
    ['options/options', true],
    ['onboarding/onboarding', true],
    ['offscreen/offscreen', false],
    ['system-check/system-check-offscreen', false],
  ])('%s loads its own script and stylesheet', (page, hasStylesheet) => {
    const html = fs.readFileSync(path.join(root, 'src', `${page}.html`), 'utf8');
    const name = path.basename(page);

    expect(html).toContain(`<script defer src="${name}.js"></script>`);
    expect(html.includes(`<link rel="stylesheet" href="${name}.css">`)).toBe(hasStylesheet);
    expect(html.includes('rel="stylesheet"')).toBe(hasStylesheet);
  });
});
