import { prisma } from '@/lib/prisma';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import type { Prisma } from '@prisma/client';
import {
  PREMIUM_CURRENCY,
  PREMIUM_PLAN_ID,
  PREMIUM_PLAN_NAME,
  PREMIUM_PRICE_INR,
  PREMIUM_PRICE_PAISE,
  fetchOrderPaymentsFromGateway,
  fetchVerifiedPaymentFromGateway,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  type GatewayPaymentEntity,
} from './razorpay';

export const FREE_REPOSITORY_LIMIT = 1;
export const PREMIUM_REPOSITORY_LIMIT = 5;

export interface EntitlementSummary {
  planType: 'FREE' | 'PREMIUM';
  planName: 'Free' | 'Premium';
  isPremium: boolean;
  repositoryLimit: number;
  connectedCount: number;
  unlockedCount: number;
  remainingSlots: number;
  upgradePriceInr: number;
  upgradePricePaise: number;
  premiumPurchasedAt: string | null;
  hasPendingPremiumOrder: boolean;
}

export interface RepositorySlotInfo {
  slotNumber: number;
  isLocked: boolean;
  project: {
    id: string;
    name: string;
    githubOwner: string | null;
    githubRepositoryName: string | null;
    isActive: boolean;
    analysisStatus: string;
  } | null;
}

export class RepositoryLimitError extends Error {
  statusCode: number;
  code: 'UPGRADE_REQUIRED' | 'REPOSITORY_LIMIT_REACHED';
  upgradeRequired: boolean;
  entitlement: EntitlementSummary;

  constructor(
    message: string,
    code: 'UPGRADE_REQUIRED' | 'REPOSITORY_LIMIT_REACHED',
    entitlement: EntitlementSummary,
    statusCode = 403
  ) {
    super(message);
    this.name = 'RepositoryLimitError';
    this.statusCode = statusCode;
    this.code = code;
    this.upgradeRequired = code === 'UPGRADE_REQUIRED';
    this.entitlement = entitlement;
  }
}

export class PaymentVerificationError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = 'PAYMENT_VERIFICATION_FAILED') {
    super(message);
    this.name = 'PaymentVerificationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function buildEntitlementFromUser(params: {
  isPremium: boolean;
  repositoryLimit?: number | null;
  connectedCount: number;
  premiumPurchasedAt?: Date | string | null;
  hasPendingPremiumOrder?: boolean;
}): EntitlementSummary {
  const isPremium = Boolean(params.isPremium);
  const repositoryLimit = isPremium
    ? Math.max(PREMIUM_REPOSITORY_LIMIT, Number(params.repositoryLimit || PREMIUM_REPOSITORY_LIMIT))
    : FREE_REPOSITORY_LIMIT;
  const connectedCount = Math.max(0, params.connectedCount);
  const unlockedCount = Math.min(connectedCount, repositoryLimit);

  return {
    planType: isPremium ? 'PREMIUM' : 'FREE',
    planName: isPremium ? 'Premium' : 'Free',
    isPremium,
    repositoryLimit,
    connectedCount,
    unlockedCount,
    remainingSlots: Math.max(0, repositoryLimit - connectedCount),
    upgradePriceInr: PREMIUM_PRICE_INR,
    upgradePricePaise: PREMIUM_PRICE_PAISE,
    premiumPurchasedAt: params.premiumPurchasedAt
      ? new Date(params.premiumPurchasedAt).toISOString()
      : null,
    hasPendingPremiumOrder: Boolean(params.hasPendingPremiumOrder),
  };
}

/**
 * Authoritative database snapshot of the user's plan, repository limit, and 5 slots.
 * Projects are ordered oldest-first (`createdAt asc, id asc`) so Repository 1 is always
 * deterministic and remains unlocked on Free plan while slots 2–5 stay locked until Premium.
 */
export async function getUserRepositoryAccessSnapshot(userId: string) {
  await ensureMarrowNodeSchema();

  const [user, projects, pendingOrderCount] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isPremium: true,
        planType: true,
        repositoryLimit: true,
        premiumPurchasedAt: true,
      },
    }),
    prisma.project.findMany({
      where: { ownerId: userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        githubOwner: true,
        githubRepositoryName: true,
        githubRepositoryId: true,
        isActive: true,
        analysisStatus: true,
        createdAt: true,
      },
    }),
    prisma.paymentOrder.count({
      where: {
        userId,
        planId: PREMIUM_PLAN_ID,
        status: { in: ['created', 'pending'] },
        createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
    }),
  ]);

  const entitlement = buildEntitlementFromUser({
    isPremium: Boolean(user?.isPremium),
    repositoryLimit: user?.repositoryLimit,
    connectedCount: projects.length,
    premiumPurchasedAt: user?.premiumPurchasedAt || null,
    hasPendingPremiumOrder: pendingOrderCount > 0 && !user?.isPremium,
  });

  const projectSlotMap = new Map<string, { slotNumber: number; isLocked: boolean }>();
  projects.forEach((p, idx) => {
    const slotNumber = idx + 1;
    projectSlotMap.set(p.id, {
      slotNumber,
      isLocked: slotNumber > entitlement.repositoryLimit,
    });
  });

  const slots: RepositorySlotInfo[] = Array.from({ length: PREMIUM_REPOSITORY_LIMIT }, (_, idx) => {
    const slotNumber = idx + 1;
    const proj = projects[idx] || null;
    return {
      slotNumber,
      isLocked: slotNumber > entitlement.repositoryLimit,
      project: proj
        ? {
            id: proj.id,
            name: proj.name,
            githubOwner: proj.githubOwner,
            githubRepositoryName: proj.githubRepositoryName,
            isActive: proj.isActive,
            analysisStatus: proj.analysisStatus,
          }
        : null,
    };
  });

  return {
    entitlement,
    projects,
    projectSlotMap,
    slots,
  };
}

/**
 * Enforces repository connection limits before connecting a GitHub repository or creating a project.
 * Reconnecting an already-connected unlocked repository slot is always allowed.
 */
export async function assertCanConnectRepository(
  userId: string,
  target?: {
    githubOwner?: string | null;
    githubRepositoryName?: string | null;
    githubRepositoryId?: string | null;
  }
) {
  const snapshot = await getUserRepositoryAccessSnapshot(userId);
  const { entitlement, projects, projectSlotMap } = snapshot;

  const ownerLower = target?.githubOwner?.trim().toLowerCase();
  const nameLower = target?.githubRepositoryName?.trim().toLowerCase();
  const repoIdStr = target?.githubRepositoryId?.trim();

  const existingMatch = projects.find((p) => {
    if (
      ownerLower &&
      nameLower &&
      p.githubOwner?.toLowerCase() === ownerLower &&
      p.githubRepositoryName?.toLowerCase() === nameLower
    ) {
      return true;
    }
    if (repoIdStr && p.githubRepositoryId === repoIdStr) {
      return true;
    }
    return false;
  });

  if (existingMatch) {
    const slotInfo = projectSlotMap.get(existingMatch.id);
    if (slotInfo && slotInfo.isLocked) {
      throw new RepositoryLimitError(
        `Repository slot ${slotInfo.slotNumber} is locked on the Free plan. Upgrade to Premium (INR ${PREMIUM_PRICE_INR} one-time) to unlock up to ${PREMIUM_REPOSITORY_LIMIT} repositories.`,
        'UPGRADE_REQUIRED',
        entitlement,
        403
      );
    }
    return snapshot;
  }

  if (projects.length >= entitlement.repositoryLimit) {
    if (!entitlement.isPremium) {
      throw new RepositoryLimitError(
        `Free plan allows ${FREE_REPOSITORY_LIMIT} repository. Upgrade to Premium (INR ${PREMIUM_PRICE_INR} one-time) to unlock up to ${PREMIUM_REPOSITORY_LIMIT} repositories.`,
        'UPGRADE_REQUIRED',
        entitlement,
        403
      );
    }

    throw new RepositoryLimitError(
      `Premium plan allows up to ${PREMIUM_REPOSITORY_LIMIT} repositories. Disconnect an existing repository before adding another.`,
      'REPOSITORY_LIMIT_REACHED',
      entitlement,
      403
    );
  }

  return snapshot;
}

/**
 * Enforces that a target project owned by `userId` is within their unlocked repository quota.
 * Prevents bypassing Free plan lock via direct API calls to slots 2–5.
 */
export async function assertProjectUnlocked(userId: string, projectId: string) {
  const snapshot = await getUserRepositoryAccessSnapshot(userId);
  const slotInfo = snapshot.projectSlotMap.get(projectId);

  if (!slotInfo) {
    throw new PaymentVerificationError('Project not found or unauthorized.', 404, 'NOT_FOUND');
  }

  if (slotInfo.isLocked) {
    throw new RepositoryLimitError(
      `This repository (slot ${slotInfo.slotNumber}) is locked on the Free plan. Upgrade to Premium (INR ${PREMIUM_PRICE_INR} one-time) to unlock all ${PREMIUM_REPOSITORY_LIMIT} repositories.`,
      'UPGRADE_REQUIRED',
      snapshot.entitlement,
      403
    );
  }

  return snapshot;
}

/**
 * Atomic and idempotent database transaction helper:
 * Marks PaymentOrder as verified & paid, and grants permanent lifetime Premium (5 repos)
 * ONLY when order is verified as Premium (₹90 = 9000 paise INR) and owned by a user.
 */
export async function finalizeVerifiedPaymentInTx(
  tx: Prisma.TransactionClient,
  params: {
    orderId: string;
    paymentId: string;
    signature?: string | null;
    webhookEventId?: string | null;
    amountPaise: number;
    currency: string;
  }
) {
  const existingOrder = await tx.paymentOrder.findUnique({
    where: { orderId: params.orderId },
  });

  if (!existingOrder) {
    throw new PaymentVerificationError('Payment order record not found.', 404, 'ORDER_NOT_FOUND');
  }

  // Ensure another order hasn't already claimed this exact payment ID
  const duplicatePaymentOrder = await tx.paymentOrder.findFirst({
    where: {
      razorpayPaymentId: params.paymentId,
      orderId: { not: params.orderId },
    },
  });
  if (duplicatePaymentOrder) {
    throw new PaymentVerificationError(
      'Payment ID is already associated with another order.',
      409,
      'DUPLICATE_PAYMENT_ID'
    );
  }

  if (
    Number(params.amountPaise) !== Number(existingOrder.amount) ||
    String(params.currency).toUpperCase() !== String(existingOrder.currency).toUpperCase()
  ) {
    throw new PaymentVerificationError(
      'Payment amount or currency does not match order details.',
      400,
      'AMOUNT_MISMATCH'
    );
  }

  const now = new Date();
  const isPremiumOrder =
    existingOrder.planId === PREMIUM_PLAN_ID &&
    existingOrder.amount === PREMIUM_PRICE_PAISE &&
    existingOrder.currency.toUpperCase() === PREMIUM_CURRENCY &&
    Boolean(existingOrder.userId);

  const shouldGrantEntitlement = isPremiumOrder;

  const updatedOrder = await tx.paymentOrder.update({
    where: { orderId: params.orderId },
    data: {
      status: 'paid',
      verificationStatus: 'verified',
      entitlementGranted: existingOrder.entitlementGranted || shouldGrantEntitlement,
      razorpayPaymentId: params.paymentId,
      ...(params.signature ? { razorpaySignature: params.signature } : {}),
      ...(params.webhookEventId ? { webhookEventId: params.webhookEventId } : {}),
      failureReason: null,
      paidAt: existingOrder.paidAt || now,
      verifiedAt: existingOrder.verifiedAt || now,
    },
  });

  let updatedUser: {
    id: string;
    isPremium: boolean;
    planType: string;
    repositoryLimit: number;
    premiumPurchasedAt: Date | null;
  } | null = null;

  if (shouldGrantEntitlement && existingOrder.userId) {
    const existingUser = await tx.user.findUnique({
      where: { id: existingOrder.userId },
      select: {
        id: true,
        isPremium: true,
        planType: true,
        repositoryLimit: true,
        premiumPurchasedAt: true,
        premiumOrderId: true,
        premiumPaymentId: true,
      },
    });

    if (existingUser) {
      updatedUser = await tx.user.update({
        where: { id: existingUser.id },
        data: {
          planType: 'PREMIUM',
          isPremium: true,
          repositoryLimit: Math.max(
            PREMIUM_REPOSITORY_LIMIT,
            existingUser.repositoryLimit || PREMIUM_REPOSITORY_LIMIT
          ),
          premiumPurchasedAt: existingUser.premiumPurchasedAt || now,
          premiumOrderId: existingUser.premiumOrderId || existingOrder.orderId,
          premiumPaymentId: existingUser.premiumPaymentId || params.paymentId,
        },
        select: {
          id: true,
          isPremium: true,
          planType: true,
          repositoryLimit: true,
          premiumPurchasedAt: true,
        },
      });
    }
  }

  return {
    order: updatedOrder,
    user: updatedUser,
    premiumUnlocked: Boolean(updatedUser?.isPremium),
    alreadyProcessed: existingOrder.status === 'paid' && existingOrder.verificationStatus === 'verified',
  };
}

export type GatewayPaymentFetcher = (
  paymentId: string,
  expectedAmountPaise?: number,
  expectedCurrency?: string
) => Promise<GatewayPaymentEntity>;

/**
 * Verifies a client callback payment end-to-end:
 * 1. Validates HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
 * 2. Validates user ownership if order is tied to a user
 * 3. Cross-checks live payment status, amount, currency & order_id with Razorpay API
 * 4. Runs atomic PostgreSQL transaction to mark paid & unlock Premium (5 repos)
 */
export async function verifyAndFinalizeCheckoutPayment(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  authenticatedUserId?: string | null;
  keySecret?: string;
  fetchPayment?: GatewayPaymentFetcher;
}) {
  await ensureMarrowNodeSchema();

  const isValidSignature = verifyRazorpayPaymentSignature({
    orderId: params.orderId,
    paymentId: params.paymentId,
    signature: params.signature,
    keySecret: params.keySecret,
  });

  if (!isValidSignature) {
    await prisma.paymentOrder
      .updateMany({
        where: {
          orderId: params.orderId,
          status: { not: 'paid' },
        },
        data: {
          status: 'failed',
          verificationStatus: 'failed',
          failureReason: 'Signature verification failed',
        },
      })
      .catch(() => {});

    throw new PaymentVerificationError(
      'Payment signature verification failed. Order was not marked as paid.',
      400,
      'INVALID_SIGNATURE'
    );
  }

  const existingOrder = await prisma.paymentOrder.findUnique({
    where: { orderId: params.orderId },
  });

  if (!existingOrder) {
    throw new PaymentVerificationError(
      'Payment order was not found on server.',
      404,
      'ORDER_NOT_FOUND'
    );
  }

  // Strict user ownership check on user-scoped orders
  if (existingOrder.userId) {
    if (!params.authenticatedUserId) {
      throw new PaymentVerificationError(
        'Authentication required to verify this order.',
        401,
        'UNAUTHORIZED'
      );
    }
    if (existingOrder.userId !== params.authenticatedUserId) {
      throw new PaymentVerificationError(
        'Forbidden: You do not own this payment order.',
        403,
        'FORBIDDEN_ORDER_OWNER'
      );
    }
  }

  // Enforce backend price for Premium orders (₹90 = 9000 paise)
  if (
    existingOrder.planId === PREMIUM_PLAN_ID &&
    (existingOrder.amount !== PREMIUM_PRICE_PAISE ||
      existingOrder.currency.toUpperCase() !== PREMIUM_CURRENCY)
  ) {
    throw new PaymentVerificationError(
      'Invalid Premium order pricing configuration.',
      400,
      'INVALID_PLAN_AMOUNT'
    );
  }

  // Cross-check payment directly with Razorpay API so pending/failed payments NEVER unlock
  const fetcher = params.fetchPayment || fetchVerifiedPaymentFromGateway;
  let gatewayPayment: GatewayPaymentEntity;
  try {
    gatewayPayment = await fetcher(
      params.paymentId,
      existingOrder.amount,
      existingOrder.currency
    );
  } catch (err: any) {
    throw new PaymentVerificationError(
      err?.error?.description ||
        err?.message ||
        'Unable to confirm payment status with Razorpay gateway.',
      502,
      'GATEWAY_VERIFICATION_FAILED'
    );
  }

  if (gatewayPayment.order_id && gatewayPayment.order_id !== params.orderId) {
    throw new PaymentVerificationError(
      'Payment does not match the specified Razorpay order.',
      400,
      'ORDER_PAYMENT_MISMATCH'
    );
  }

  if (
    Number(gatewayPayment.amount) !== Number(existingOrder.amount) ||
    String(gatewayPayment.currency).toUpperCase() !== existingOrder.currency.toUpperCase()
  ) {
    throw new PaymentVerificationError(
      'Paid amount or currency does not match expected order total.',
      400,
      'AMOUNT_MISMATCH'
    );
  }

  if (gatewayPayment.status !== 'captured') {
    if (gatewayPayment.status === 'failed') {
      await prisma.paymentOrder
        .updateMany({
          where: { orderId: params.orderId, status: { not: 'paid' } },
          data: {
            status: 'failed',
            verificationStatus: 'failed',
            razorpayPaymentId: params.paymentId,
            failureReason: gatewayPayment.error_description || 'Payment failed at gateway.',
          },
        })
        .catch(() => {});

      throw new PaymentVerificationError(
        gatewayPayment.error_description || 'Payment failed and was not captured.',
        400,
        'PAYMENT_FAILED'
      );
    }

    await prisma.paymentOrder
      .updateMany({
        where: { orderId: params.orderId, status: { not: 'paid' } },
        data: {
          status: 'pending',
          verificationStatus: 'pending',
          razorpayPaymentId: params.paymentId,
        },
      })
      .catch(() => {});

    throw new PaymentVerificationError(
      `Payment is currently ${gatewayPayment.status} and has not been captured yet.`,
      409,
      'PAYMENT_PENDING'
    );
  }

  return prisma.$transaction((tx) =>
    finalizeVerifiedPaymentInTx(tx, {
      orderId: params.orderId,
      paymentId: params.paymentId,
      signature: params.signature,
      amountPaise: Number(gatewayPayment.amount),
      currency: String(gatewayPayment.currency).toUpperCase(),
    })
  );
}

/**
 * Processes Razorpay webhook events (`payment.captured`, `order.paid`, `payment.failed`)
 * with HMAC verification, duplicate webhook protection, and atomic DB unlock.
 */
export async function processRazorpayWebhook(params: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  eventIdHeader?: string | null;
  webhookSecret?: string;
}) {
  await ensureMarrowNodeSchema();

  const secret =
    params.webhookSecret !== undefined
      ? params.webhookSecret.trim()
      : (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  if (!secret) {
    throw new PaymentVerificationError(
      'RAZORPAY_WEBHOOK_SECRET is not configured on the server.',
      503,
      'WEBHOOK_SECRET_MISSING'
    );
  }

  const validSig = verifyRazorpayWebhookSignature({
    rawBody: params.rawBody,
    signatureHeader: params.signatureHeader,
    webhookSecret: secret,
  });

  if (!validSig) {
    throw new PaymentVerificationError(
      'Invalid Razorpay webhook signature.',
      401,
      'INVALID_WEBHOOK_SIGNATURE'
    );
  }

  let payload: any;
  try {
    payload = JSON.parse(params.rawBody);
  } catch {
    throw new PaymentVerificationError('Invalid JSON webhook payload.', 400, 'INVALID_JSON');
  }

  const eventType = String(payload?.event || '');
  const paymentEntity = payload?.payload?.payment?.entity || null;
  const orderEntity = payload?.payload?.order?.entity || null;

  const orderId = String(paymentEntity?.order_id || orderEntity?.id || '').trim();
  const paymentId = String(paymentEntity?.id || '').trim();
  const amountPaise = Number(paymentEntity?.amount ?? orderEntity?.amount ?? 0);
  const currency = String(paymentEntity?.currency || orderEntity?.currency || 'INR').toUpperCase();

  const eventKey =
    (params.eventIdHeader || '').trim() ||
    `${eventType}:${orderId || 'no_order'}:${paymentId || 'no_payment'}`;

  return prisma.$transaction(async (tx) => {
    const existingDelivery = await tx.paymentWebhookEvent.findUnique({
      where: { eventKey },
    });
    if (existingDelivery) {
      return {
        ok: true,
        duplicate: true,
        eventType,
        orderId: orderId || null,
        paymentId: paymentId || null,
        premiumUnlocked: false,
      };
    }

    await tx.paymentWebhookEvent.create({
      data: {
        eventKey,
        eventType,
        orderId: orderId || null,
        paymentId: paymentId || null,
        status: 'processed',
        payloadJson: payload,
      },
    });

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      if (!orderId || !paymentId) {
        return {
          ok: true,
          duplicate: false,
          ignored: true,
          reason: 'Missing order_id or payment_id in captured payload.',
          eventType,
        };
      }

      const existingOrder = await tx.paymentOrder.findUnique({
        where: { orderId },
      });

      if (!existingOrder) {
        return {
          ok: true,
          duplicate: false,
          ignored: true,
          reason: 'Order not found in MarrowNode database.',
          eventType,
          orderId,
        };
      }

      if (
        Number(amountPaise) !== Number(existingOrder.amount) ||
        currency !== existingOrder.currency.toUpperCase()
      ) {
        await tx.paymentOrder.update({
          where: { orderId },
          data: {
            failureReason: 'Webhook amount/currency mismatch',
          },
        });
        throw new PaymentVerificationError(
          'Webhook amount or currency mismatch.',
          400,
          'AMOUNT_MISMATCH'
        );
      }

      const finalized = await finalizeVerifiedPaymentInTx(tx, {
        orderId,
        paymentId,
        webhookEventId: eventKey,
        amountPaise,
        currency,
      });

      return {
        ok: true,
        duplicate: false,
        eventType,
        orderId,
        paymentId,
        premiumUnlocked: finalized.premiumUnlocked,
      };
    }

    if (eventType === 'payment.failed' && orderId) {
      await tx.paymentOrder.updateMany({
        where: {
          orderId,
          status: { not: 'paid' },
          entitlementGranted: false,
        },
        data: {
          status: 'failed',
          verificationStatus: 'failed',
          ...(paymentId ? { razorpayPaymentId: paymentId } : {}),
          webhookEventId: eventKey,
          failureReason:
            paymentEntity?.error_description ||
            paymentEntity?.error_reason ||
            'Payment failed',
        },
      });

      return {
        ok: true,
        duplicate: false,
        eventType,
        orderId,
        paymentId: paymentId || null,
        premiumUnlocked: false,
      };
    }

    return {
      ok: true,
      duplicate: false,
      ignored: true,
      eventType,
      orderId: orderId || null,
      paymentId: paymentId || null,
      premiumUnlocked: false,
    };
  });
}

export type GatewayOrderPaymentsFetcher = (orderId: string) => Promise<GatewayPaymentEntity[]>;

/**
 * Payment reconciliation & recovery:
 * Checks pending/created orders owned by `userId` against Razorpay's API directly.
 * If payment was captured (e.g., browser closed before verify callback), unlocks Premium immediately.
 */
export async function reconcilePendingPaymentsForUser(params: {
  userId: string;
  orderId?: string | null;
  fetchOrderPayments?: GatewayOrderPaymentsFetcher;
}) {
  await ensureMarrowNodeSchema();

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, isPremium: true, repositoryLimit: true },
  });

  if (!user) {
    throw new PaymentVerificationError('User not found.', 404, 'USER_NOT_FOUND');
  }

  const candidateOrders = await prisma.paymentOrder.findMany({
    where: {
      userId: params.userId,
      ...(params.orderId ? { orderId: params.orderId } : {}),
      planId: PREMIUM_PLAN_ID,
      status: { in: ['created', 'pending'] },
      createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });

  const fetcher = params.fetchOrderPayments || fetchOrderPaymentsFromGateway;
  let recoveredOrderId: string | null = null;
  let recoveredPaymentId: string | null = null;
  let latestStatus: 'paid' | 'pending' | 'failed' | 'none' =
    user.isPremium ? 'paid' : candidateOrders.length === 0 ? 'none' : 'pending';
  let failureReason: string | null = null;

  for (const order of candidateOrders) {
    try {
      const payments = await fetcher(order.orderId);
      const captured = payments.find(
        (p) =>
          p.status === 'captured' &&
          Number(p.amount) === order.amount &&
          String(p.currency).toUpperCase() === order.currency.toUpperCase()
      );

      if (captured) {
        const result = await prisma.$transaction((tx) =>
          finalizeVerifiedPaymentInTx(tx, {
            orderId: order.orderId,
            paymentId: captured.id,
            amountPaise: Number(captured.amount),
            currency: String(captured.currency).toUpperCase(),
          })
        );
        recoveredOrderId = result.order.orderId;
        recoveredPaymentId = captured.id;
        latestStatus = 'paid';
        break;
      }

      const failedAttempt = payments.find((p) => p.status === 'failed');
      if (failedAttempt && payments.every((p) => p.status === 'failed')) {
        failureReason =
          failedAttempt.error_description || failedAttempt.error_reason || 'Payment failed.';
        await prisma.paymentOrder.updateMany({
          where: { orderId: order.orderId, status: { not: 'paid' } },
          data: {
            status: 'failed',
            verificationStatus: 'failed',
            failureReason,
          },
        });
        if (latestStatus !== 'paid') latestStatus = 'failed';
      }
    } catch {
      // Keep status pending if Razorpay gateway temporarily unavailable
    }
  }

  const snapshot = await getUserRepositoryAccessSnapshot(params.userId);
  return {
    recovered: Boolean(recoveredOrderId),
    recoveredOrderId,
    recoveredPaymentId,
    latestStatus: snapshot.entitlement.isPremium ? 'paid' : latestStatus,
    failureReason,
    entitlement: snapshot.entitlement,
    slots: snapshot.slots,
  };
}
