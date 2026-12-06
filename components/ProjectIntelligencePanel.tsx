'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Search, Terminal, ShieldCheck, FileCode, Loader2, AlertCircle, RotateCcw } from 'lucide-react';

interface ProjectIntelligencePanelProps {
  projectId?: string;
  hasAnalyzedProject?: boolean;
  onSelectEvidence?: (evidenceLabel: string) => void;
  onConnectRepo?: () => void;
}

export function ProjectIntelligencePanel({
  projectId,
  hasAnalyzedProject = false,
  onSelectEvidence,
  onConnectRepo,
}: ProjectIntelligencePanelProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any | null>(null);

  React.useEffect(() => {
    setQuery('');
    setResult(null);
    setLoading(false);
  }, [projectId]);

  const handleSubmit = async (e?: React.FormEvent, customQuery?: string) => {
    if (e) e.preventDefault();
    const q = (customQuery || query).trim();
    if (!q || !projectId || loading) return;

    setLoading(true);
    setResult(null);

    const executeFetch = async (retryCount = 0): Promise<Response> => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 45000); // 45s bounded timeout
      try {
        const res = await fetch(`/api/projects/${projectId}/ask`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        return res;
      } catch (fetchErr: any) {
        clearTimeout(timeoutId);
        if (
          retryCount === 0 &&
          (fetchErr.name === 'TypeError' ||
            fetchErr.message?.toLowerCase().includes('failed to fetch') ||
            fetchErr.message?.toLowerCase().includes('network'))
        ) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          return executeFetch(1);
        }
        throw fetchErr;
      }
    };

    try {
      const res = await executeFetch();

      let data: any = null;
      try {
        data = await res.json();
      } catch {
        // Non-JSON response
      }

      if (res.ok && data?.result) {
        setResult(data.result);
      } else {
        let errorMsg = data?.error;
        if (!errorMsg) {
          if (res.status === 401) {
            errorMsg = 'GitHub or MarrowNode authentication expired. Please sign in or reconnect.';
          } else if (res.status === 404) {
            errorMsg = 'Project snapshot not found. Please select or analyze a repository first.';
          } else if (res.status === 504 || res.status === 408) {
            errorMsg = 'Request timed out while analyzing repository evidence. Please try again.';
          } else {
            errorMsg = `Server error (${res.status}). Please try again.`;
          }
        }
        setResult({
          fact: null,
          inference: null,
          unknown: errorMsg,
          citations: [],
          isError: true,
          failedQuery: q,
        });
      }
    } catch (err: any) {
      const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const isTimeout = err?.name === 'AbortError' || err?.message?.includes('aborted');
      const errorMsg = isOffline
        ? 'No internet connection detected. Please check your network and try again.'
        : isTimeout
        ? 'Request timed out after 45 seconds while analyzing repository evidence. Please tap Retry.'
        : 'Unable to reach MarrowNode right now. Please check your connection and try again.';

      setResult({
        fact: null,
        inference: null,
        unknown: errorMsg,
        citations: [],
        isError: true,
        failedQuery: q,
      });
    } finally {
      setLoading(false);
    }
  };

  if (!hasAnalyzedProject) {
    return (
      <Card className="overflow-hidden font-sans">
        <CardHeader className="bg-surface-subtle/60 dark:bg-[#161C18]">
          <div className="flex items-center justify-between w-full">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-forest dark:text-[#7FB093]" />
              <CardTitle>Ask MarrowNode</CardTitle>
            </div>
            <span className="text-xs text-text-muted flex items-center gap-1.5 font-sans">
              <ShieldCheck className="w-3.5 h-3.5 text-forest dark:text-[#7FB093]" />
              Based on your project
            </span>
          </div>
        </CardHeader>

        <CardContent className="p-6 sm:p-8 text-center space-y-3 font-sans">
          <div className="w-9 h-9 rounded-md bg-surface-subtle border border-border flex items-center justify-center text-forest mx-auto dark:bg-[#18201B] dark:border-[#2A352E] dark:text-[#7FB093]">
            <Terminal className="w-4 h-4" />
          </div>
          <div className="space-y-1 max-w-sm mx-auto">
            <h3 className="text-sm font-semibold text-text-primary dark:text-[#EFF2EE]">
              Connect a repository to ask questions about your project
            </h3>
            <p className="text-xs text-text-muted leading-relaxed">
              Ask questions about your project using the files, packages, structure, and development history MarrowNode analyzed.
            </p>
          </div>
          <div className="pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={onConnectRepo}
              className="text-xs font-sans font-medium"
            >
              Choose repository
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden font-sans">
      <CardHeader className="bg-surface-subtle/60 dark:bg-[#161C18]">
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2 min-w-0">
            <Terminal className="w-4 h-4 text-forest dark:text-[#7FB093] shrink-0" />
            <CardTitle>Ask MarrowNode</CardTitle>
          </div>
          <span className="text-xs text-text-muted flex items-center gap-1.5 font-sans">
            <ShieldCheck className="w-3.5 h-3.5 text-forest dark:text-[#7FB093] shrink-0" />
            <span>Answer based on analyzed project data</span>
          </span>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-5 space-y-3.5">
        <form onSubmit={handleSubmit}>
          <div className="flex flex-row items-center gap-2">
            <div className="relative flex-1 min-w-0 flex items-center">
              <Search className="w-4 h-4 text-text-muted absolute left-3 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                disabled={loading}
                aria-label="Ask anything about this project"
                placeholder="Ask about your project… (e.g. How does login work?)"
                className="w-full h-10 sm:h-11 pl-9 pr-3.5 bg-surface border border-border rounded-md text-base sm:text-[13px] font-sans text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest transition-colors duration-150 dark:bg-[#161C18] dark:border-[#2A352E] dark:text-[#EFF2EE] dark:placeholder:text-[#7F8A82]"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={!query.trim() || loading}
              className="h-10 sm:h-11 px-4 sm:px-5 rounded-md text-xs sm:text-[13px] font-sans font-medium shrink-0 min-w-[72px] sm:min-w-[84px]"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Ask</span>}
            </Button>
          </div>
        </form>

        {result && (
          <div className={`p-4 rounded-lg border space-y-3 text-xs sm:text-[13px] leading-relaxed font-sans animate-in fade-in-50 min-w-0 break-words ${
            result.isError 
              ? 'bg-[#FAF1EC] border-[#E7C9BA] dark:bg-[#1E1613] dark:border-[#4C3427]' 
              : 'bg-surface-subtle/60 dark:bg-[#111613] border-border dark:border-[#242D27]'
          }`}>
            {result.isError && (
              <div className="flex items-center gap-2 text-copper dark:text-[#E29A75] font-semibold text-xs">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="uppercase tracking-wider text-[10px]">Unable to reach MarrowNode</span>
              </div>
            )}

            {result.fact && (
              <div className="p-3 rounded-md bg-surface border border-border border-l-2 border-l-forest dark:bg-[#151B17] dark:border-[#242D27] dark:border-l-[#5F8B72] space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-forest dark:text-[#7FB093] block">
                  CONFIRMED FROM YOUR PROJECT
                </span>
                <span className="text-text-primary dark:text-[#EFF2EE] whitespace-pre-line break-words block">{result.fact}</span>
              </div>
            )}

            {result.inference && (
              <div className="p-3 rounded-md bg-surface border border-border border-l-2 border-l-copper dark:bg-[#151B17] dark:border-[#242D27] dark:border-l-[#C87B54] space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-copper dark:text-[#D58C66] block">
                  BASED ON PROJECT STRUCTURE
                </span>
                <span className="text-text-primary dark:text-[#EFF2EE] break-words block">{result.inference}</span>
              </div>
            )}

            {result.unknown && (
              <div className={`p-3 rounded-md border space-y-1 ${
                result.isError 
                  ? 'bg-transparent border-transparent text-text-primary dark:text-[#EFF2EE] p-0' 
                  : 'bg-surface border-border dark:bg-[#151B17] dark:border-[#242D27] text-text-secondary dark:text-[#B9C2BC]'
              }`}>
                {!result.isError && (
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-text-muted block">
                    NOT FOUND IN THE PROJECT
                  </span>
                )}
                <span className="break-words block">{result.unknown}</span>
              </div>
            )}

            {result.isError && result.failedQuery && (
              <div className="pt-1 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSubmit(undefined, result.failedQuery)}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-surface hover:bg-surface-subtle border border-border dark:bg-[#1E2721] dark:border-[#324237] text-text-primary dark:text-[#EEF2ED] transition-colors cursor-pointer active:scale-95"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-forest dark:text-[#9AC6A7]" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            {result.citations && result.citations.length > 0 && (
              <div className="pt-2 border-t border-border dark:border-[#2C3930] flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] uppercase font-semibold text-text-muted">Found in:</span>
                {result.citations.map((c: any, i: number) => (
                  <span
                    key={i}
                    onClick={() => onSelectEvidence && onSelectEvidence(c.path)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono bg-surface border border-border dark:bg-[#1E2721] dark:border-[#324237] text-forest dark:text-[#9AC6A7] cursor-pointer hover:underline max-w-full break-all"
                  >
                    <FileCode className="w-3 h-3 shrink-0" />
                    <span className="truncate">{c.label}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
