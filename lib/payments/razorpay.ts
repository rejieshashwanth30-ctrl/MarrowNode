import crypto from 'crypto';
import Razorpay from 'razorpay';
import { z } from 'zod';
import { PRICING_PLANS } from './plans';

export const MIN_RAZORPAY_AMOUNT_PAISE = 100;
export const LIFETIME_PLAN_ID = 'lifetime_5';
export const LIFETIME_PRICE_PAISE = PRICING_PLANS.lifetime_5.pricePaise; // 99900 (₹999)
export const STARTER_PRICE_PAISE = PRICING_PLANS.starter_monthly.pricePaise; // 9000 (₹90)
export const PRO_PRICE_PAISE = PRICING_PLANS.pro_monthly.pricePaise; // 27900 (₹279)
export const PREMIUM_CURRENCY = 'INR';

// Backward-compatible aliases kept cleanly for tests/legacy callers
export const PREMIUM_PLAN_ID = LIFETIME_PLAN_ID;
export const PREMIUM_PLAN_NAME = PRICING_PLANS.lifetime_5.name;
export const PREMIUM_PRICE_INR = PRICING_PLANS.lifetime_5.priceInr;
export const PREMIUM_PRICE_PAISE = LIFETIME_PRICE_PAISE;

const planIdCache = new Map<'starter_monthly' | 'pro_monthly', string>();

export class RazorpayConfigError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'RazorpayConfigError';
    this.statusCode = statusCode;
  }
}

export const CreateOrderRequestSchema = z.object({
  amount: z
    .number({ invalid_type_error: 'Amount must be a number in paise.' })
    .int('Amount must be an integer in paise.')
    .min(
      MIN_RAZORPAY_AMOUNT_PAISE,
      `Amount must be at least ${MIN_RAZORPAY_AMOUNT_PAISE} paise (INR 1.00).`
    ),
  currency: z
    .string()
    .trim()
    .min(3, 'Currency code must be 3 characters.')
    .max(3, 'Currency code must be 3 characters.')
    .optional()
    .default('INR')
    .transform((val) => val.toUpperCase()),
  receipt: z
    .string()
    .trim()
    .min(1)
    .max(40, 'Receipt must be at most 40 characters.')
    .optional(),
  planId: z.string().trim().max(64).optional(),
  planName: z.string().trim().max(120).optional(),
});

export const CreateSubscriptionRequestSchema = z.object({
  planId: z.enum(['starter_monthly', 'pro_monthly']),
});

export const VerifyPaymentRequestSchema = z
  .object({
    razorpay_order_id: z.string().trim().optional(),
    razorpay_subscription_id: z.string().trim().optional(),
    razorpay_payment_id: z.string().trim().min(1, 'razorpay_payment_id is required.'),
    razorpay_signature: z.string().trim().min(1, 'razorpay_signature is required.'),
  })
  .refine(
    (data) => Boolean(data.razorpay_order_id || data.razorpay_subscription_id),
    {
      message: 'Either razorpay_order_id or razorpay_subscription_id is required.',
      path: ['razorpay_order_id'],
    }
  );

export interface GatewayPaymentEntity {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string; // created | authorized | captured | refunded | failed
  error_description?: string | null;
  error_reason?: string | null;
}

export interface GatewaySubscriptionEntity {
  id: string;
  plan_id: string;
  status: string;
  customer_id: string | null;
  start_at?: number | null;
  current_start: number | null;
  current_end: number | null;
  ended_at: number | null;
  short_url: string | null;
}

/**
 * Reads server-side Razorpay credentials from environment variables.
 * Never exposes RAZORPAY_KEY_SECRET to client bundles or HTTP responses.
 */
export function getRazorpayServerCredentials(): { keyId: string; keySecret: string } {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';

  if (!keyId || !keySecret) {
    throw new RazorpayConfigError(
      'Razorpay API credentials are not configured on the server.',
      401
    );
  }

  return { keyId, keySecret };
}

/**
 * Creates a server-side Razorpay SDK instance.
 */
export function createRazorpayClient(): Razorpay {
  const { keyId, keySecret } = getRazorpayServerCredentials();
  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });
}

/**
 * Generates a unique Razorpay-compliant receipt string (max 40 chars).
 */
export function buildOrderReceipt(customReceipt?: string): string {
  const cleaned = (customReceipt || '').trim();
  if (cleaned) {
    return cleaned.slice(0, 40);
  }
  const suffix = crypto.randomBytes(4).toString('hex');
  return `mn_${Date.now()}_${suffix}`.slice(0, 40);
}

/**
 * Computes Razorpay Standard Checkout HMAC-SHA256 signature for One-Time Orders:
 *   HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
 */
export function computeRazorpaySignature(
  orderId: string,
  paymentId: string,
  keySecret: string
): string {
  return crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

/**
 * Computes Razorpay Subscription Checkout HMAC-SHA256 signature:
 *   HMAC-SHA256(payment_id + "|" + subscription_id, KEY_SECRET)
 */
export function computeRazorpaySubscriptionSignature(
  paymentId: string,
  subscriptionId: string,
  keySecret: string
): string {
  return crypto
    .createHmac('sha256', keySecret)
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');
}

function timingSafeHexMatch(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Verifies a Razorpay One-Time Order Checkout payment signature using timing-safe comparison.
 */
export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret?: string;
}): boolean {
  const orderId = params.orderId.trim();
  const paymentId = params.paymentId.trim();
  const signature = params.signature.trim();

  if (!orderId || !paymentId || !signature) {
    return false;
  }

  const secret =
    params.keySecret !== undefined
      ? params.keySecret
      : getRazorpayServerCredentials().keySecret;

  const expected = computeRazorpaySignature(orderId, paymentId, secret);
  return timingSafeHexMatch(expected, signature);
}

/**
 * Verifies a Razorpay Recurring Subscription payment signature using timing-safe comparison.
 */
export function verifyRazorpaySubscriptionSignature(params: {
  paymentId: string;
  subscriptionId: string;
  signature: string;
  keySecret?: string;
}): boolean {
  const paymentId = params.paymentId.trim();
  const subscriptionId = params.subscriptionId.trim();
  const signature = params.signature.trim();

  if (!paymentId || !subscriptionId || !signature) {
    return false;
  }

  const secret =
    params.keySecret !== undefined
      ? params.keySecret
      : getRazorpayServerCredentials().keySecret;

  const expected = computeRazorpaySubscriptionSignature(paymentId, subscriptionId, secret);
  return timingSafeHexMatch(expected, signature);
}

/**
 * Verifies a Razorpay Webhook X-Razorpay-Signature header against the raw request body:
 *   HMAC-SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET)
 */
export function verifyRazorpayWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  webhookSecret?: string;
}): boolean {
  const signature = (params.signatureHeader || '').trim();
  if (!params.rawBody || !signature) {
    return false;
  }

  const secret =
    params.webhookSecret !== undefined
      ? params.webhookSecret.trim()
      : (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  if (!secret) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(params.rawBody)
    .digest('hex');

  return timingSafeHexMatch(expected, signature);
}

/**
 * Resolves (or lazily creates on Razorpay API) a monthly Razorpay Plan ID for Starter (₹90) or Pro (₹279).
 */
export async function ensureRazorpayMonthlyPlanId(
  tier: 'starter_monthly' | 'pro_monthly'
): Promise<string> {
  const envVarName =
    tier === 'starter_monthly'
      ? 'RAZORPAY_PLAN_STARTER_MONTHLY'
      : 'RAZORPAY_PLAN_PRO_MONTHLY';
  const configured = (process.env[envVarName] || '').trim();
  if (configured) {
    return configured;
  }

  const cached = planIdCache.get(tier);
  if (cached) {
    return cached;
  }

  const planSpec = PRICING_PLANS[tier];
  const razorpay = createRazorpayClient();

  // Reuse an existing Razorpay plan matching our exact name & amount if present to keep Razorpay dashboard tidy
  try {
    const existingList: any = await razorpay.plans.all({ count: 25 });
    const items: any[] = Array.isArray(existingList?.items) ? existingList.items : [];
    const matched = items.find(
      (p) =>
        p?.period === 'monthly' &&
        Number(p?.interval) === 1 &&
        Number(p?.item?.amount) === planSpec.pricePaise &&
        String(p?.item?.currency || '').toUpperCase() === 'INR' &&
        String(p?.item?.name || '').includes(planSpec.name)
    );
    if (matched?.id) {
      planIdCache.set(tier, String(matched.id));
      return String(matched.id);
    }
  } catch {
    // Proceed cleanly to plans.create
  }

  const created: any = await razorpay.plans.create({
    period: 'monthly',
    interval: 1,
    item: {
      name: `MarrowNode ${planSpec.name}`,
      amount: planSpec.pricePaise,
      currency: 'INR',
      description: planSpec.tagline,
    },
    notes: {
      planTier: tier,
      repoLimit: String(planSpec.repoLimit),
    },
  });

  if (!created?.id) {
    throw new Error(`Failed to provision Razorpay plan for ${tier}.`);
  }

  planIdCache.set(tier, String(created.id));
  return String(created.id);
}

/**
 * Fetches a payment entity directly from Razorpay API and captures authorized-only payments if needed.
 */
export async function fetchVerifiedPaymentFromGateway(
  paymentId: string,
  expectedAmountPaise?: number,
  expectedCurrency?: string
): Promise<GatewayPaymentEntity> {
  const razorpay = createRazorpayClient();
  const raw: any = await razorpay.payments.fetch(paymentId);

  if (raw && raw.status === 'authorized' && expectedAmountPaise) {
    try {
      const captured: any = await razorpay.payments.capture(
        paymentId,
        expectedAmountPaise,
        expectedCurrency || 'INR'
      );
      return {
        id: String(captured.id || raw.id),
        order_id: captured.order_id ? String(captured.order_id) : raw.order_id || null,
        amount: Number(captured.amount ?? raw.amount),
        currency: String(captured.currency || raw.currency || 'INR').toUpperCase(),
        status: String(captured.status || 'captured'),
        error_description: captured.error_description || null,
        error_reason: captured.error_reason || null,
      };
    } catch {
      // Fall through cleanly with raw payment entity
    }
  }

  return {
    id: String(raw?.id || paymentId),
    order_id: raw?.order_id ? String(raw.order_id) : null,
    amount: Number(raw?.amount ?? 0),
    currency: String(raw?.currency || 'INR').toUpperCase(),
    status: String(raw?.status || 'unknown'),
    error_description: raw?.error_description || null,
    error_reason: raw?.error_reason || null,
  };
}

/**
 * Fetches all payment attempts attached to an order directly from Razorpay API.
 */
export async function fetchOrderPaymentsFromGateway(
  orderId: string
): Promise<GatewayPaymentEntity[]> {
  const razorpay = createRazorpayClient();
  const res: any = await razorpay.orders.fetchPayments(orderId);
  const items = Array.isArray(res?.items) ? res.items : [];

  return items.map((raw: any) => ({
    id: String(raw?.id || ''),
    order_id: raw?.order_id ? String(raw.order_id) : orderId,
    amount: Number(raw?.amount ?? 0),
    currency: String(raw?.currency || 'INR').toUpperCase(),
    status: String(raw?.status || 'unknown'),
    error_description: raw?.error_description || null,
    error_reason: raw?.error_reason || null,
  }));
}

/**
 * Fetches live Razorpay Subscription details from Razorpay API.
 */
export async function fetchSubscriptionFromGateway(
  subscriptionId: string
): Promise<GatewaySubscriptionEntity> {
  const razorpay = createRazorpayClient();
  const raw: any = await razorpay.subscriptions.fetch(subscriptionId);
  return {
    id: String(raw?.id || subscriptionId),
    plan_id: String(raw?.plan_id || ''),
    status: String(raw?.status || 'created'),
    customer_id: raw?.customer_id ? String(raw.customer_id) : null,
    start_at: typeof raw?.start_at === 'number' ? raw.start_at : null,
    current_start: typeof raw?.current_start === 'number' ? raw.current_start : null,
    current_end: typeof raw?.current_end === 'number' ? raw.current_end : null,
    ended_at: typeof raw?.ended_at === 'number' ? raw.ended_at : null,
    short_url: raw?.short_url ? String(raw.short_url) : null,
  };
}

/**
 * Cancels a Razorpay Subscription cleanly (by default at end of current paid cycle).
 */
export async function cancelSubscriptionOnGateway(
  subscriptionId: string,
  cancelAtCycleEnd = true
): Promise<GatewaySubscriptionEntity> {
  const razorpay = createRazorpayClient();
  const raw: any = await razorpay.subscriptions.cancel(
    subscriptionId,
    cancelAtCycleEnd ? 1 : 0
  );
  return {
    id: String(raw?.id || subscriptionId),
    plan_id: String(raw?.plan_id || ''),
    status: String(raw?.status || 'cancelled'),
    customer_id: raw?.customer_id ? String(raw.customer_id) : null,
    start_at: typeof raw?.start_at === 'number' ? raw.start_at : null,
    current_start: typeof raw?.current_start === 'number' ? raw.current_start : null,
    current_end: typeof raw?.current_end === 'number' ? raw.current_end : null,
    ended_at: typeof raw?.ended_at === 'number' ? raw.ended_at : null,
    short_url: raw?.short_url ? String(raw.short_url) : null,
  };
}

/**
 * Maps Razorpay API/SDK errors cleanly to HTTP status codes (401 for auth failures, 500 for API errors)
 * without exposing secret credentials or internal stack traces.
 */
export function classifyRazorpayError(error: unknown): { statusCode: number; message: string } {
  if (error instanceof RazorpayConfigError) {
    return { statusCode: error.statusCode, message: error.message };
  }

  const errObj = error as any;
  const statusCode = typeof errObj?.statusCode === 'number' ? errObj.statusCode : 500;
  const apiDescription =
    typeof errObj?.error?.description === 'string'
      ? errObj.error.description
      : typeof errObj?.message === 'string'
      ? errObj.message
      : 'Razorpay payment service error.';

  const lower = apiDescription.toLowerCase();
  if (
    statusCode === 401 ||
    lower.includes('authentication failed') ||
    lower.includes('unauthorized') ||
    lower.includes('invalid api key')
  ) {
    return {
      statusCode: 401,
      message: 'Razorpay authentication failed. Verify server key credentials.',
    };
  }

  return {
    statusCode: 500,
    message: 'Unable to communicate with Razorpay service. Please try again.',
  };
}
