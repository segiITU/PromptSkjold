/**
 * Whether the welcome guide has been completed: the terms on its first slide were accepted. Decides whether it opens
 * by itself after a fresh install, and whether the popup asks the user to accept the terms; "Vis guide igen" in the
 * options page opens it regardless.
 */
export const ONBOARDING_KEY = 'pg_onboarding';
export const ONBOARDING_PAGE = 'onboarding/onboarding.html';

export interface OnboardingState {
  done: boolean;
  at?: number;
  /** When the use-at-your-own-risk terms were accepted (the checkbox on the first slide). */
  termsAcceptedAt?: number;
}

export async function loadOnboardingState(): Promise<OnboardingState> {
  const result = await chrome.storage.local.get(ONBOARDING_KEY);
  const raw = result[ONBOARDING_KEY];
  return {
    done: raw?.done === true,
    at: typeof raw?.at === 'number' ? raw.at : undefined,
    termsAcceptedAt: typeof raw?.termsAcceptedAt === 'number' ? raw.termsAcceptedAt : undefined,
  };
}

/** The terms were accepted: the guide counts as done, and the time is kept as the record of the acceptance. */
export async function acceptTerms(now: number = Date.now()): Promise<void> {
  await chrome.storage.local.set({ [ONBOARDING_KEY]: { done: true, at: now, termsAcceptedAt: now } satisfies OnboardingState });
}

/** Whether the user has accepted the terms (in this or an earlier session). */
export async function termsAccepted(): Promise<boolean> {
  return (await loadOnboardingState()).termsAcceptedAt !== undefined;
}

/**
 * Open the guide in a new tab after a fresh install (never after an update),
 * unless it has been shown before.
 */
export async function openOnboardingOnInstall(reason: string | undefined): Promise<boolean> {
  if (reason !== 'install') return false;
  if ((await loadOnboardingState()).done) return false;
  await chrome.tabs.create({ url: chrome.runtime.getURL(ONBOARDING_PAGE) });
  return true;
}

export function openOnboarding(): Promise<chrome.tabs.Tab> {
  return chrome.tabs.create({ url: chrome.runtime.getURL(ONBOARDING_PAGE) });
}
