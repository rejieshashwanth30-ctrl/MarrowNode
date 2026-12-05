import { NextResponse, type NextRequest } from 'next/server';
import {
  PaymentVerificationError,
  processRazorpayWebhook,
} from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * POST /api/razorpay/webhook
 * Authoritative Razorpay Webhook listener (`payment.captured`, `order.paid`, `payment.failed`).
 * Verifies X-Razorpay-Signature against raw payload, guarantees idempotency across retries,
 * and unlocks Premium 5-repo access in an atomic PostgreSQL transaction.
 */
export async function POST(request: NextRequest) {
  let rawBody = '';
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: 'Unable to read webhook payload.' }, { status: 400 });
  }

  const signatureHeader = request.headers.get('x-razorpay-signature');
  const eventIdHeader = request.headers.get('x-razorpay-event-id');

  try {
    const result = await processRazorpayWebhook({
      rawBody,
      signatureHeader,
      eventIdHeader,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof PaymentVerificationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    console.error('[MarrowNode Razorpay Webhook] Error:', (error as any)?.message || error);
    return NextResponse.json(
      { error: 'Internal webhook processing error.' },
      { status: 500 }
    );
  }
}
