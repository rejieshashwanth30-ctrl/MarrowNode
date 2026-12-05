'use client';

import React from 'react';
import Link from 'next/link';
import { MarrowNodeLogo } from '@/components/MarrowNodeLogo';
import { RazorpayCheckoutPanel } from '@/components/RazorpayCheckoutPanel';
import { Button } from '@/components/ui/Button';
import { useTheme } from '@/components/ThemeProvider';
import { ArrowLeft, LayoutDashboard, Sun, Moon, ShieldCheck } from 'lucide-react';

export default function CheckoutPage() {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <div className="min-h-screen bg-ivory dark:bg-[#0B100D] text-text-primary flex flex-col font-sans overflow-x-hidden">
      {/* Sticky SaaS Top Navigation */}
      <header className="border-b border-border/80 bg-surface/85 backdrop-blur-md sticky top-0 z-40 dark:bg-[#111713]/90 dark:border-[#243028]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link href="/" aria-label="MarrowNode home" className="shrink-0">
              <MarrowNodeLogo variant="full" size="sm" />
            </Link>
            <span className="hidden sm:inline-flex items-center text-xs font-medium text-text-muted border-l border-border dark:border-[#26322A] pl-2.5 truncate">
              Pricing, Subscriptions &amp; Lifetime Deal
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              className="p-2 text-text-muted hover:text-text-primary rounded-md hover:bg-surface-muted transition-colors dark:text-[#B4BEB7] dark:hover:text-white dark:hover:bg-[#1B241E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest"
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`}
              title={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            <Link href="/">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs h-8 px-2.5 sm:px-3 transition-transform active:scale-[0.98]"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden min-[380px]:inline">Home</span>
              </Button>
            </Link>

            <Link href="/dashboard">
              <Button
                variant="primary"
                size="sm"
                className="gap-1.5 text-xs h-8 px-2.5 sm:px-3.5 transition-transform active:scale-[0.98]"
              >
                <LayoutDashboard className="w-3.5 h-3.5 shrink-0" />
                <span>Dashboard</span>
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3.5 sm:px-6 py-6 sm:py-10 space-y-6 sm:space-y-8">
        <div className="space-y-2.5 max-w-3xl">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface border border-border text-[11px] font-medium text-text-secondary shadow-xs dark:bg-[#141D17] dark:border-[#2A372E] dark:text-[#9AC6A7]">
            <ShieldCheck className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
            <span>Flexible Monthly Plans &amp; Founder Lifetime Deal</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-text-primary dark:text-white leading-tight">
            Plans &amp; Repository Entitlements
          </h1>
          <p className="text-xs sm:text-sm text-text-secondary dark:text-[#A8B3AC] leading-relaxed">
            Start free with 1 active repository, scale flexibly with Starter (₹90/mo) or Pro (₹279/mo), or lock in up to 5 lifetime repositories once for ₹999.
          </p>
        </div>

        <RazorpayCheckoutPanel />
      </main>
    </div>
  );
}
