'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  Terminal,
  ShieldCheck,
  HelpCircle,
  Search,
  Send,
  FileCode,
  CheckCircle2,
  AlertCircle,
  GitCommit,
  ExternalLink,
  Loader2,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';

interface AskProjectInterfaceProps {
  projectId?: string;
  initialQuery?: string;
  hasAnalyzedProject?: boolean;
  hasProject?: boolean;
  isAnalyzing?: boolean;
  onInspectFile?: (filePath: string) => void;
  onConnectRepo?: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  fact?: string | null;
  inference?: string | null;
  unknown?: string | null;
  citations?: Array<{ path: string; label: string; type: string }>;
  confidence?: 'High' | 'Medium' | 'Low';
  timestamp: string;
  isError?: boolean;
  canRetry?: boolean;
  failedQuery?: string;
}

const SUGGESTED_QUERIES = [
  'How does login and authentication work?',
  'What database does this project use?',
  'What external packages does this project use?',
  'What changed recently in this project?',
];

export function AskProjectInterface({
  projectId,
  initialQuery,
  hasAnalyzedProject = false,
  hasProject = false,
  isAnalyzing = false,
  onInspectFile,
  onConnectRepo,
}: AskProjectInterfaceProps) {
  const [query, setQuery] = useState(initialQuery || '');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
    }
  }, [initialQuery]);

  // Auto-resize textarea to fit content comfortably without horizontal overflow
  React.useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      const scrollHeight = textareaRef.current.scrollHeight;
      textareaRef.current.style.height = `${Math.min(120, Math.max(48, scrollHeight))}px`;
    }
  }, [query]);

  // Reset conversation state cleanly when switching projects or logging out
  React.useEffect(() => {
    setMessages([]);
    setQuery('');
    setLoading(false);
  }, [projectId]);

  const handleAsk = async (questionToAsk?: string) => {
    const q = (questionToAsk || query).trim();
    if (!q || !projectId || loading) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: q,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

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
        // Fast single retry on transient mobile network drops (e.g. mobile Safari connection dropped on tab wakeup)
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
        // Body was non-JSON (e.g. gateway timeout HTML)
      }

      if (!res.ok) {
        let errorMsg = data?.error;
        if (!errorMsg) {
          if (res.status === 401) {
            errorMsg = 'GitHub or MarrowNode authentication expired. Please sign in or reconnect GitHub.';
          } else if (res.status === 404) {
            errorMsg = 'Project analysis not found. Please select or analyze a repository first.';
          } else if (res.status === 504 || res.status === 408) {
            errorMsg = 'Request timed out while analyzing repository evidence. Please tap Retry.';
          } else {
            errorMsg = `Server error (${res.status}). Please tap Retry to try again.`;
          }
        }

        setMessages((prev) => [
          ...prev,
          {
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            content: errorMsg,
            isError: true,
            canRetry: true,
            failedQuery: q,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
      } else {
        const r = data.result;
        setMessages((prev) => [
          ...prev,
          {
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            content: r.answer,
            fact: r.fact,
            inference: r.inference,
            unknown: r.unknown,
            citations: r.citations,
            confidence: r.confidence,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        // Only clear user query on successful answer retrieval
        setQuery('');
      }
    } catch (err: any) {
      const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const isTimeout = err?.name === 'AbortError' || err?.message?.includes('aborted');
      const errorMsg = isOffline
        ? 'No internet connection detected. Please check your network and tap Retry.'
        : isTimeout
        ? 'Request timed out after 45 seconds while analyzing repository evidence. Please tap Retry.'
        : 'Unable to reach MarrowNode right now. Please check your connection or tap Retry.';

      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          content: errorMsg,
          isError: true,
          canRetry: true,
          failedQuery: q,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleAsk();
    }
  };

  if (isAnalyzing) {
    return (
      <Card className="h-full flex flex-col overflow-hidden font-sans">
        <CardHeader className="bg-surface-subtle/60 dark:bg-[#161C18]">
          <div className="flex items-center justify-between w-full">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-forest dark:text-[#7FB093]" />
              <CardTitle>Ask MarrowNode</CardTitle>
            </div>
            <Badge variant="neutral" size="xs" className="font-sans font-medium">
              Based on your project
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-8 sm:p-12 flex-1 flex flex-col items-center justify-center text-center space-y-4 min-h-[420px] bg-surface-subtle/30 dark:bg-[#101512]">
          <div className="w-10 h-10 rounded-md bg-surface border border-border flex items-center justify-center text-forest dark:bg-[#18201B] dark:border-[#2A352E] dark:text-[#7FB093]">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
          <div className="space-y-1.5 max-w-md">
            <h3 className="text-sm sm:text-base font-semibold text-text-primary dark:text-[#EFF2EE]">
              Reading your project…
            </h3>
            <p className="text-xs text-text-muted leading-relaxed">
              MarrowNode is analyzing your files, packages, and history. You can ask questions as soon as this finishes.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!hasAnalyzedProject) {
    return (
      <Card className="h-full flex flex-col overflow-hidden font-sans">
        <CardHeader className="bg-surface-subtle/60 dark:bg-[#161C18]">
          <div className="flex items-center justify-between w-full">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-forest dark:text-[#7FB093]" />
              <CardTitle>Ask MarrowNode</CardTitle>
            </div>
            <Badge variant="neutral" size="xs" className="font-sans font-medium">
              Based on your project
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-8 sm:p-12 flex-1 flex flex-col items-center justify-center text-center space-y-4 min-h-[420px] bg-surface-subtle/30 dark:bg-[#101512]">
          <div className="w-10 h-10 rounded-md bg-surface border border-border flex items-center justify-center text-forest dark:bg-[#18201B] dark:border-[#2A352E] dark:text-[#7FB093]">
            <HelpCircle className="w-5 h-5" />
          </div>
          <div className="space-y-1.5 max-w-md">
            <h3 className="text-base sm:text-lg font-bold text-text-primary dark:text-white">
              {hasProject
                ? 'Analyze your project to start asking questions.'
                : 'Choose a repository to ask questions about your project.'}
            </h3>
            <p className="text-xs sm:text-sm text-text-muted leading-relaxed">
              Ask questions about your project using the files, packages, structure, and development history MarrowNode analyzed.
            </p>
          </div>

          {!hasProject && (
            <div className="w-full max-w-sm pt-2">
              <Button
                variant="primary"
                size="md"
                onClick={onConnectRepo}
                className="w-full text-xs font-sans font-medium"
              >
                Choose repository
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="h-full flex flex-col overflow-hidden font-sans">
      <CardHeader className="bg-surface-subtle/60 dark:bg-[#161C18]">
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2 min-w-0">
            <Terminal className="w-4 h-4 text-forest dark:text-[#7FB093] shrink-0" />
            <CardTitle>Ask MarrowNode</CardTitle>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-text-muted font-sans hidden sm:inline">
              Answer based on analyzed project data
            </span>
            <Badge variant="success" size="xs" className="font-sans font-medium">
              Based on your project
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-5 flex-1 flex flex-col justify-between min-h-[340px] sm:min-h-[460px]">
        {/* Messages Scroll Area */}
        <div className="flex-1 overflow-y-auto space-y-4 mb-4 pr-0.5 min-w-0">
          {messages.length === 0 ? (
            <div className="py-4 sm:py-8 text-center space-y-4 max-w-xl mx-auto">
              <div className="w-10 h-10 rounded-md bg-surface-subtle border border-border flex items-center justify-center text-forest mx-auto dark:bg-[#18201B] dark:border-[#2A352E] dark:text-[#7FB093]">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm sm:text-base font-semibold text-text-primary dark:text-[#EFF2EE]">
                  Ask questions about your project
                </h4>
                <p className="text-xs text-text-muted leading-relaxed max-w-sm mx-auto">
                  Ask about files, packages, structure, or history. Answers cite verified files in your codebase.
                </p>
              </div>

              {/* Suggested Questions */}
              <div className="pt-2 text-left space-y-2 max-w-xl mx-auto w-full">
                <div className="text-[11px] font-medium text-text-muted px-0.5">
                  Example queries
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {SUGGESTED_QUERIES.map((sq) => (
                    <button
                      key={sq}
                      type="button"
                      onClick={() => handleAsk(sq)}
                      className="w-full min-h-[42px] h-auto px-3.5 py-2.5 text-left text-xs leading-snug rounded-md border border-border bg-surface hover:bg-surface-subtle hover:border-border-strong text-text-primary dark:bg-[#171E1A] dark:border-[#2A352E] dark:text-[#EFF2EE] dark:hover:bg-[#1D2620] transition-colors duration-150 font-medium flex items-center justify-between group cursor-pointer"
                    >
                      <span className="truncate pr-2">{sq}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-text-muted group-hover:text-text-primary transition-colors shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col min-w-0 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div className="text-[11px] text-text-muted mb-1 px-0.5">
                  {msg.role === 'user' ? 'You' : 'MarrowNode'} · {msg.timestamp}
                </div>

                {msg.role === 'user' ? (
                  <div className="max-w-[90%] sm:max-w-xl px-3.5 py-2.5 rounded-lg bg-charcoal text-white dark:bg-[#2A5940] text-xs sm:text-[13px] leading-relaxed font-sans break-words">
                    {msg.content}
                  </div>
                ) : msg.isError ? (
                  /* Error Card */
                  <div className="max-w-full sm:max-w-2xl w-full p-4 rounded-lg bg-[#FAF1EC] dark:bg-[#1E1613] border border-[#E7C9BA] dark:border-[#4C3427] space-y-2.5 text-xs sm:text-[13px] leading-relaxed font-sans min-w-0 break-words">
                    <div className="flex items-center gap-2 text-copper dark:text-[#E29A75] font-semibold text-xs">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span className="uppercase tracking-wider text-[10px]">Unable to reach MarrowNode</span>
                    </div>
                    <div className="text-text-primary dark:text-[#EFF2EE] leading-relaxed">
                      {msg.content}
                    </div>
                    {msg.canRetry && msg.failedQuery && (
                      <div className="pt-1 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAsk(msg.failedQuery)}
                          disabled={loading}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-surface hover:bg-surface-subtle border border-border dark:bg-[#19211C] dark:border-[#2C3730] text-text-primary dark:text-[#EFF2EE] transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-forest dark:text-[#7FB093]" />
                          <span>Retry</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  /* Grounded Answer Panel */
                  <div className="max-w-full sm:max-w-2xl w-full p-4 rounded-lg bg-surface-subtle/60 dark:bg-[#161C18] border border-border dark:border-[#252E28] space-y-3 text-xs sm:text-[13px] leading-relaxed font-sans min-w-0 break-words">
                    {msg.fact && (
                      <div className="p-3 rounded-md bg-surface border border-border border-l-2 border-l-forest dark:bg-[#131815] dark:border-[#242D27] dark:border-l-[#5F8B72] text-text-primary dark:text-[#EFF2EE] space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-forest dark:text-[#7FB093]">
                          CONFIRMED FROM YOUR PROJECT
                        </div>
                        <div className="whitespace-pre-line break-words leading-relaxed">{msg.fact}</div>
                      </div>
                    )}

                    {msg.inference && (
                      <div className="p-3 rounded-md bg-surface border border-border border-l-2 border-l-copper dark:bg-[#131815] dark:border-[#242D27] dark:border-l-[#C87B54] text-text-primary dark:text-[#EFF2EE] space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-copper dark:text-[#D58C66]">
                          BASED ON PROJECT STRUCTURE
                        </div>
                        <div className="break-words leading-relaxed">{msg.inference}</div>
                      </div>
                    )}

                    {msg.unknown && (
                      <div className="p-3 rounded-md bg-surface border border-border dark:bg-[#131815] dark:border-[#242D27] text-text-secondary dark:text-[#B9C2BC] space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                          NOT FOUND IN THE PROJECT
                        </div>
                        <div className="break-words leading-relaxed">{msg.unknown}</div>
                      </div>
                    )}

                    {/* Fallback plain content if no structured sections */}
                    {!msg.fact && !msg.inference && !msg.unknown && (
                      <div className="text-text-primary dark:text-[#F2F4F0] break-words leading-relaxed">{msg.content}</div>
                    )}

                    {/* Citations */}
                    {msg.citations && msg.citations.length > 0 && (
                      <div className="pt-2 border-t border-border dark:border-[#2C3930] space-y-1.5">
                        <div className="text-[10px] uppercase font-semibold text-text-muted">
                          Found in ({msg.citations.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.citations.map((c, i) => (
                            <span
                              key={i}
                              onClick={() => onInspectFile && onInspectFile(c.path)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono bg-surface border border-border dark:bg-[#1E2721] dark:border-[#324237] text-forest dark:text-[#9AC6A7] cursor-pointer hover:underline max-w-full break-all"
                            >
                              <FileCode className="w-3 h-3 shrink-0" />
                              <span className="truncate">{c.label}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}

          {loading && (
            <div className="flex items-center gap-2.5 text-xs text-text-muted p-3 rounded-xl bg-surface-subtle dark:bg-[#1A221D] border border-border dark:border-[#324237]">
              <Loader2 className="w-4 h-4 text-forest dark:text-[#9AC6A7] animate-spin shrink-0" />
              <span>Thinking… searching your project evidence</span>
            </div>
          )}
        </div>

        {/* Input Bar */}
        <div className="border-t border-border-subtle pt-3 pb-1 sm:pt-4 sm:pb-0 dark:border-[#212A24]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAsk();
            }}
            className="flex flex-row items-end gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <textarea
                ref={textareaRef}
                rows={1}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask about files, packages, or history…"
                aria-label="Ask a question about your project"
                disabled={loading}
                className="w-full min-h-[44px] max-h-[120px] py-2.5 px-3.5 rounded-md text-base sm:text-[13px] font-sans bg-surface border border-border text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest dark:bg-[#161C18] dark:border-[#2A352E] dark:text-[#EFF2EE] dark:placeholder:text-[#7F8A82] transition-colors duration-150 resize-none leading-relaxed"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={!query.trim() || loading}
              className="h-[44px] px-4 sm:px-5 rounded-md text-xs sm:text-[13px] font-sans font-medium gap-1.5 shrink-0 min-w-[72px] sm:min-w-[84px]"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <>
                  <Send className="w-4 h-4 shrink-0" />
                  <span>Ask</span>
                </>
              )}
            </Button>
          </form>
        </div>
      </CardContent>
    </Card>
  );
}
