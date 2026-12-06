'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import {
  RefreshCw,
  CheckCircle2,
  WifiOff,
  X,
  Share,
  PlusSquare,
  Copy,
  Check,
  Compass,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  detectInstallPlatform,
  isIosSafariBrowser,
  isRunningStandalone,
  markIosInstallGuideDismissed,
  type BeforeInstallPromptEvent,
  type PwaPlatformHint,
} from '@/lib/pwa/helpers';

interface PwaContextValue {
  isStandalone: boolean;
  canInstall: boolean;
  hasNativeInstallPrompt: boolean;
  justInstalled: boolean;
  isOffline: boolean;
  updateAvailable: boolean;
  platformHint: PwaPlatformHint;
  isIosSafari: boolean;
  isIosInstallSheetOpen: boolean;
  openIosInstallSheet: () => void;
  closeIosInstallSheet: () => void;
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  refreshAppUpdate: () => void;
}

const PwaContext = createContext<PwaContextValue>({
  isStandalone: false,
  canInstall: false,
  hasNativeInstallPrompt: false,
  justInstalled: false,
  isOffline: false,
  updateAvailable: false,
  platformHint: 'unknown',
  isIosSafari: false,
  isIosInstallSheetOpen: false,
  openIosInstallSheet: () => {},
  closeIosInstallSheet: () => {},
  promptInstall: async () => 'unavailable',
  refreshAppUpdate: () => {},
});

export function usePwa() {
  return useContext(PwaContext);
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [justInstalled, setJustInstalled] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [platformHint, setPlatformHint] = useState<PwaPlatformHint>('unknown');
  const [isIosSafari, setIsIosSafari] = useState(false);
  const [isIosInstallSheetOpen, setIsIosInstallSheetOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const standalone = isRunningStandalone();
    const detectedPlatform = detectInstallPlatform();
    setIsStandalone(standalone);
    setPlatformHint(detectedPlatform);
    setIsIosSafari(detectedPlatform === 'ios' ? isIosSafariBrowser() : false);
    setIsOffline(navigator.onLine === false);

    // 1. Live standalone display-mode listener
    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const handleDisplayModeChange = () => {
      const standaloneNow = isRunningStandalone();
      setIsStandalone(standaloneNow);
      if (standaloneNow) {
        setDeferredPrompt(null);
        setIsIosInstallSheetOpen(false);
      }
    };
    mediaQuery?.addEventListener?.('change', handleDisplayModeChange);

    // 2. Capture native install prompt without auto-triggering (Android & Desktop Chrome/Edge)
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      if (!isRunningStandalone()) {
        setDeferredPrompt(e as BeforeInstallPromptEvent);
      }
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
      setIsIosInstallSheetOpen(false);
      setJustInstalled(true);
    };

    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // 3. Register lightweight production Service Worker safely after hydration
    let cancelled = false;
    const registerSw = async () => {
      if (!('serviceWorker' in navigator)) return;
      try {
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        if (cancelled) return;

        if (reg.waiting && navigator.serviceWorker.controller) {
          waitingWorkerRef.current = reg.waiting;
          setUpdateAvailable(true);
        }

        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (
              newWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              waitingWorkerRef.current = newWorker;
              setUpdateAvailable(true);
            }
          });
        });
      } catch {
        // Silent failure: SW unavailability must never degrade MarrowNode web features
      }
    };

    registerSw();

    return () => {
      cancelled = true;
      mediaQuery?.removeEventListener?.('change', handleDisplayModeChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!justInstalled) return;
    const timer = setTimeout(() => setJustInstalled(false), 5000);
    return () => clearTimeout(timer);
  }, [justInstalled]);

  const openIosInstallSheet = useCallback(() => {
    if (isRunningStandalone() || platformHint !== 'ios') return;
    setCopiedUrl(false);
    setIsIosInstallSheetOpen(true);
  }, [platformHint]);

  const closeIosInstallSheet = useCallback(() => {
    markIosInstallGuideDismissed();
    setIsIosInstallSheetOpen(false);
  }, []);

  const promptInstall = useCallback(async () => {
    if (isStandalone) return 'unavailable' as const;

    // iPhone / iPad does not expose beforeinstallprompt; open native-feeling Safari install guide
    if (platformHint === 'ios') {
      setCopiedUrl(false);
      setIsIosInstallSheetOpen(true);
      return 'accepted' as const;
    }

    if (!deferredPrompt) return 'unavailable' as const;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
        setJustInstalled(true);
      }
      return choice.outcome;
    } catch {
      return 'unavailable' as const;
    }
  }, [deferredPrompt, isStandalone, platformHint]);

  const refreshAppUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current;
    if (waiting) {
      let reloaded = false;
      navigator.serviceWorker?.addEventListener('controllerchange', () => {
        if (!reloaded) {
          reloaded = true;
          window.location.reload();
        }
      });
      waiting.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  }, []);

  const handleCopyCanonicalUrl = async () => {
    const targetUrl = 'https://www.marrownode.online';
    try {
      await navigator.clipboard?.writeText(targetUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      // Fallback silent
    }
  };

  const hasNativeInstallPrompt = Boolean(deferredPrompt) && !isStandalone;
  const canInstall = (hasNativeInstallPrompt || platformHint === 'ios') && !isStandalone;

  return (
    <PwaContext.Provider
      value={{
        isStandalone,
        canInstall,
        hasNativeInstallPrompt,
        justInstalled,
        isOffline,
        updateAvailable,
        platformHint,
        isIosSafari,
        isIosInstallSheetOpen,
        openIosInstallSheet,
        closeIosInstallSheet,
        promptInstall,
        refreshAppUpdate,
      }}
    >
      {children}

      {/* iPhone / iPad Safari Installation Guide (Bottom Sheet on mobile, modal on tablet) */}
      {isIosInstallSheetOpen && !isStandalone && platformHint === 'ios' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ios-install-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-charcoal/60 animate-in fade-in-0 duration-150 font-sans"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeIosInstallSheet();
          }}
        >
          <div className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-xl sm:rounded-lg bg-surface border-t sm:border border-border dark:bg-[#131815] dark:border-[#242D27] shadow-xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5 pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] space-y-4 animate-in slide-in-from-bottom-4 sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-200">
            {/* Sheet Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {/* Existing official MarrowNode Home Screen icon preview */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/icons/icon-192.png"
                  alt="MarrowNode app icon"
                  width={40}
                  height={40}
                  className="w-10 h-10 rounded-lg border border-border dark:border-[#2C3730] shrink-0 object-cover"
                />
                <div className="min-w-0">
                  <h2
                    id="ios-install-title"
                    className="text-sm sm:text-base font-semibold tracking-tight text-text-primary dark:text-[#EFF2EE] leading-snug"
                  >
                    Install MarrowNode
                  </h2>
                  <p className="text-xs text-text-muted mt-0.5 leading-snug">
                    Get faster access from your Home Screen.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={closeIosInstallSheet}
                aria-label="Close installation guide"
                className="p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-surface-muted dark:hover:text-white dark:hover:bg-[#1B231E] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Safari guidance when opened inside Chrome / Edge / Firefox / In-App Browser on iOS */}
            {!isIosSafari && (
              <div className="p-3 rounded-lg border border-[#EDE0C4] bg-[#FCF9F1] dark:bg-[#211C12] dark:border-[#483B22] space-y-2 text-xs">
                <div className="flex items-start gap-2 text-[#8C6115] dark:text-[#E8C178]">
                  <Compass className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="font-medium leading-snug">
                    For the best installation experience, open MarrowNode in Safari.
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pl-6">
                  <span className="text-[11px] font-mono text-text-muted truncate">
                    www.marrownode.online
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCanonicalUrl}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E2CFA3] bg-white dark:bg-[#171A15] dark:border-[#483B22] text-[11px] font-medium text-text-primary dark:text-[#EFF2EE] shrink-0"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="w-3 h-3 text-forest" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy link</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Clean 3-Step Safari Instructions */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-text-secondary dark:text-[#C1C9C3]">
                Install MarrowNode on your iPhone:
              </div>

              <div className="rounded-lg border border-border bg-surface-subtle/60 dark:bg-[#171E1A] dark:border-[#242D27] divide-y divide-border-subtle dark:divide-[#202823]">
                <div className="p-3 flex items-center gap-3">
                  <span className="w-6 h-6 rounded-md bg-surface border border-border dark:bg-[#131815] dark:border-[#2C3730] text-xs font-semibold text-text-primary dark:text-[#EFF2EE] flex items-center justify-center shrink-0 tabular-nums">
                    1
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-text-primary dark:text-[#EFF2EE]">
                      Tap the Share button in Safari
                    </div>
                    <div className="text-[11px] text-text-muted mt-0.5">
                      Located at the bottom bar (or top-right on iPad)
                    </div>
                  </div>
                  <div
                    aria-hidden="true"
                    className="w-8 h-8 rounded-md bg-surface border border-border dark:bg-[#131815] dark:border-[#2C3730] flex items-center justify-center text-[#007AFF] dark:text-[#4EA1FF] shrink-0"
                    title="Safari Share icon"
                  >
                    <Share className="w-4 h-4" />
                  </div>
                </div>

                <div className="p-3 flex items-center gap-3">
                  <span className="w-6 h-6 rounded-md bg-surface border border-border dark:bg-[#131815] dark:border-[#2C3730] text-xs font-semibold text-text-primary dark:text-[#EFF2EE] flex items-center justify-center shrink-0 tabular-nums">
                    2
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-text-primary dark:text-[#EFF2EE]">
                      Select &ldquo;Add to Home Screen&rdquo;
                    </div>
                    <div className="text-[11px] text-text-muted mt-0.5">
                      Scroll down the share sheet options if needed
                    </div>
                  </div>
                  <div
                    aria-hidden="true"
                    className="w-8 h-8 rounded-md bg-surface border border-border dark:bg-[#131815] dark:border-[#2C3730] flex items-center justify-center text-text-secondary dark:text-[#C1C9C3] shrink-0"
                  >
                    <PlusSquare className="w-4 h-4" />
                  </div>
                </div>

                <div className="p-3 flex items-center gap-3">
                  <span className="w-6 h-6 rounded-md bg-surface border border-border dark:bg-[#131815] dark:border-[#2C3730] text-xs font-semibold text-text-primary dark:text-[#EFF2EE] flex items-center justify-center shrink-0 tabular-nums">
                    3
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-text-primary dark:text-[#EFF2EE]">
                      Tap &ldquo;Add&rdquo;
                    </div>
                    <div className="text-[11px] text-text-muted mt-0.5">
                      MarrowNode opens directly from your Home Screen
                    </div>
                  </div>
                  <div
                    aria-hidden="true"
                    className="w-8 h-8 rounded-md bg-surface border border-border dark:bg-[#131815] dark:border-[#2C3730] flex items-center justify-center text-forest dark:text-[#7FB093] shrink-0"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                </div>
              </div>
            </div>

            {/* Footer Dismiss Action */}
            <div className="pt-1">
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={closeIosInstallSheet}
                className="w-full h-10 text-xs font-semibold"
              >
                Got it
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Non-intrusive Offline Status Pill (clears mobile nav + iPhone Home Indicator) */}
      {isOffline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:w-auto z-40 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-copper/50 bg-surface dark:bg-[#1A1512] text-xs shadow-lg font-sans"
        >
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="w-4 h-4 text-copper shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-text-primary dark:text-white">
                You&apos;re offline
              </div>
              <div className="text-[11px] text-text-muted">
                Reconnect to continue using MarrowNode.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Non-intrusive Installed Confirmation Pill */}
      {justInstalled && !isOffline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-4 right-4 z-40 flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-forest/40 bg-surface dark:bg-[#15221B] text-xs shadow-lg font-sans max-w-[calc(100vw-2rem)]"
        >
          <CheckCircle2 className="w-4 h-4 text-forest dark:text-[#6EE7B7] shrink-0" />
          <span className="font-medium text-text-primary dark:text-white">
            MarrowNode installed successfully.
          </span>
          <button
            type="button"
            onClick={() => setJustInstalled(false)}
            aria-label="Dismiss installed notification"
            className="p-0.5 text-text-muted hover:text-text-primary dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Safe Update Available Notification (user chooses when to refresh) */}
      {updateAvailable && !isOffline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-4 left-4 z-40 flex items-center gap-3 px-3.5 py-2.5 rounded-lg border border-border dark:border-[#324237] bg-surface dark:bg-[#17201B] text-xs shadow-lg font-sans max-w-[calc(100vw-2rem)]"
        >
          <span className="font-medium text-text-primary dark:text-white">
            A new version of MarrowNode is available.
          </span>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={refreshAppUpdate}
            className="gap-1 shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Refresh</span>
          </Button>
          <button
            type="button"
            onClick={() => setUpdateAvailable(false)}
            aria-label="Dismiss update notification"
            className="p-0.5 text-text-muted hover:text-text-primary dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </PwaContext.Provider>
  );
}
