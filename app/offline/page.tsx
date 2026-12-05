'use client';

import React from 'react';
import { MarrowNodeLogo } from '@/components/MarrowNodeLogo';
import { Button } from '@/components/ui/Button';
import { WifiOff, RefreshCw } from 'lucide-react';

export default function OfflinePage() {
  return (
    <div className="min-h-screen bg-ivory dark:bg-[#0E1310] text-text-primary dark:text-[#F2F3EE] flex items-center justify-center p-4 font-sans">
      <div className="w-full max-w-md rounded-lg border border-border dark:border-[#28352D] bg-surface dark:bg-[#151C17] p-6 sm:p-8 text-center space-y-5 shadow-subtle">
        <div className="flex justify-center">
          <MarrowNodeLogo variant="full" size="md" />
        </div>

        <div className="w-11 h-11 rounded-full bg-surface-muted dark:bg-[#1F2822] border border-border dark:border-[#2F3D34] flex items-center justify-center mx-auto text-text-secondary dark:text-[#C6CDC7]">
          <WifiOff className="w-5 h-5" />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-lg font-semibold text-text-primary dark:text-white">
            You&apos;re offline
          </h1>
          <p className="text-xs text-text-muted leading-relaxed">
            Reconnect to continue using MarrowNode. Authentication, project intelligence, GitHub sync, and MCP queries require an active network connection.
          </p>
        </div>

        <Button
          type="button"
          variant="primary"
          size="md"
          onClick={() => window.location.reload()}
          className="gap-1.5 w-full sm:w-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry connection</span>
        </Button>
      </div>
    </div>
  );
}
