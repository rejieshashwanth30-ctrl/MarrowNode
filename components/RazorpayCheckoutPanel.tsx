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
  Crown,
  RefreshCw,
  ChevronDown,
  ChevronUp,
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
                ? 'Checkout closed before verification. If payment succeeded, click Verify Payment Status to unlock immediately.'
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
  const parsedCustomPaise = Math.round((Number.parseFloat(customInrInput || '0') || 0) * 100);

  return (
    <>
      <Script
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="afterInteractive"
        onLoad={() => setScriptReady(true)}
      />

      <div className="space-y-4 font-sans">
        {/* 1. Primary Plan Status / Upgrade Card */}
        <Card className="overflow-hidden border-border dark:border-border-dark">
          <CardHeader className="bg-surface-subtle dark:bg-[#1A221D]">
            <div className="flex items-center justify-between gap-2 flex-wrap w-full">
              <div className="flex items-center gap-2">
                {isPremium ? (
                  <Crown className="w-4 h-4 text-forest dark:text-[#86EFAC]" />
                ) : (
                  <CreditCard className="w-4 h-4 text-forest dark:text-[#88B094]" />
                )}
                <CardTitle>
                  {isPremium ? 'Premium Plan Active' : 'Upgrade to MarrowNode Premium'}
                </CardTitle>
              </div>
              <Badge variant={isPremium ? 'success' : 'forest'} size="xs" className="gap-1">
                {isPremium ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" />
                    5 / 5 Repositories Unlocked
                  </>
                ) : (
                  <>
                    <Lock className="w-3 h-3" />
                    Free Plan · {entitlement?.connectedCount ?? 0}/1 Repo Access
                  </>
                )}
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="p-4 sm:p-6 space-y-4">
            {isPremium ? (
              /* PREMIUM ACTIVE VIEW — clean confirmation, NO unnecessary upgrade prompts */
              <div className="p-4 rounded-lg border border-forest/35 bg-forest/10 dark:bg-[#14291E] space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm font-bold text-forest dark:text-[#86EFAC]">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>Premium Active — Lifetime Access</span>
                    </div>
                    <p className="text-xs text-text-secondary dark:text-[#C6CDC7] leading-relaxed">
                      All 5 repository slots are permanently unlocked for your account from a single one-time ₹90 purchase. No recurring charges or expiry.
                    </p>
                  </div>
                  <Badge variant="success" size="sm" className="font-mono shrink-0">
                    5 / 5 Repos Unlocked
                  </Badge>
                </div>

                {entitlement?.premiumPurchasedAt && (
                  <div className="pt-2 border-t border-forest/20 text-[11px] text-text-muted flex flex-wrap items-center gap-4">
                    <span>
                      Activated on{' '}
                      <strong className="text-text-primary dark:text-white">
                        {new Date(entitlement.premiumPurchasedAt).toLocaleDateString()}
                      </strong>
                    </span>
                    <span>One-time payment · Lifetime validity</span>
                  </div>
                )}
              </div>
            ) : (
              /* FREE PLAN UPGRADE CARD — ₹90 One-Time Payment */
              <div className="p-4 sm:p-5 rounded-lg border border-forest/35 bg-forest/[0.04] dark:bg-[#17231C] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-base font-bold text-text-primary dark:text-white">
                        MarrowNode Premium
                      </span>
                      <Badge variant="forest" size="xs">
                        One-Time Payment · Lifetime Access
                      </Badge>
                    </div>
                    <p className="text-xs text-text-secondary dark:text-[#B4BEB7] leading-relaxed max-w-xl">
                      Free accounts include 1 unlocked repository slot (Repositories 2–5 remain locked). Pay ₹90 once to permanently unlock all 5 repository slots with zero recurring fees.
                    </p>
                  </div>

                  <div className="shrink-0 sm:text-right">
                    <div className="text-2xl font-bold text-text-primary dark:text-white font-mono">
                      ₹90
                    </div>
                    <div className="text-[11px] text-text-muted">
                      One-time · No subscription
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-text-secondary dark:text-[#C6CDC7]">
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                    <span>Unlock 5 repositories (vs 1 free)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                    <span>Lifetime one-time access — no expiry</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                    <span>Instant repository unlock after verification</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                    <span>Server + webhook verified reliability</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border/70 dark:border-[#2C3930]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="primary"
                      size="md"
                      disabled={isProcessing || isReconciling}
                      onClick={() =>
                        launchCheckout({
                          planId: 'premium',
                          planName: 'Premium',
                          amountPaise: PREMIUM_PRICE_PAISE,
                          description: 'MarrowNode Premium — Lifetime 5 Repository Access (One-Time)',
                        })
                      }
                      className="gap-2"
                    >
                      {isProcessing ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Processing...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-4 h-4" />
                          <span>Upgrade to Premium — ₹90</span>
                        </>
                      )}
                    </Button>

                    {(pendingOrderId || entitlement?.hasPendingPremiumOrder || errorMessage) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="md"
                        disabled={isProcessing || isReconciling}
                        onClick={() => handleVerifyPendingStatus(pendingOrderId)}
                        className="gap-1.5 text-xs"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isReconciling ? 'animate-spin' : ''}`}
                        />
                        <span>Verify Payment Status</span>
                      </Button>
                    )}
                  </div>

                  {isAuthenticated === false && (
                    <Link
                      href="/auth"
                      className="text-xs font-medium text-forest hover:underline dark:text-[#86EFAC]"
                    >
                      Sign in with GitHub first to link Premium to your account →
                    </Link>
                  )}
                </div>
              </div>
            )}

            {/* Status / Error / Verified Banners */}
            {statusMessage && (
              <div className="p-3 rounded border border-forest/30 bg-forest/5 text-xs text-forest dark:text-[#86EFAC] flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{statusMessage}</span>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="p-3 rounded border border-copper/40 bg-copper/10 text-xs text-copper dark:text-[#FDBA74] space-y-2"
              >
                <div className="flex items-start gap-2">
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words">{errorMessage}</span>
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
                className="p-4 rounded-lg border border-forest/40 bg-forest/10 dark:bg-[#14291E] space-y-2"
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
                  <div>
                    <span className="text-text-muted block">Order ID</span>
                    <code className="font-mono text-text-primary dark:text-white break-all">
                      {verifiedPayment.orderId}
                    </code>
                  </div>
                  <div>
                    <span className="text-text-muted block">Payment ID</span>
                    <code className="font-mono text-text-primary dark:text-white break-all">
                      {verifiedPayment.paymentId}
                    </code>
                  </div>
                  <div>
                    <span className="text-text-muted block">Amount</span>
                    <span className="font-mono font-medium text-text-primary dark:text-white">
                      {formatInr(verifiedPayment.amountPaise)} ({verifiedPayment.currency})
                    </span>
                  </div>
                  <div>
                    <span className="text-text-muted block">Plan</span>
                    <span className="font-medium text-text-primary dark:text-white">
                      {verifiedPayment.planLabel}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Preserved Existing ₹10 / Custom Test Checkout Flow (non-intrusive toggle) */}
            {!compact && (
              <div className="pt-2 border-t border-border/70 dark:border-[#2C3930]">
                <button
                  type="button"
                  onClick={() => setShowTestPayment((prev) => !prev)}
                  className="flex items-center justify-between w-full text-left text-xs text-text-muted hover:text-text-primary dark:hover:text-white py-1"
                >
                  <span>Gateway / Custom Test Checkout (₹10 default)</span>
                  {showTestPayment ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                {showTestPayment && (
                  <div className="mt-2 p-3.5 rounded-lg border border-border bg-surface-subtle/60 dark:bg-[#151C17] dark:border-[#2C3930] space-y-3">
                    <p className="text-[11px] text-text-muted leading-relaxed">
                      Verify Razorpay checkout connectivity with a standalone custom/test amount (default ₹10 = 1000 paise, minimum ₹1 = 100 paise). Custom test charges do not modify repository plan limits.
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <div className="relative w-32">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-text-muted">
                            INR
                          </span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={customInrInput}
                            onChange={(e) => setCustomInrInput(e.target.value)}
                            aria-label="Test payment amount in INR"
                            className="w-full h-9 pl-10 pr-2.5 bg-surface border border-border rounded text-xs font-mono text-text-primary focus:outline-none focus:ring-1 focus:ring-forest dark:bg-[#1A221D] dark:border-[#324237] dark:text-white"
                          />
                        </div>
                        <span className="text-[11px] font-mono text-text-muted">
                          ({Number.isFinite(parsedCustomPaise) ? parsedCustomPaise : 0} paise)
                        </span>
                      </div>

                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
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
                        className="gap-1.5 text-xs"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>
                          Pay {formatInr(Math.max(0, parsedCustomPaise))} (Test)
                        </span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* 2. Authenticated Payment History & Recovery */}
        {showHistory && (
          <Card>
            <CardHeader className="bg-surface-subtle dark:bg-[#1A221D]">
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
                      className="p-2.5 rounded border border-border dark:border-[#2C3930] bg-surface-subtle/40 dark:bg-[#151C17] flex items-center justify-between gap-3 text-xs flex-wrap"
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
                              className="text-[11px] h-7 px-2"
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
