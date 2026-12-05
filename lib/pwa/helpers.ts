export type PwaPlatformHint = 'ios' | 'android' | 'desktop' | 'unknown';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

/**
 * Checks whether MarrowNode is currently running in an installed standalone PWA window.
 */
export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const standaloneQuery =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
    const iosStandalone = Boolean((window.navigator as any)?.standalone === true);
    return Boolean(standaloneQuery || iosStandalone);
  } catch {
    return false;
  }
}

/**
 * Determines platform category reliably for showing accurate browser install instructions.
 */
export function detectInstallPlatform(): PwaPlatformHint {
  if (typeof window === 'undefined') return 'unknown';
  try {
    const nav = window.navigator as any;
    const uaDataPlatform = String(nav?.userAgentData?.platform || '').toLowerCase();
    const legacyPlatform = String(nav?.platform || '').toLowerCase();
    const ua = String(nav?.userAgent || '').toLowerCase();

    if (
      uaDataPlatform === 'ios' ||
      /iphone|ipad|ipod/.test(ua) ||
      (legacyPlatform === 'macintel' && (nav?.maxTouchPoints || 0) > 1)
    ) {
      return 'ios';
    }
    if (uaDataPlatform === 'android' || /android/.test(ua)) {
      return 'android';
    }
    if (
      ['windows', 'macos', 'linux', 'chromeos'].includes(uaDataPlatform) ||
      /win|mac|linux|x11/.test(legacyPlatform)
    ) {
      return 'desktop';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Tells the active Service Worker (if any) to purge any caches on user sign-out
 * so switching accounts on the same browser leaves zero cached residue.
 */
export function clearPwaCachesOnSignOut(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    navigator.serviceWorker.controller?.postMessage({ type: 'CLEAR_CACHES' });
  } catch {
    // ignore postMessage errors cleanly
  }
}
