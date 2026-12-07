/**
 * The Chrome Web Store refuses a package whose manifest name or description is too long in any locale.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const LOCALES_DIR = join(__dirname, '..', '..', '_locales');
const MAX_NAME = 75;
const MAX_DESCRIPTION = 132;

const locales = readdirSync(LOCALES_DIR);

describe('store limits for the manifest name and description', () => {
  it('has locales to check', () => {
    expect(locales.length).toBeGreaterThan(0);
  });

  it.each(locales)('%s fits the store limits', (locale) => {
    const messages = JSON.parse(readFileSync(join(LOCALES_DIR, locale, 'messages.json'), 'utf8'));
    expect([...messages.extName.message].length).toBeLessThanOrEqual(MAX_NAME);
    expect([...messages.extDescription.message].length).toBeLessThanOrEqual(MAX_DESCRIPTION);
  });
});
