import crypto from 'crypto';
import Razorpay from 'razorpay';
import { z } from 'zod';

export const MIN_RAZORPAY_AMOUNT_PAISE = 100;
export const PREMIUM_PLAN_ID = 'premium';
export const PREMIUM_PLAN_NAME = 'Premium';
export const PREMIUM_PRICE_INR = 90;
export const PREMIUM_PRICE_PAISE = 9000;
export const PREMIUM_CURRENCY = 'INR';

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

export const VerifyPaymentRequestSchema = z.object({
  razorpay_order_id: z.string().trim().min(1, 'razorpay_order_id is required.'),
  razorpay_payment_id: z.string().trim().min(1, 'razorpay_payment_id is required.'),
  razorpay_signature: z.string().trim().min(1, 'razorpay_signature is required.'),
});

export interface GatewayPaymentEntity {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string; // created | authorized | captured | refunded | failed
  error_description?: string | null;
  error_reason?: string | null;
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
 * Computes Razorpay Standard Checkout HMAC-SHA256 signature for:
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
 * Verifies a Razorpay Checkout payment signature using timing-safe comparison.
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
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signature, 'utf8');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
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

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signature, 'utf8');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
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
    message: 'Unable to communicate with Razorpay order service. Please try again.',
  };
}
