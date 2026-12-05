'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Script from 'next/script';
import Link from 'next/link';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import type { EntitlementSummary, RepositorySlotInfo } from '@/lib/payments/entitlements';
import {
  CreditCard,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  Receipt,
  Sparkles,
  Lock,
  Unlock,
  Crown,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  Zap,
  Infinity as InfinityIcon,
  Server,
  Layers,
} from 'lucide-react';

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckoutInstance;
  }
}

interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayFailureResponse {
  error?: {
    code?: string;
    description?: string;
    source?: string;
    step?: string;
    reason?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: RazorpaySuccessResponse) => void | Promise<void>;
  prefill?: {
    name?: string;
    email?: string;
  };
  notes?: Record<string, string>;
  theme?: {
    color?: string;
  };
  modal?: {
    ondismiss?: () => void;
    escape?: boolean;
    confirm_close?: boolean;
  };
}

interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: 'payment.failed', callback: (response: RazorpayFailureResponse) => void) => void;
}

interface PaymentHistoryItem {
  id: string;
  orderId: string;
  receipt: string;
  amount: number;
  currency: string;
  planId?: string | null;
  planName?: string | null;
  status: string;
  verificationStatus?: string | null;
  razorpayPaymentId?: string | null;
  failureReason?: string | null;
  paidAt?: string | null;
  createdAt: string;
}

interface RazorpayCheckoutPanelProps {
  customerName?: string | null;
  customerEmail?: string | null;
  showHistory?: boolean;
  compact?: boolean;
  initialEntitlement?: EntitlementSummary | null;
  onEntitlementUpdated?: (
    entitlement: EntitlementSummary,
    slots?: RepositorySlotInfo[] | null
  ) => void;
}

const PREMIUM_PRICE_PAISE = 9000; // INR 90 one-time
const MIN_AMOUNT_PAISE = 100; // INR 1.00 minimum

function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

async function ensureRazorpayScriptLoaded(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof window.Razorpay === 'function') return true;

  const existing = document.querySelector<HTMLScriptElement>(
    'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
  );

  if (existing) {
    return new Promise((resolve) => {
      if (typeof window.Razorpay === 'function') {
        resolve(true);
        return;
      }
      const onLoad = () => resolve(typeof window.Razorpay === 'function');
      const onError = () => resolve(false);
      existing.addEventListener('load', onLoad, { once: true });
      existing.addEventListener('error', onError, { once: true });
      setTimeout(() => resolve(typeof window.Razorpay === 'function'), 4000);
    });
  }

  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(typeof window.Razorpay === 'function');
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function RazorpayCheckoutPanel({
  customerName,
  customerEmail,
  showHistory = false,
  compact = false,
  initialEntitlement = null,
  onEntitlementUpdated,
}: RazorpayCheckoutPanelProps) {
  const [entitlement, setEntitlement] = useState<EntitlementSummary | null>(initialEntitlement);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [scriptReady, setScriptReady] = useState(false);

  // Checkout state
  const [isProcessing, setIsProcessing] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [authRequiredError, setAuthRequiredError] = useState(false);

  const [verifiedPayment, setVerifiedPayment] = useState<{
    orderId: string;
    paymentId: string;
    amountPaise: number;
    currency: string;
    planLabel: string;
    premiumUnlocked: boolean;
  } | null>(null);

  // Preserved ₹10 Test / Custom Payment controls
  const [showTestPayment, setShowTestPayment] = useState(false);
  const [customInrInput, setCustomInrInput] = useState<string>('10');

  const [history, setHistory] = useState<PaymentHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  useEffect(() => {
    if (initialEntitlement) {
      setEntitlement(initialEntitlement);
    }
  }, [initialEntitlement]);

  const loadAccountAndHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/payments', { cache: 'no-store' });
      if (res.status === 401) {
        setIsAuthenticated(false);
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      setIsAuthenticated(true);
      if (data?.entitlement) {
        setEntitlement(data.entitlement);
      }
      if (Array.isArray(data?.payments)) {
        setHistory(data.payments);
        const pending = data.payments.find(
          (p: PaymentHistoryItem) =>
            p.planId === 'premium' && (p.status === 'created' || p.status === 'pending')
        );
        if (pending && !data?.entitlement?.isPremium) {
          setPendingOrderId(pending.orderId);
        }
      }
    } catch {
      // ignore network glitches cleanly
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.Razorpay === 'function') {
      setScriptReady(true);
    }
    loadAccountAndHistory();
  }, [loadAccountAndHistory]);

  const handleVerifyPendingStatus = async (targetOrderId?: string | null) => {
    setIsReconciling(true);
    setErrorMessage(null);
    setStatusMessage('Checking payment status with Razorpay...');

    try {
      const res = await fetch('/api/payments/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(targetOrderId ? { orderId: targetOrderId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401) {
        setAuthRequiredError(true);
        throw new Error('Please sign in to verify your Premium payment status.');
      }

      if (!res.ok) {
        throw new Error(data?.error || 'Unable to check payment status right now.');
      }

      if (data.entitlement) {
        setEntitlement(data.entitlement);
        if (onEntitlementUpdated) {
          onEntitlementUpdated(data.entitlement, data.slots || null);
        }
      }

      await loadAccountAndHistory();

      if (data.recovered || data.latestStatus === 'paid') {
        setStatusMessage(null);
        setPendingOrderId(null);
        setVerifiedPayment({
          orderId: data.recoveredOrderId || targetOrderId || 'Confirmed',
          paymentId: data.recoveredPaymentId || 'Verified via Razorpay',
          amountPaise: PREMIUM_PRICE_PAISE,
          currency: 'INR',
          planLabel: 'MarrowNode Premium (5 Repositories)',
          premiumUnlocked: true,
        });
      } else if (data.latestStatus === 'failed') {
        setStatusMessage(null);
        setPendingOrderId(null);
        setErrorMessage(
          data.failureReason ||
            'Your recent payment attempt failed and was not captured. Please try again.'
        );
      } else {
        setStatusMessage(null);
        setErrorMessage(
          'Payment is still pending confirmation at Razorpay. If your bank has debited funds, retry Verify Payment Status in a few moments.'
        );
      }
    } catch (err: any) {
      setStatusMessage(null);
      setErrorMessage(err?.message || 'Unable to verify payment status.');
    } finally {
      setIsReconciling(false);
    }
  };

  const launchCheckout = async (opts: {
    planId: 'premium' | 'custom';
    planName: string;
    amountPaise: number;
    description: string;
  }) => {
    setErrorMessage(null);
    setAuthRequiredError(false);
    setStatusMessage(null);
    setVerifiedPayment(null);

    if (!Number.isFinite(opts.amountPaise) || opts.amountPaise < MIN_AMOUNT_PAISE) {
      setErrorMessage('Minimum payment amount is INR 1.00 (100 paise).');
      return;
    }

    const publicKeyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim() || '';
    if (!publicKeyId) {
      setErrorMessage(
        'Razorpay client key (NEXT_PUBLIC_RAZORPAY_KEY_ID) is not configured.'
      );
      return;
    }

    setIsProcessing(true);
    setStatusMessage(
      opts.planId === 'premium'
        ? 'Creating ₹90 Premium one-time order...'
        : 'Creating secure Razorpay test order...'
    );

    try {
      const scriptLoaded = scriptReady || (await ensureRazorpayScriptLoaded());
      if (!scriptLoaded || typeof window.Razorpay !== 'function') {
        throw new Error(
          'Unable to load Razorpay Checkout script. Check your network connection or content blockers.'
        );
      }
      setScriptReady(true);

      const receipt = `mn_${opts.planId}_${Date.now()}`.slice(0, 40);
      const createRes = await fetch('/api/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: opts.amountPaise,
          currency: 'INR',
          receipt,
          planId: opts.planId,
          planName: opts.planName,
        }),
      });

      const orderData = await createRes.json().catch(() => ({}));
      if (createRes.status === 401 && opts.planId === 'premium') {
        setAuthRequiredError(true);
      }
      if (!createRes.ok || !orderData?.order_id) {
        throw new Error(
          orderData?.error || 'Unable to create Razorpay payment order. Please try again.'
        );
      }

      if (opts.planId === 'premium') {
        setPendingOrderId(orderData.order_id);
      }

      setStatusMessage('Opening Razorpay Checkout modal...');

      const rzp = new window.Razorpay({
        key: publicKeyId,
        amount: orderData.amount,
        currency: orderData.currency || 'INR',
        name: 'MarrowNode',
        description: opts.description,
        order_id: orderData.order_id,
        prefill: {
          ...(customerName ? { name: customerName } : {}),
          ...(customerEmail ? { email: customerEmail } : {}),
        },
        notes: {
          plan: opts.planName,
          paymentType: 'ONE_TIME',
          receipt: orderData.receipt || receipt,
        },
        theme: {
          color: '#2F5D46',
        },
        modal: {
          escape: true,
          confirm_close: true,
          ondismiss: () => {
            setIsProcessing(false);
            setStatusMessage(null);
            setErrorMessage(
              opts.planId === 'premium'
                ? 'Checkout closed before verification. If payment succeeded, click Verify Payment Status below to unlock immediately.'
                : 'Payment modal closed before completion. No charge was verified.'
            );
          },
        },
        handler: async (paymentResponse: RazorpaySuccessResponse) => {
          setIsProcessing(true);
          setErrorMessage(null);
          setStatusMessage('Verifying payment signature, amount & unlocking access...');

          try {
            const verifyRes = await fetch('/api/verify-payment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                razorpay_payment_id: paymentResponse.razorpay_payment_id,
                razorpay_order_id: paymentResponse.razorpay_order_id,
                razorpay_signature: paymentResponse.razorpay_signature,
              }),
            });

            const verifyData = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok || !verifyData?.verified) {
              throw new Error(
                verifyData?.error ||
                  'Payment verification failed. Click Verify Payment Status to reconcile with Razorpay.'
              );
            }

            setStatusMessage(null);
            if (opts.planId === 'premium') {
              setPendingOrderId(null);
            }

            if (verifyData.entitlement) {
              setEntitlement(verifyData.entitlement);
              if (onEntitlementUpdated) {
                onEntitlementUpdated(verifyData.entitlement, verifyData.slots || null);
              }
            }

            setVerifiedPayment({
              orderId: verifyData.order_id || paymentResponse.razorpay_order_id,
              paymentId: verifyData.payment_id || paymentResponse.razorpay_payment_id,
              amountPaise: orderData.amount,
              currency: orderData.currency || 'INR',
              planLabel: opts.planName,
              premiumUnlocked: Boolean(verifyData.premiumUnlocked),
            });

            await loadAccountAndHistory();
          } catch (verifyErr: any) {
            setStatusMessage(null);
            setErrorMessage(
              verifyErr?.message ||
                'Callback verification could not finish. Use Verify Payment Status below to recover access.'
            );
          } finally {
            setIsProcessing(false);
          }
        },
      });

      rzp.on('payment.failed', (failed: RazorpayFailureResponse) => {
        const desc =
          failed?.error?.description ||
          failed?.error?.reason ||
          'Payment could not be completed.';
        const paymentId = failed?.error?.metadata?.payment_id;
        setIsProcessing(false);
        setStatusMessage(null);
        setErrorMessage(
          paymentId ? `Payment failed (${paymentId}): ${desc}` : `Payment failed: ${desc}`
        );
      });

      rzp.open();
    } catch (err: any) {
      setIsProcessing(false);
      setStatusMessage(null);
      setErrorMessage(err?.message || 'Unable to start Razorpay checkout.');
    }
  };

  const isPremium = Boolean(entitlement?.isPremium);
  const connectedCount = entitlement?.connectedCount ?? 0;
  const repoLimit = entitlement?.repositoryLimit ?? (isPremium ? 5 : 1);
  const unlockedCount = entitlement?.unlockedCount ?? Math.min(connectedCount, repoLimit);
  const parsedCustomPaise = Math.round((Number.parseFloat(customInrInput || '0') || 0) * 100);

  const premiumBenefits = [
    {
      icon: Unlock,
      title: 'Unlock up to 5 repositories',
      detail: 'Expand from 1 free slot to 5 concurrent repositories immediately.',
    },
    {
      icon: InfinityIcon,
      title: 'One-time payment · Lifetime access',
      detail: 'Pay ₹90 once — permanent entitlement with zero expiry dates.',
    },
    {
      icon: CreditCard,
      title: 'No recurring subscription',
      detail: 'No monthly renewals, auto-debits, or hidden seat fees.',
    },
    {
      icon: Zap,
      title: 'Instant repository unlock',
      detail: 'Slots 2–5 open right after server verification finishes.',
    },
    {
      icon: Server,
      title: 'Server + webhook verified reliability',
      detail: 'Protected by HMAC-SHA256 verification and automatic recovery.',
    },
  ];

  return (
    <>
      <Script
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="afterInteractive"
        onLoad={() => setScriptReady(true)}
      />

      <div className="space-y-5 font-sans">
        {/* Top Plan & Repository Access Indicator Bar */}
        <div className="rounded-xl border border-border bg-surface px-4 py-3.5 shadow-xs dark:bg-[#131A15] dark:border-[#243028] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                isPremium
                  ? 'bg-forest/15 border-forest/35 text-forest dark:bg-[#1B3325] dark:border-[#346146] dark:text-[#7CE0A3]'
                  : 'bg-surface-subtle border-border text-text-secondary dark:bg-[#1A221D] dark:border-[#2E3C33] dark:text-[#C6CDC7]'
              }`}
            >
              {isPremium ? <Crown className="w-4 h-4" /> : <Layers className="w-4 h-4" />}
            </div>

            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-semibold text-text-primary dark:text-white">
                  {isPremium ? 'Premium Access Active' : 'Free Plan Active'}
                </span>
                <Badge variant={isPremium ? 'success' : 'neutral'} size="xs">
                  {isPremium
                    ? `${Math.min(connectedCount, 5)}/5 Repositories`
                    : `${unlockedCount}/1 Repository Free`}
                </Badge>
              </div>
              <p className="text-[11px] sm:text-xs text-text-muted truncate">
                {isPremium
                  ? 'All 5 repository slots unlocked permanently.'
                  : connectedCount > 1
                  ? `1 free repository active (${connectedCount} connected; slots 2–5 locked until upgrade).`
                  : 'Repository 1 unlocked · Repositories 2–5 locked until upgrade.'}
              </p>
            </div>
          </div>

          {/* 5-Slot Micro-Visualizer */}
          <div className="flex items-center gap-1.5 self-start sm:self-center shrink-0">
            {[1, 2, 3, 4, 5].map((slotNum) => {
              const unlocked = slotNum <= repoLimit;
              return (
                <span
                  key={slotNum}
                  title={
                    unlocked
                      ? `Repository ${slotNum}: Unlocked`
                      : `Repository ${slotNum}: Locked (Premium)`
                  }
                  className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-[10px] font-mono font-medium border transition-colors ${
                    unlocked
                      ? 'bg-forest/12 border-forest/35 text-forest dark:bg-[#1B3325] dark:border-[#346146] dark:text-[#86EFAC]'
                      : 'bg-surface-subtle border-border text-text-muted dark:bg-[#171E19] dark:border-[#26322A] dark:text-[#7E8C82]'
                  }`}
                >
                  {unlocked ? slotNum : <Lock className="w-2.5 h-2.5" />}
                </span>
              );
            })}
          </div>
        </div>

        {/* Main Plan Section */}
        {isPremium ? (
          /* PREMIUM ACTIVE CARD — calm, verified SaaS license presentation, NO redundant upgrade prompts */
          <div className="rounded-xl border border-forest/40 bg-surface p-5 sm:p-6 shadow-[0_12px_32px_-16px_rgba(32,74,49,0.28)] dark:border-[#335C42] dark:bg-gradient-to-b dark:from-[#17241C] dark:to-[#121914] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border/70 dark:border-[#26382D]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-forest/15 border border-forest/30 flex items-center justify-center text-forest dark:bg-[#1E3A29] dark:border-[#3A6A4C] dark:text-[#86EFAC] shrink-0">
                  <Crown className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base sm:text-lg font-bold text-text-primary dark:text-white">
                      MarrowNode Premium
                    </h2>
                    <Badge variant="success" size="xs">
                      Premium Active
                    </Badge>
                  </div>
                  <p className="text-xs text-text-secondary dark:text-[#A9B8AE] mt-0.5">
                    Lifetime one-time license verified on your account.
                  </p>
                </div>
              </div>

              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-forest/10 border border-forest/25 text-xs font-mono font-semibold text-forest dark:bg-[#1A3123] dark:border-[#335C42] dark:text-[#86EFAC] self-start sm:self-center">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>5 / 5 Unlocked</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-surface-subtle border border-border dark:bg-[#141D17] dark:border-[#243229]">
                <span className="text-[11px] text-text-muted block">Plan Type</span>
                <span className="font-semibold text-text-primary dark:text-white mt-0.5 block">
                  One-Time Premium
                </span>
              </div>
              <div className="p-3 rounded-lg bg-surface-subtle border border-border dark:bg-[#141D17] dark:border-[#243229]">
                <span className="text-[11px] text-text-muted block">Repository Limit</span>
                <span className="font-semibold text-text-primary dark:text-white mt-0.5 block font-mono">
                  5 Repositories
                </span>
              </div>
              <div className="p-3 rounded-lg bg-surface-subtle border border-border dark:bg-[#141D17] dark:border-[#243229]">
                <span className="text-[11px] text-text-muted block">Billing Cycle</span>
                <span className="font-semibold text-text-primary dark:text-white mt-0.5 block">
                  Lifetime · No expiry
                </span>
              </div>
              <div className="p-3 rounded-lg bg-surface-subtle border border-border dark:bg-[#141D17] dark:border-[#243229]">
                <span className="text-[11px] text-text-muted block">Activated</span>
                <span className="font-semibold text-text-primary dark:text-white mt-0.5 block">
                  {entitlement?.premiumPurchasedAt
                    ? new Date(entitlement.premiumPurchasedAt).toLocaleDateString()
                    : 'Verified'}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* FREE USER PRICING & CHECKOUT GRID */
          <div className={compact ? 'space-y-4' : 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch'}>
            {/* Left Comparison Card — Free Tier Reference (only in full mode) */}
            {!compact && (
              <div className="lg:col-span-5 rounded-xl border border-border bg-surface p-5 sm:p-6 flex flex-col justify-between gap-5 transition-colors hover:border-border-strong dark:bg-[#121814] dark:border-[#232F27] dark:hover:border-[#334439]">
                <div className="space-y-5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono uppercase tracking-wider text-text-muted">
                        Starter Tier
                      </span>
                      <h2 className="text-lg font-bold text-text-primary dark:text-white mt-0.5">
                        Free Plan
                      </h2>
                    </div>
                    <Badge variant="neutral" size="xs">
                      Current Plan
                    </Badge>
                  </div>

                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-bold tracking-tight text-text-primary dark:text-white tabular-nums">
                      ₹0
                    </span>
                    <span className="text-xs text-text-muted">/ forever</span>
                  </div>

                  <p className="text-xs text-text-secondary dark:text-[#A4AEA6] leading-relaxed">
                    Designed for exploring one codebase. Additional repository slots stay locked until you upgrade.
                  </p>

                  <div className="border-t border-border/80 dark:border-[#222D26] pt-4 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2.5 text-text-primary dark:text-[#E4E9E5]">
                      <CheckCircle2 className="w-4 h-4 text-forest dark:text-[#7CE0A3] shrink-0 mt-0.5" />
                      <span>Repository 1 unlocked permanently</span>
                    </div>
                    <div className="flex items-start gap-2.5 text-text-primary dark:text-[#E4E9E5]">
                      <CheckCircle2 className="w-4 h-4 text-forest dark:text-[#7CE0A3] shrink-0 mt-0.5" />
                      <span>Full AST architecture graph, Ask AI &amp; Onboarding</span>
                    </div>
                    <div className="flex items-start gap-2.5 text-text-muted dark:text-[#7F8B82]">
                      <Lock className="w-4 h-4 text-copper/80 shrink-0 mt-0.5" />
                      <span>Repositories 2, 3, 4 &amp; 5 locked</span>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-border/70 dark:border-[#222D26] text-[11px] text-text-muted">
                  Upgrade anytime with a single ₹90 payment — your analyzed Repository 1 stays untouched.
                </div>
              </div>
            )}

            {/* Right Featured Card — MarrowNode Premium (₹90 One-Time) */}
            <div
              className={`${
                compact ? 'w-full' : 'lg:col-span-7'
              } relative rounded-xl border border-forest/45 bg-surface p-5 sm:p-7 shadow-[0_14px_38px_-14px_rgba(32,74,49,0.28)] transition-all duration-200 hover:border-forest dark:border-[#3A654A] dark:bg-gradient-to-b dark:from-[#17231C] dark:to-[#121914] dark:hover:border-[#538B67] flex flex-col justify-between gap-5`}
            >
              <div className="space-y-5">
                {/* Plan Title & Badges */}
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-wider text-forest dark:text-[#86EFAC] font-semibold">
                        <Crown className="w-3.5 h-3.5" />
                        Recommended
                      </span>
                      <span className="text-border-strong dark:text-[#37483D]">·</span>
                      <span className="text-[11px] font-medium text-text-muted">
                        Lifetime License
                      </span>
                    </div>
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-text-primary dark:text-white">
                      MarrowNode Premium
                    </h2>
                  </div>

                  <Badge variant="forest" size="sm" className="font-medium shrink-0">
                    One-Time · Lifetime
                  </Badge>
                </div>

                {/* Pricing Hero */}
                <div className="p-4 rounded-lg bg-surface-subtle/90 border border-border/80 dark:bg-[#111813]/90 dark:border-[#26362C] flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-4xl sm:text-[42px] font-extrabold tracking-tight text-text-primary dark:text-white leading-none tabular-nums">
                        ₹90
                      </span>
                      <span className="text-xs font-medium text-text-secondary dark:text-[#B4BEB7]">
                        INR · One-time payment
                      </span>
                    </div>
                    <p className="text-[11px] text-text-muted mt-1.5">
                      No monthly subscription · No recurring billing · Pay once, keep forever
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-forest/10 border border-forest/25 text-[11px] font-semibold text-forest dark:bg-[#1B3325] dark:border-[#346146] dark:text-[#86EFAC]">
                    <Unlock className="w-3 h-3" />
                    <span>5 Repositories</span>
                  </div>
                </div>

                {/* Structured Benefits List */}
                <div className="space-y-2.5">
                  {premiumBenefits.map((benefit) => {
                    const Icon = benefit.icon;
                    return (
                      <div key={benefit.title} className="flex items-start gap-3">
                        <div className="w-6 h-6 rounded-md bg-forest/10 border border-forest/20 flex items-center justify-center text-forest dark:bg-[#1C3224] dark:border-[#2F553D] dark:text-[#86EFAC] shrink-0 mt-0.5">
                          <Icon className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs sm:text-[13px] font-medium text-text-primary dark:text-white">
                            {benefit.title}
                          </div>
                          {!compact && (
                            <div className="text-[11px] text-text-muted leading-snug">
                              {benefit.detail}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* CTA & Trust Footer */}
              <div className="space-y-3 pt-2 border-t border-border/70 dark:border-[#24342A]">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    disabled={isProcessing || isReconciling}
                    onClick={() =>
                      launchCheckout({
                        planId: 'premium',
                        planName: 'Premium',
                        amountPaise: PREMIUM_PRICE_PAISE,
                        description:
                          'MarrowNode Premium — Lifetime 5 Repository Access (One-Time)',
                      })
                    }
                    className="w-full sm:flex-1 h-11 px-5 text-sm font-semibold rounded-lg bg-charcoal hover:bg-charcoal/90 text-white dark:bg-[#2E6F4E] dark:hover:bg-[#37825C] dark:border-[#4B9B72] shadow-sm hover:-translate-y-[1px] active:translate-y-0 transition-all duration-150 gap-2"
                  >
                    {isProcessing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Preparing Checkout...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 shrink-0" />
                        <span>Upgrade to Premium — ₹90</span>
                        <ArrowRight className="w-4 h-4 shrink-0" />
                      </>
                    )}
                  </Button>

                  {(pendingOrderId || entitlement?.hasPendingPremiumOrder || errorMessage) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      disabled={isProcessing || isReconciling}
                      onClick={() => handleVerifyPendingStatus(pendingOrderId)}
                      className="w-full sm:w-auto h-11 px-4 text-xs font-medium rounded-lg gap-1.5 transition-all active:scale-[0.99]"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isReconciling ? 'animate-spin' : ''}`}
                      />
                      <span>Verify Payment Status</span>
                    </Button>
                  )}
                </div>

                {isAuthenticated === false && (
                  <div className="p-2.5 rounded-lg bg-surface-subtle border border-border dark:bg-[#151D18] dark:border-[#27362C] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-text-secondary dark:text-[#A9B5AD]">
                      Sign in first so your ₹90 license binds to your GitHub account.
                    </span>
                    <Link
                      href="/auth"
                      className="font-semibold text-forest hover:underline dark:text-[#86EFAC] shrink-0"
                    >
                      Sign in →
                    </Link>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] text-text-muted pt-1">
                  <span className="inline-flex items-center gap-1">
                    <Lock className="w-3 h-3 text-forest dark:text-[#7CE0A3]" />
                    Secured by Razorpay
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-forest dark:text-[#7CE0A3]" />
                    HMAC-SHA256 Verified
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Zap className="w-3 h-3 text-forest dark:text-[#7CE0A3]" />
                    Instant 5-Repo Unlock
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Live Status / Error / Verified Banners */}
        {statusMessage && (
          <div className="p-3.5 rounded-xl border border-forest/35 bg-forest/8 text-xs text-forest dark:bg-[#14251B] dark:border-[#2E4E39] dark:text-[#86EFAC] flex items-center gap-2.5">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span className="font-medium">{statusMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-xl border border-copper/40 bg-copper/10 text-xs text-copper dark:bg-[#271812] dark:border-[#5D3F30] dark:text-[#FDBA74] space-y-2.5"
          >
            <div className="flex items-start gap-2.5">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words leading-relaxed">{errorMessage}</span>
            </div>
            {authRequiredError && (
              <div>
                <Link href="/auth">
                  <Button variant="primary" size="sm" className="text-xs">
                    Sign in to Upgrade
                  </Button>
                </Link>
              </div>
            )}
          </div>
        )}

        {verifiedPayment && (
          <div
            role="status"
            className="p-4 sm:p-5 rounded-xl border border-forest/40 bg-forest/10 dark:bg-[#14291E] dark:border-[#346146] space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-sm font-semibold text-forest dark:text-[#86EFAC]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {verifiedPayment.premiumUnlocked
                    ? 'Payment Verified — All 5 Repositories Unlocked!'
                    : 'Test Payment Verified & Confirmed'}
                </span>
              </div>
              <Badge variant="success" size="xs">
                Server Verified
              </Badge>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1">
              <div className="p-2.5 rounded-lg bg-surface/70 dark:bg-[#101A14] border border-forest/20">
                <span className="text-[11px] text-text-muted block">Order ID</span>
                <code className="font-mono text-text-primary dark:text-white break-all">
                  {verifiedPayment.orderId}
                </code>
              </div>
              <div className="p-2.5 rounded-lg bg-surface/70 dark:bg-[#101A14] border border-forest/20">
                <span className="text-[11px] text-text-muted block">Payment ID</span>
                <code className="font-mono text-text-primary dark:text-white break-all">
                  {verifiedPayment.paymentId}
                </code>
              </div>
              <div className="p-2.5 rounded-lg bg-surface/70 dark:bg-[#101A14] border border-forest/20">
                <span className="text-[11px] text-text-muted block">Amount</span>
                <span className="font-mono font-semibold text-text-primary dark:text-white">
                  {formatInr(verifiedPayment.amountPaise)} ({verifiedPayment.currency})
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-surface/70 dark:bg-[#101A14] border border-forest/20">
                <span className="text-[11px] text-text-muted block">Plan</span>
                <span className="font-medium text-text-primary dark:text-white">
                  {verifiedPayment.planLabel}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Developer Gateway / Custom Test Checkout (₹10 default preserved cleanly) */}
        {!compact && (
          <div className="rounded-xl border border-border bg-surface overflow-hidden dark:bg-[#121814] dark:border-[#232F27]">
            <button
              type="button"
              onClick={() => setShowTestPayment((prev) => !prev)}
              aria-expanded={showTestPayment}
              className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-surface-subtle/60 dark:hover:bg-[#171F1A] transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-md bg-surface-subtle border border-border flex items-center justify-center text-text-muted dark:bg-[#1A221D] dark:border-[#2D3B32] shrink-0">
                  <CreditCard className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-text-primary dark:text-white flex items-center gap-2 flex-wrap">
                    <span>Gateway / Custom Test Checkout</span>
                    <Badge variant="outline" size="xs" className="font-mono">
                      ₹10 default
                    </Badge>
                  </div>
                  <p className="text-[11px] text-text-muted truncate">
                    Verify live Razorpay modal &amp; signature verification with a custom INR amount.
                  </p>
                </div>
              </div>
              {showTestPayment ? (
                <ChevronUp className="w-4 h-4 text-text-muted shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-text-muted shrink-0" />
              )}
            </button>

            {showTestPayment && (
              <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-3 border-t border-border/70 dark:border-[#222D26] bg-surface-subtle/40 dark:bg-[#101512] space-y-3">
                <p className="text-[11px] text-text-muted leading-relaxed">
                  Runs a standalone one-time checkout test (minimum ₹1 / 100 paise) through Razorpay Orders &amp; HMAC verification without altering your repository plan limit.
                </p>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="relative w-32">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-text-muted">
                        INR
                      </span>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={customInrInput}
                        onChange={(e) => setCustomInrInput(e.target.value)}
                        aria-label="Test payment amount in INR"
                        className="w-full h-9 pl-10 pr-2.5 bg-surface border border-border rounded-md text-xs font-mono text-text-primary focus:outline-none focus:ring-2 focus:ring-forest dark:bg-[#17201A] dark:border-[#324237] dark:text-white"
                      />
                    </div>
                    <span className="text-[11px] font-mono text-text-muted">
                      ({Number.isFinite(parsedCustomPaise) ? parsedCustomPaise : 0} paise)
                    </span>
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    disabled={isProcessing || isReconciling}
                    onClick={() =>
                      launchCheckout({
                        planId: 'custom',
                        planName: 'MarrowNode Test Payment',
                        amountPaise: parsedCustomPaise,
                        description: `MarrowNode Test Checkout (${formatInr(
                          Math.max(0, parsedCustomPaise)
                        )})`,
                      })
                    }
                    className="w-full sm:w-auto h-9 gap-1.5 text-xs font-medium rounded-md transition-transform active:scale-[0.98]"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Pay {formatInr(Math.max(0, parsedCustomPaise))} (Test)</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Authenticated Payment History & Recovery */}
        {showHistory && (
          <Card className="rounded-xl overflow-hidden">
            <CardHeader className="bg-surface-subtle dark:bg-[#17201B] py-3 px-4">
              <div className="flex items-center justify-between w-full gap-2">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-forest dark:text-[#88B094]" />
                  <CardTitle>Checkout &amp; Payment History</CardTitle>
                </div>
                <div className="flex items-center gap-2">
                  {loadingHistory && <Loader2 className="w-3.5 h-3.5 animate-spin text-text-muted" />}
                  {!isPremium && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isReconciling}
                      onClick={() => handleVerifyPendingStatus(pendingOrderId)}
                      className="text-xs gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${isReconciling ? 'animate-spin' : ''}`} />
                      <span>Refresh Status</span>
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4">
              {history.length === 0 ? (
                <p className="text-xs text-text-muted">
                  No Razorpay checkout transactions recorded for this account yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {history.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg border border-border dark:border-[#26322A] bg-surface-subtle/40 dark:bg-[#131915] flex items-center justify-between gap-3 text-xs flex-wrap"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-medium text-text-primary dark:text-white">
                          {item.planName || 'MarrowNode Checkout'} · {formatInr(item.amount)}
                        </div>
                        <div className="text-[11px] font-mono text-text-muted break-all">
                          Order: {item.orderId}
                          {item.razorpayPaymentId ? ` · Payment: ${item.razorpayPaymentId}` : ''}
                        </div>
                        {item.failureReason && item.status !== 'paid' && (
                          <div className="text-[11px] text-copper">{item.failureReason}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {(item.status === 'created' || item.status === 'pending') &&
                          item.planId === 'premium' &&
                          !isPremium && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isReconciling}
                              onClick={() => handleVerifyPendingStatus(item.orderId)}
                              className="text-[11px] h-7 px-2.5"
                            >
                              Verify
                            </Button>
                          )}
                        <Badge
                          variant={
                            item.status === 'paid'
                              ? 'success'
                              : item.status === 'failed'
                              ? 'copper'
                              : 'neutral'
                          }
                          size="xs"
                        >
                          {item.status === 'paid' ? (
                            'Paid & Verified'
                          ) : item.status === 'failed' ? (
                            <span className="inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" /> Failed
                            </span>
                          ) : (
                            'Pending'
                          )}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
