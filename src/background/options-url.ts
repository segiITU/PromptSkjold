/**
 * True for an address of this extension's options page (with any query or fragment).
 *
 * Content scripts ask the service worker to open the options page, and they run inside pages the extension
 * does not control. Only this one address may be opened on their word.
 */
export function isOwnOptionsUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const optionsUrl = chrome.runtime.getURL('options/options.html');
  return url === optionsUrl || url.startsWith(`${optionsUrl}?`) || url.startsWith(`${optionsUrl}#`);
}
