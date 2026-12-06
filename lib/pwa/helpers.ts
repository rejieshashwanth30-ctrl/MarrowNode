export type PwaPlatformHint = 'ios' | 'android' | 'desktop' | 'unknown';
export type IosBrowserKind = 'safari' | 'chrome' | 'edge' | 'firefox' | 'in_app' | 'other';

export interface PlatformNavigatorOverride {
  userAgent?: string;
  platform?: string;
  uaDataPlatform?: string;
  maxTouchPoints?: number;
}

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

const IOS_INSTALL_DISMISSED_KEY = 'marrownode_ios_install_dismissed';

/**
 * Checks whether MarrowNode is currently running in an installed standalone PWA window.
 */
export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const standaloneQuery =
      typeof window.matchMedia === 'function' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: minimal-ui)').matches);
    const iosStandalone = Boolean((window.navigator as any)?.standalone === true);
    return Boolean(standaloneQuery || iosStandalone);
  } catch {
    return false;
  }
}

/**
 * Determines platform category reliably for showing accurate browser install instructions.
 * Supports optional navigator overrides for deterministic testing.
 */
export function detectInstallPlatform(override?: PlatformNavigatorOverride): PwaPlatformHint {
  try {
    const nav = typeof window !== 'undefined' ? (window.navigator as any) : null;
    if (!nav && !override) return 'unknown';

    const uaDataPlatform = String(
      override?.uaDataPlatform ?? nav?.userAgentData?.platform ?? ''
    ).toLowerCase();
    const legacyPlatform = String(override?.platform ?? nav?.platform ?? '').toLowerCase();
    const ua = String(override?.userAgent ?? nav?.userAgent ?? '').toLowerCase();
    const maxTouchPoints = Number(override?.maxTouchPoints ?? nav?.maxTouchPoints ?? 0);

    // Explicitly check iPhone / iPad / iPod / iPadOS desktop-mode (MacIntel + touch points)
    if (
      uaDataPlatform === 'ios' ||
      /iphone|ipad|ipod/.test(ua) ||
      (legacyPlatform === 'macintel' && maxTouchPoints > 1)
    ) {
      return 'ios';
    }
    if (uaDataPlatform === 'android' || /android/.test(ua)) {
      return 'android';
    }
    if (
      ['windows', 'macos', 'linux', 'chromeos'].includes(uaDataPlatform) ||
      /win|mac|linux|x11/.test(legacyPlatform) ||
      /windows nt|macintosh|linux x86_64|cros/.test(ua)
    ) {
      return 'desktop';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export function isIosDevice(override?: PlatformNavigatorOverride): boolean {
  return detectInstallPlatform(override) === 'ios';
}

/**
 * Detects which iOS browser is running so MarrowNode can display honest Safari guidance
 * when opened from Chrome/Edge/Firefox/in-app webviews on iPhone or iPad.
 */
export function detectIosBrowser(override?: PlatformNavigatorOverride): IosBrowserKind | null {
  if (!isIosDevice(override)) return null;
  try {
    const nav = typeof window !== 'undefined' ? (window.navigator as any) : null;
    const ua = String(override?.userAgent ?? nav?.userAgent ?? '').toLowerCase();

    if (/fbav|fban|instagram|line\/|whatsapp|linkedinapp|micromessenger|snapchat|twitter|gsa\//.test(ua)) {
      return 'in_app';
    }
    if (/crios\//.test(ua)) return 'chrome';
    if (/edgios\//.test(ua)) return 'edge';
    if (/fxios\//.test(ua)) return 'firefox';
    if (/opios\/|duckduckgo/.test(ua)) return 'other';
    if (/safari\//.test(ua) && /applewebkit\//.test(ua)) return 'safari';
    return 'other';
  } catch {
    return 'other';
  }
}

export function isIosSafariBrowser(override?: PlatformNavigatorOverride): boolean {
  return detectIosBrowser(override) === 'safari';
}

export function hasDismissedIosInstallGuide(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage?.getItem(IOS_INSTALL_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markIosInstallGuideDismissed(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(IOS_INSTALL_DISMISSED_KEY, '1');
  } catch {
    // ignore storage restriction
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
