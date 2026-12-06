'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Script from 'next/script';
import Link from 'next/link';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  ORDERED_PRICING_PLANS,
  type PlanTier,
} from '@/lib/payments/plans';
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
  ArrowRight,
  Layers,
  Snowflake,
  Calendar,
} from 'lucide-react';

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckoutInstance;
  }
}

interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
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
  amount?: number;
  currency?: string;
  name: string;
  description: string;
  order_id?: string;
  subscription_id?: string;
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
  subscriptionId?: string | null;
  receipt: string;
  amount: number;
  currency: string;
  planId?: string | null;
  planName?: string | null;
  paymentType?: string | null;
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
  onSelectRepositoriesAfterPayment?: () => void;
}

const MIN_AMOUNT_PAISE = 100;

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
  onSelectRepositoriesAfterPayment,
}: RazorpayCheckoutPanelProps) {
  const [entitlement, setEntitlement] = useState<EntitlementSummary | null>(initialEntitlement);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [scriptReady, setScriptReady] = useState(false);

  const [processingPlan, setProcessingPlan] = useState<string | null>(null);
  const [isReconciling, setIsReconciling] = useState(false);
  const [isCancelingSub, setIsCancelingSub] = useState(false);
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
    unlockedLimit: number;
  } | null>(null);

  // Preserved ₹10 custom/test payment controls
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
            p.planId &&
            p.planId !== 'custom' &&
            (p.status === 'created' || p.status === 'pending')
        );
        if (pending) {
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
    setStatusMessage('Reconciling payment status with Razorpay...');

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
        throw new Error('Please sign in to verify your payment status.');
      }

      if (!res.ok) {
        throw new Error(data?.error || 'Unable to verify payment status right now.');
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
          amountPaise: data.entitlement?.upgradePricePaise || 9000,
          currency: 'INR',
          planLabel: data.entitlement?.planName || 'Upgraded Plan',
          unlockedLimit: data.entitlement?.allowedRepoLimit || 3,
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
          'Payment is still pending confirmation at Razorpay. If debited, retry Verify Payment Status shortly.'
        );
      }
    } catch (err: any) {
      setStatusMessage(null);
      setErrorMessage(err?.message || 'Unable to verify payment status.');
    } finally {
      setIsReconciling(false);
    }
  };

  const handleCancelSubscription = async () => {
    setIsCancelingSub(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/subscriptions/cancel', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Unable to cancel subscription right now.');
      }
      if (data.entitlement) {
        setEntitlement(data.entitlement);
        if (onEntitlementUpdated) {
          onEntitlementUpdated(data.entitlement, data.slots || null);
        }
      }
      setStatusMessage(data.message || 'Subscription canceled at end of billing cycle.');
      setTimeout(() => setStatusMessage(null), 5000);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to cancel subscription.');
    } finally {
      setIsCancelingSub(false);
    }
  };

  const launchPlanCheckout = async (planId: PlanTier | 'custom', customAmountPaise?: number) => {
    if (planId === 'free') return;

    setErrorMessage(null);
    setAuthRequiredError(false);
    setStatusMessage(null);
    setVerifiedPayment(null);

    const publicKeyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim() || '';
    if (!publicKeyId) {
      setErrorMessage('Razorpay client key (NEXT_PUBLIC_RAZORPAY_KEY_ID) is not configured.');
      return;
    }

    const isSubscription = planId === 'starter_monthly' || planId === 'pro_monthly';
    const isCustomTest = planId === 'custom';
    const targetAmountPaise =
      planId === 'custom'
        ? Number(customAmountPaise || 1000)
        : planId === 'lifetime_5'
        ? 99900
        : planId === 'starter_monthly'
        ? 9000
        : 27900;

    if (isCustomTest && (!Number.isFinite(targetAmountPaise) || targetAmountPaise < MIN_AMOUNT_PAISE)) {
      setErrorMessage('Minimum payment amount is INR 1.00 (100 paise).');
      return;
    }

    setProcessingPlan(planId);
    setStatusMessage(
      isSubscription
        ? 'Creating Razorpay monthly subscription...'
        : planId === 'lifetime_5'
        ? 'Creating ₹999 Founder Lifetime Deal order...'
        : 'Creating secure Razorpay test order...'
    );

    try {
      const scriptLoaded = scriptReady || (await ensureRazorpayScriptLoaded());
      if (!scriptLoaded || typeof window.Razorpay !== 'function') {
        throw new Error('Unable to load Razorpay Checkout script. Check network or blockers.');
      }
      setScriptReady(true);

      let checkoutInit: any = {};
      if (isSubscription) {
        const subRes = await fetch('/api/create-subscription', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId }),
        });
        checkoutInit = await subRes.json().catch(() => ({}));
        if (subRes.status === 401) setAuthRequiredError(true);
        if (!subRes.ok || !checkoutInit?.subscription_id) {
          throw new Error(checkoutInit?.error || 'Unable to start Razorpay subscription.');
        }
        setPendingOrderId(`sub_${checkoutInit.subscription_id}`);
      } else {
        const receipt = `mn_${planId}_${Date.now()}`.slice(0, 40);
        const orderRes = await fetch('/api/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: targetAmountPaise,
            currency: 'INR',
            receipt,
            planId,
            planName:
              planId === 'lifetime_5'
                ? 'Founder Lifetime Deal'
                : 'MarrowNode Test Payment',
          }),
        });
        checkoutInit = await orderRes.json().catch(() => ({}));
        if (orderRes.status === 401 && planId === 'lifetime_5') {
          setAuthRequiredError(true);
        }
        if (!orderRes.ok || !checkoutInit?.order_id) {
          throw new Error(checkoutInit?.error || 'Unable to create Razorpay order.');
        }
        if (planId === 'lifetime_5') setPendingOrderId(checkoutInit.order_id);
      }

      setStatusMessage('Opening Razorpay Checkout modal...');

      const planLabel =
        planId === 'starter_monthly'
          ? 'Starter Monthly (₹90/mo · 3 Repos)'
          : planId === 'pro_monthly'
          ? 'Pro Monthly (₹279/mo · 15 Repos)'
          : planId === 'lifetime_5'
          ? 'Founder Lifetime Deal (₹999 · 5 Repos)'
          : `MarrowNode Test Payment (${formatInr(targetAmountPaise)})`;

      const rzp = new window.Razorpay({
        key: publicKeyId,
        ...(isSubscription
          ? { subscription_id: checkoutInit.subscription_id }
          : {
              amount: checkoutInit.amount,
              currency: checkoutInit.currency || 'INR',
              order_id: checkoutInit.order_id,
            }),
        name: 'MarrowNode',
        description: planLabel,
        prefill: {
          ...(customerName ? { name: customerName } : {}),
          ...(customerEmail ? { email: customerEmail } : {}),
        },
        notes: {
          planId,
        },
        theme: {
          color: '#2F5D46',
        },
        modal: {
          escape: true,
          confirm_close: true,
          ondismiss: () => {
            setProcessingPlan(null);
            setStatusMessage(null);
            setErrorMessage(
              'Checkout closed before verification. If payment succeeded, click Verify Payment Status to unlock access immediately.'
            );
          },
        },
        handler: async (paymentResponse: RazorpaySuccessResponse) => {
          setProcessingPlan(planId);
          setErrorMessage(null);
          setStatusMessage('Verifying signature, billing period & unfreezing repositories...');

          try {
            const verifyRes = await fetch('/api/verify-payment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                razorpay_payment_id: paymentResponse.razorpay_payment_id,
                ...(paymentResponse.razorpay_order_id
                  ? { razorpay_order_id: paymentResponse.razorpay_order_id }
                  : {}),
                ...(paymentResponse.razorpay_subscription_id || checkoutInit.subscription_id
                  ? {
                      razorpay_subscription_id:
                        paymentResponse.razorpay_subscription_id || checkoutInit.subscription_id,
                    }
                  : {}),
                razorpay_signature: paymentResponse.razorpay_signature,
              }),
            });

            const verifyData = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok || !verifyData?.verified) {
              throw new Error(
                verifyData?.error ||
                  'Verification incomplete. Click Verify Payment Status to reconcile with Razorpay.'
              );
            }

            setStatusMessage(null);
            setPendingOrderId(null);

            if (verifyData.entitlement) {
              setEntitlement(verifyData.entitlement);
              if (onEntitlementUpdated) {
                onEntitlementUpdated(verifyData.entitlement, verifyData.slots || null);
              }
            }

            setVerifiedPayment({
              orderId:
                verifyData.order_id ||
                paymentResponse.razorpay_order_id ||
                checkoutInit.subscription_id,
              paymentId: verifyData.payment_id || paymentResponse.razorpay_payment_id,
              amountPaise: checkoutInit.amount || targetAmountPaise,
              currency: 'INR',
              planLabel,
              unlockedLimit: verifyData.entitlement?.allowedRepoLimit || 3,
            });

            await loadAccountAndHistory();
          } catch (verifyErr: any) {
            setStatusMessage(null);
            setErrorMessage(
              verifyErr?.message ||
                'Callback verification failed. Use Verify Payment Status below to recover.'
            );
          } finally {
            setProcessingPlan(null);
          }
        },
      });

      rzp.on('payment.failed', (failed: RazorpayFailureResponse) => {
        const desc =
          failed?.error?.description ||
          failed?.error?.reason ||
          'Payment could not be completed.';
        const paymentId = failed?.error?.metadata?.payment_id;
        setProcessingPlan(null);
        setStatusMessage(null);
        setErrorMessage(
          paymentId ? `Payment failed (${paymentId}): ${desc}` : `Payment failed: ${desc}`
        );
      });

      rzp.open();
    } catch (err: any) {
      setProcessingPlan(null);
      setStatusMessage(null);
      setErrorMessage(err?.message || 'Unable to launch Razorpay checkout.');
    }
  };

  const currentTier: PlanTier = entitlement?.planTier || 'free';
  const activeCount = entitlement?.activeReposCount ?? 0;
  const frozenCount = entitlement?.frozenReposCount ?? 0;
  const repoLimit = entitlement?.allowedRepoLimit ?? 1;
  const isLifetimeOwner = Boolean(entitlement && entitlement.lifetimeSlotsTotal > 0);
  const subStatus = entitlement?.subscriptionStatus || 'none';
  const parsedCustomPaise = Math.round((Number.parseFloat(customInrInput || '0') || 0) * 100);

  return (
    <>
      <Script
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="afterInteractive"
        onLoad={() => setScriptReady(true)}
      />

      <div className="space-y-5 font-sans">
        {/* Top Entitlement & Slot Summary Bar */}
        <div className="rounded-xl border border-border bg-surface px-4 py-3.5 shadow-xs dark:bg-[#131A15] dark:border-[#243028] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                currentTier !== 'free'
                  ? 'bg-forest/15 border-forest/35 text-forest dark:bg-[#1B3325] dark:border-[#346146] dark:text-[#7CE0A3]'
                  : 'bg-surface-subtle border-border text-text-secondary dark:bg-[#1A221D] dark:border-[#2E3C33] dark:text-[#C6CDC7]'
              }`}
            >
              {currentTier !== 'free' ? <Crown className="w-4 h-4" /> : <Layers className="w-4 h-4" />}
            </div>

            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-semibold text-text-primary dark:text-white">
                  Current Plan: {entitlement?.planName || 'Free'}
                </span>
                <Badge variant={currentTier === 'free' ? 'neutral' : 'success'} size="xs">
                  {currentTier === 'lifetime_5'
                    ? `${entitlement?.lifetimeSlotsUsed ?? activeCount} / 5 Lifetime Repos locked`
                    : `${activeCount} / ${repoLimit} Active Repos used`}
                </Badge>
                {frozenCount > 0 && (
                  <Badge variant="copper" size="xs" className="gap-1">
                    <Snowflake className="w-2.5 h-2.5" />
                    {frozenCount} Frozen
                  </Badge>
                )}
              </div>
              <p className="text-[11px] sm:text-xs text-text-muted">
                {subStatus === 'canceled' && entitlement?.currentPeriodEnd ? (
                  <>
                    Your subscription is cancelled. Paid access remains active until{' '}
                    {new Date(entitlement.currentPeriodEnd).toLocaleDateString()}
                    {typeof entitlement.daysRemaining === 'number'
                      ? ` (${entitlement.daysRemaining} ${
                          entitlement.daysRemaining === 1 ? 'day' : 'days'
                        } remaining)`
                      : ''}
                    .
                  </>
                ) : subStatus === 'active' && entitlement?.currentPeriodEnd ? (
                  <>
                    {entitlement.currentPeriodStart
                      ? `${new Date(entitlement.currentPeriodStart).toLocaleDateString()} → `
                      : ''}
                    Active until {new Date(entitlement.currentPeriodEnd).toLocaleDateString()} · Next renewal:{' '}
                    {new Date(entitlement.currentPeriodEnd).toLocaleDateString()}
                    {typeof entitlement.daysRemaining === 'number'
                      ? ` (${entitlement.daysRemaining} ${
                          entitlement.daysRemaining === 1 ? 'day' : 'days'
                        } remaining)`
                      : ''}
                  </>
                ) : isLifetimeOwner ? (
                  <>
                    Founder Lifetime · ₹999 one-time · Lifetime access ·{' '}
                    {entitlement?.lifetimeSlotsTotal ?? 5} repository slots (No monthly expiry)
                  </>
                ) : entitlement?.expiredSubscriptionEndedAt ? (
                  <>
                    Your subscription ended on{' '}
                    {new Date(entitlement.expiredSubscriptionEndedAt).toLocaleDateString()}. Your
                    account has returned to the Free plan (1 active repository · No expiry).
                  </>
                ) : (
                  <>Plan: Free · 1 active repository · No expiry · Upgrade anytime to unlock more slots.</>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {subStatus === 'active' && entitlement?.subscriptionId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isCancelingSub}
                onClick={handleCancelSubscription}
                className="text-xs h-8 gap-1.5"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>{isCancelingSub ? 'Canceling…' : 'Cancel Subscription'}</span>
              </Button>
            )}

            {(pendingOrderId || entitlement?.hasPendingPremiumOrder || errorMessage) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(processingPlan) || isReconciling}
                onClick={() => handleVerifyPendingStatus(pendingOrderId)}
                className="text-xs h-8 gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isReconciling ? 'animate-spin' : ''}`} />
                <span>Verify Payment Status</span>
              </Button>
            )}
          </div>
        </div>

        {/* 4-Column Responsive Pricing & Plan Comparison Grid */}
        <div
          className={`grid gap-4 items-stretch ${
            compact
              ? 'grid-cols-1 sm:grid-cols-2'
              : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'
          }`}
        >
          {ORDERED_PRICING_PLANS.map((plan) => {
            const isCurrentTier =
              currentTier === plan.id &&
              (plan.id === 'free' ||
                plan.id === 'lifetime_5' ||
                subStatus === 'active' ||
                subStatus === 'canceled');
            const isHighlighted = plan.id === 'pro_monthly' || plan.id === 'lifetime_5';
            const alreadyOwnsLifetime = plan.id === 'lifetime_5' && isLifetimeOwner;
            const isBusy = processingPlan === plan.id;

            return (
              <div
                key={plan.id}
                className={`relative rounded-xl border p-5 flex flex-col justify-between gap-4 transition-all duration-200 ${
                  plan.id === 'pro_monthly'
                    ? 'border-forest/55 bg-surface shadow-[0_12px_34px_-16px_rgba(32,74,49,0.34)] dark:border-[#3E6E4F] dark:bg-gradient-to-b dark:from-[#17251C] dark:to-[#121914] hover:border-forest'
                    : plan.id === 'lifetime_5'
                    ? 'border-copper/45 bg-surface shadow-[0_12px_34px_-16px_rgba(181,107,69,0.22)] dark:border-[#6A4A38] dark:bg-gradient-to-b dark:from-[#1D1A15] dark:to-[#121814] hover:border-copper/75'
                    : 'border-border bg-surface dark:bg-[#121814] dark:border-[#243028] hover:border-border-strong dark:hover:border-[#34453A]'
                }`}
              >
                <div className="space-y-4">
                  {/* Card Header & Badge */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-text-muted block">
                        {plan.id === 'free'
                          ? 'Starter'
                          : plan.billingType === 'recurring_monthly'
                          ? 'Monthly Subscription'
                          : 'One-Time Payment'}
                      </span>
                      <h3 className="text-base font-bold text-text-primary dark:text-white mt-0.5 leading-snug">
                        {plan.name}
                      </h3>
                    </div>

                    {plan.badge ? (
                      <Badge
                        variant={plan.id === 'lifetime_5' ? 'copper' : 'forest'}
                        size="xs"
                        className="shrink-0"
                      >
                        {plan.badge}
                      </Badge>
                    ) : isCurrentTier ? (
                      <Badge variant="success" size="xs" className="shrink-0">
                        Active
                      </Badge>
                    ) : null}
                  </div>

                  {/* Price */}
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-extrabold tracking-tight text-text-primary dark:text-white tabular-nums">
                      ₹{plan.priceInr}
                    </span>
                    <span className="text-xs text-text-muted">
                      {plan.id === 'free'
                        ? '/ forever'
                        : plan.billingType === 'recurring_monthly'
                        ? '/ month'
                        : 'one-time'}
                    </span>
                  </div>

                  <p className="text-xs text-text-secondary dark:text-[#A4AEA6] leading-relaxed min-h-[34px]">
                    {plan.tagline}
                  </p>

                  {/* Feature List */}
                  <div className="pt-3 border-t border-border/70 dark:border-[#222E26] space-y-2 text-xs">
                    {plan.features.map((feat) => (
                      <div
                        key={feat}
                        className="flex items-start gap-2 text-text-primary dark:text-[#DCE3DD]"
                      >
                        <CheckCircle2
                          className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                            plan.id === 'lifetime_5'
                              ? 'text-copper dark:text-[#E69E7B]'
                              : 'text-forest dark:text-[#7CE0A3]'
                          }`}
                        />
                        <span className="leading-snug">{feat}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Action Button */}
                <div className="pt-2">
                  {plan.id === 'free' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      disabled
                      className="w-full h-10 text-xs font-medium rounded-lg"
                    >
                      {currentTier === 'free' ? 'Current Plan (1 Repo)' : 'Free Base Tier'}
                    </Button>
                  ) : alreadyOwnsLifetime ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      disabled
                      className="w-full h-10 text-xs font-semibold rounded-lg border-forest/40 text-forest dark:text-[#86EFAC]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                      5 Lifetime Slots Active
                    </Button>
                  ) : isCurrentTier && subStatus === 'active' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      disabled
                      className="w-full h-10 text-xs font-semibold rounded-lg border-forest/40 text-forest dark:text-[#86EFAC]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                      Current Plan Active
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant={isHighlighted ? 'primary' : 'secondary'}
                      size="md"
                      disabled={Boolean(processingPlan) || isReconciling}
                      onClick={() => launchPlanCheckout(plan.id)}
                      className={`w-full h-10 text-xs font-semibold rounded-lg transition-all gap-1.5 ${
                        plan.id === 'pro_monthly'
                          ? 'bg-charcoal text-white dark:bg-[#2E6F4E] dark:hover:bg-[#37825C] dark:border-[#4B9B72]'
                          : plan.id === 'lifetime_5'
                          ? 'bg-copper text-white hover:bg-copper-hover border border-copper'
                          : 'dark:bg-[#1E2C23] dark:hover:bg-[#27382D]'
                      }`}
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Opening Razorpay…</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {plan.id === 'lifetime_5'
                              ? 'Get Lifetime — ₹999'
                              : `Choose ${plan.shortName} — ₹${plan.priceInr}/mo`}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Auth Reminder & Status Banners */}
        {isAuthenticated === false && (
          <div className="p-3 rounded-xl bg-surface border border-border dark:bg-[#151D18] dark:border-[#27362C] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-text-secondary dark:text-[#A9B5AD]">
              Sign in with GitHub before upgrading so your plan &amp; repository slots bind directly to your account.
            </span>
            <Link
              href="/auth"
              className="font-semibold text-forest hover:underline dark:text-[#86EFAC] shrink-0"
            >
              Sign in →
            </Link>
          </div>
        )}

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
                  Payment Verified — {verifiedPayment.planLabel} Active ({verifiedPayment.unlockedLimit} Repository Slots Available)
                </span>
              </div>
              <Badge variant="success" size="xs">
                Server Verified
              </Badge>
            </div>
            <p className="text-xs text-text-secondary dark:text-[#C8DACD]">
              Your entitlement is active. Repositories are not auto-selected — choose up to{' '}
              <strong>{verifiedPayment.unlockedLimit}</strong>{' '}
              {verifiedPayment.unlockedLimit === 1 ? 'repository' : 'repositories'} you want to activate and analyze.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {onSelectRepositoriesAfterPayment ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={onSelectRepositoriesAfterPayment}
                  className="text-xs gap-1.5"
                >
                  <span>Choose Your Repositories</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              ) : (
                <Link href="/dashboard?openRepoSelector=true">
                  <Button type="button" variant="primary" size="sm" className="text-xs gap-1.5">
                    <span>Choose Your Repositories</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1">
              <div className="p-2.5 rounded-lg bg-surface/70 dark:bg-[#101A14] border border-forest/20">
                <span className="text-[11px] text-text-muted block">Order / Subscription ID</span>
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
                <span className="text-[11px] text-text-muted block">Active Limit</span>
                <span className="font-semibold text-text-primary dark:text-white">
                  {verifiedPayment.unlockedLimit} Repositories
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Preserved Developer Gateway / Custom Test Checkout (₹10 default) */}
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
                    Verify live Razorpay modal &amp; HMAC signature verification with a custom test charge.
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
                    disabled={Boolean(processingPlan) || isReconciling}
                    onClick={() => launchPlanCheckout('custom', parsedCustomPaise)}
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

        {/* Authenticated Payment History */}
        {showHistory && (
          <Card className="rounded-xl overflow-hidden">
            <CardHeader className="bg-surface-subtle dark:bg-[#17201B] py-3 px-4">
              <div className="flex items-center justify-between w-full gap-2">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-forest dark:text-[#88B094]" />
                  <CardTitle>Billing &amp; Transaction History</CardTitle>
                </div>
                <div className="flex items-center gap-2">
                  {loadingHistory && <Loader2 className="w-3.5 h-3.5 animate-spin text-text-muted" />}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isReconciling}
                    onClick={() => handleVerifyPendingStatus(pendingOrderId)}
                    className="text-xs gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${isReconciling ? 'animate-spin' : ''}`} />
                    <span>Verify Status</span>
                  </Button>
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
                          {item.subscriptionId ? `Sub: ${item.subscriptionId}` : `Order: ${item.orderId}`}
                          {item.razorpayPaymentId ? ` · Payment: ${item.razorpayPaymentId}` : ''}
                        </div>
                        {item.failureReason && item.status !== 'paid' && (
                          <div className="text-[11px] text-copper">{item.failureReason}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {(item.status === 'created' || item.status === 'pending') &&
                          item.planId !== 'custom' && (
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
