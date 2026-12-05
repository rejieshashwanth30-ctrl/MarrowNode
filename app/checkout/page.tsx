'use client';

import React from 'react';
import Link from 'next/link';
import { MarrowNodeLogo } from '@/components/MarrowNodeLogo';
import { RazorpayCheckoutPanel } from '@/components/RazorpayCheckoutPanel';
import { Button } from '@/components/ui/Button';
import { useTheme } from '@/components/ThemeProvider';
import { ArrowLeft, LayoutDashboard, Sun, Moon } from 'lucide-react';

export default function CheckoutPage() {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <div className="min-h-screen bg-ivory dark:bg-[#0E1310] text-text-primary flex flex-col font-sans">
      <header className="border-b border-border bg-surface/90 backdrop-blur-md sticky top-0 z-40 dark:bg-[#131915]/95 dark:border-border-dark">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/" aria-label="MarrowNode home">
              <MarrowNodeLogo variant="full" size="sm" />
            </Link>
            <span className="hidden sm:inline text-xs text-text-muted border-l border-border dark:border-[#2C3930] pl-3">
              Plans &amp; Checkout
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              className="p-2 text-text-muted hover:text-text-primary rounded transition-colors dark:text-[#C6CDC7] dark:hover:text-white"
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
            <Link href="/">
              <Button variant="secondary" size="sm" className="gap-1.5 text-xs h-8">
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Home</span>
              </Button>
            </Link>
            <Link href="/dashboard">
              <Button variant="primary" size="sm" className="gap-1.5 text-xs h-8">
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>Dashboard</span>
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <RazorpayCheckoutPanel />
      </main>
    </div>
  );
}
