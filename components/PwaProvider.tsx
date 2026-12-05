'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { RefreshCw, CheckCircle2, WifiOff, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  detectInstallPlatform,
  isRunningStandalone,
  type BeforeInstallPromptEvent,
  type PwaPlatformHint,
} from '@/lib/pwa/helpers';

interface PwaContextValue {
  isStandalone: boolean;
  canInstall: boolean;
  justInstalled: boolean;
  isOffline: boolean;
  updateAvailable: boolean;
  platformHint: PwaPlatformHint;
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  refreshAppUpdate: () => void;
}

const PwaContext = createContext<PwaContextValue>({
  isStandalone: false,
  canInstall: false,
  justInstalled: false,
  isOffline: false,
  updateAvailable: false,
  platformHint: 'unknown',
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
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    setIsStandalone(isRunningStandalone());
    setPlatformHint(detectInstallPlatform());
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
      }
    };
    mediaQuery?.addEventListener?.('change', handleDisplayModeChange);

    // 2. Capture native install prompt without auto-triggering
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      if (!isRunningStandalone()) {
        setDeferredPrompt(e as BeforeInstallPromptEvent);
      }
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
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

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt || isStandalone) return 'unavailable' as const;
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
  }, [deferredPrompt, isStandalone]);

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

  const canInstall = Boolean(deferredPrompt) && !isStandalone;

  return (
    <PwaContext.Provider
      value={{
        isStandalone,
        canInstall,
        justInstalled,
        isOffline,
        updateAvailable,
        platformHint,
        promptInstall,
        refreshAppUpdate,
      }}
    >
      {children}

      {/* Non-intrusive Offline Status Pill */}
      {isOffline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:w-auto z-50 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-copper/50 bg-surface dark:bg-[#1A1512] text-xs shadow-lg font-sans"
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
          className="fixed bottom-4 right-4 z-50 flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-forest/40 bg-surface dark:bg-[#15221B] text-xs shadow-lg font-sans max-w-[calc(100vw-2rem)]"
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
          className="fixed bottom-4 left-4 z-50 flex items-center gap-3 px-3.5 py-2.5 rounded-lg border border-border dark:border-[#324237] bg-surface dark:bg-[#17201B] text-xs shadow-lg font-sans max-w-[calc(100vw-2rem)]"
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
