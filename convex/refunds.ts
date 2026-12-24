import { action, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";

type CancelRole = "seller" | "admin" | "beembai_manager";

/**
 * Validate permissions, mark order as cancelled, reverse store escrow if credited,
 * and prepare refund metadata before calling Paystack.
 */
export const prepareCancelOrderInternal = internalMutation({
  args: {
    orderId: v.id("orders"),
    actorRole: v.union(
      v.literal("seller"),
      v.literal("admin"),
      v.literal("beembai_manager"),
    ),
    reason: v.string(),
    includeShippingFee: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("User not found");

    const order = await ctx.db.get(args.orderId);
    if (!order) throw new Error("Order not found");

    if (order.status === "cancelled") {
      throw new Error("Order is already cancelled.");
    }

    const trimmedReason = args.reason.trim();
    if (!trimmedReason) {
      throw new Error("A cancellation reason is required.");
    }

    // Role authorization & state guards
    if (args.actorRole === "seller") {
      if (!order.storeId) {
        throw new Error("Unauthorized: Order does not belong to your store.");
      }
      const store = await ctx.db.get(order.storeId);
      if (!store || store.userId !== userId) {
        throw new Error("Unauthorized access to this store's order.");
      }
      if (order.status === "shipped" || order.status === "delivered") {
        throw new Error(
          `Cannot cancel an order that is already ${order.status}. Please contact Beembai support.`,
        );
      }
      if (order.waybillNumber) {
        throw new Error(
          "Cannot cancel after a GIGL waybill has been generated. Please contact Beembai admin support.",
        );
      }
    } else if (args.actorRole === "beembai_manager") {
      if (!user.isAdmin && !user.isBeembaiManager) {
        throw new Error("Forbidden: Beembai store manager access required.");
      }
      const beembaiStore = await ctx.db
        .query("stores")
        .withIndex("by_slug", (q) => q.eq("slug", "beembai-official"))
        .unique();
      const belongsToBeembai =
        order.isImportOrder ||
        !order.storeId ||
        (beembaiStore && order.storeId === beembaiStore._id);
      if (!belongsToBeembai) {
        throw new Error("Unauthorized access to this order.");
      }
    } else {
      if (!user.isAdmin) {
        throw new Error("Forbidden: Admin access required.");
      }
    }

    const now = Date.now();
    const isPaid = order.paymentStatus === "paid";
    const hasPaystackRef = Boolean(order.paystackReference);

    // Compute refund amount (sellers always refund full order total; admins can optionally exclude shipping if dispatched)
    const itemsSubtotal =
      order.subtotal ??
      order.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const shouldIncludeShipping =
      args.actorRole === "seller" ? true : (args.includeShippingFee ?? true);
    const refundAmount = shouldIncludeShipping
      ? order.totalAmount
      : Math.max(0, itemsSubtotal);

    const actorLabel =
      args.actorRole === "seller"
        ? "seller"
        : args.actorRole === "beembai_manager"
          ? "Beembai store team"
          : "admin";

    const cancelMessage = `Order cancelled by ${actorLabel}. Reason: ${trimmedReason}`;

    await ctx.db.patch(args.orderId, {
      status: "cancelled",
      cancelledBy: args.actorRole,
      cancelledAt: now,
      refundReason: trimmedReason,
      refundAmount: isPaid ? refundAmount : 0,
      refundStatus: isPaid && hasPaystackRef ? "pending" : "none",
      paymentStatus:
        isPaid && hasPaystackRef ? "refund_pending" : order.paymentStatus,
      statusHistory: [
        ...order.statusHistory,
        {
          status: "cancelled",
          timestamp: now,
          message: cancelMessage,
        },
      ],
    });

    // Reverse seller wallet credit (escrow or cleared) idempotently
    if (isPaid && order.storeId && order.isWalletCredited) {
      await ctx.runMutation(
        internal.wallets.reverseOrderCreditOnCancelInternal,
        {
          storeId: order.storeId,
          orderId: args.orderId,
          amount: itemsSubtotal,
          reason: trimmedReason,
        },
      );
    }

    return {
      needsPaystackRefund: isPaid && hasPaystackRef && refundAmount > 0,
      paystackReference: order.paystackReference ?? null,
      refundAmount,
      reason: trimmedReason,
      storeId: order.storeId ?? null,
      actorRole: args.actorRole as CancelRole,
    };
  },
});

/**
 * Validate an admin/manager retry attempt on a failed refund.
 */
export const prepareRetryRefundInternal = internalMutation({
  args: {
    orderId: v.id("orders"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user || (!user.isAdmin && !user.isBeembaiManager)) {
      throw new Error("Forbidden: Admin or manager access required.");
    }

    const order = await ctx.db.get(args.orderId);
    if (!order) throw new Error("Order not found");

    if (order.status !== "cancelled") {
      throw new Error("Only cancelled orders can be refunded.");
    }
    if (order.paymentStatus === "refunded" || order.refundStatus === "processed") {
      throw new Error("This order has already been refunded.");
    }
    if (!order.paystackReference) {
      throw new Error("No Paystack payment reference found on this order.");
    }

    const refundAmount = order.refundAmount ?? order.totalAmount;
    await ctx.db.patch(args.orderId, {
      paymentStatus: "refund_pending",
      refundStatus: "pending",
      refundError: undefined,
    });

    return {
      paystackReference: order.paystackReference,
      refundAmount,
      reason: order.refundReason || "Order cancelled",
      storeId: order.storeId ?? null,
    };
  },
});

/**
 * Record the Paystack refund API outcome on the order and trigger notifications.
 */
export const finalizeRefundResultInternal = internalMutation({
  args: {
    orderId: v.id("orders"),
    outcome: v.union(
      v.literal("processed"),
      v.literal("pending"),
      v.literal("failed"),
    ),
    paystackRefundId: v.optional(v.string()),
    refundAmount: v.number(),
    errorMessage: v.optional(v.string()),
    notifyEmails: v.boolean(),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order) return;

    const now = Date.now();
    const paymentStatus =
      args.outcome === "processed"
        ? ("refunded" as const)
        : args.outcome === "pending"
          ? ("refund_pending" as const)
          : ("refund_failed" as const);

    const historyMessage =
      args.outcome === "processed"
        ? `Paystack refund of ₦${args.refundAmount.toLocaleString()} processed.`
        : args.outcome === "pending"
          ? `Paystack refund of ₦${args.refundAmount.toLocaleString()} initiated and is processing.`
          : `Paystack refund failed: ${args.errorMessage || "Unknown error"}`;

    await ctx.db.patch(args.orderId, {
      paymentStatus,
      refundStatus: args.outcome,
      paystackRefundId: args.paystackRefundId ?? order.paystackRefundId,
      refundError: args.outcome === "failed" ? args.errorMessage : undefined,
      refundedAt: args.outcome === "processed" ? now : order.refundedAt,
      statusHistory: [
        ...order.statusHistory,
        {
          status:
            args.outcome === "failed" ? "refund_failed" : `refund_${args.outcome}`,
          timestamp: now,
          message: historyMessage,
        },
      ],
    });

    if (args.notifyEmails) {
      await ctx.scheduler.runAfter(
        0,
        internal.emails.sendOrderCancelledAndRefundedEmails,
        {
          orderId: args.orderId,
          storeId: order.storeId,
          refundOutcome: args.outcome,
          refundAmount: args.refundAmount,
          reason: order.refundReason || "Order cancelled",
          cancelledBy: order.cancelledBy || "admin",
          errorMessage: args.errorMessage,
        },
      );
    }
  },
});

/**
 * Notify buyer/seller/admin when an unpaid order is cancelled without a Paystack call.
 */
export const notifyUnpaidOrderCancelledInternal = internalMutation({
  args: {
    orderId: v.id("orders"),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order) return;

    await ctx.scheduler.runAfter(
      0,
      internal.emails.sendOrderCancelledAndRefundedEmails,
      {
        orderId: args.orderId,
        storeId: order.storeId,
        refundOutcome: "none",
        refundAmount: 0,
        reason: order.refundReason || "Order cancelled",
        cancelledBy: order.cancelledBy || "admin",
      },
    );
  },
});

/**
 * Handle async Paystack refund webhooks (`refund.processed`, `refund.failed`, `refund.pending`).
 */
export const handleRefundWebhookInternal = internalMutation({
  args: {
    event: v.string(),
    paystackRefundId: v.optional(v.string()),
    transactionReference: v.optional(v.string()),
    amountKobo: v.optional(v.number()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let targetOrder = null;

    if (args.paystackRefundId) {
      const candidates = await ctx.db
        .query("orders")
        .filter((q) => q.eq(q.field("paystackRefundId"), args.paystackRefundId))
        .collect();
      if (candidates.length > 0) {
        targetOrder = candidates[0];
      }
    }

    if (!targetOrder && args.transactionReference) {
      const candidates = await ctx.db
        .query("orders")
        .filter((q) =>
          q.eq(q.field("paystackReference"), args.transactionReference),
        )
        .collect();

      if (candidates.length === 1) {
        targetOrder = candidates[0];
      } else if (candidates.length > 1 && typeof args.amountKobo === "number") {
        const targetNaira = Math.round(args.amountKobo / 100);
        targetOrder =
          candidates.find(
            (o) =>
              o.status === "cancelled" &&
              Math.round(o.refundAmount ?? o.totalAmount) === targetNaira,
          ) ?? null;
      }
    }

    if (!targetOrder) {
      console.warn(
        `[Paystack Refund Webhook]: No matching order found for refundId=${args.paystackRefundId} ref=${args.transactionReference}`,
      );
      return;
    }

    if (
      args.event === "refund.processed" &&
      targetOrder.refundStatus !== "processed"
    ) {
      const now = Date.now();
      const amount = targetOrder.refundAmount ?? targetOrder.totalAmount;
      await ctx.db.patch(targetOrder._id, {
        paymentStatus: "refunded",
        refundStatus: "processed",
        refundError: undefined,
        refundedAt: now,
        statusHistory: [
          ...targetOrder.statusHistory,
          {
            status: "refunded",
            timestamp: now,
            message: `Paystack confirmed refund of ₦${amount.toLocaleString()} settled.`,
          },
        ],
      });
    } else if (
      args.event === "refund.failed" &&
      targetOrder.refundStatus !== "failed"
    ) {
      const now = Date.now();
      const errorMsg = args.reason || "Paystack reported refund failure.";
      await ctx.db.patch(targetOrder._id, {
        paymentStatus: "refund_failed",
        refundStatus: "failed",
        refundError: errorMsg,
        statusHistory: [
          ...targetOrder.statusHistory,
          {
            status: "refund_failed",
            timestamp: now,
            message: `Paystack refund failed: ${errorMsg}`,
          },
        ],
      });
    }
  },
});

async function executePaystackRefund(params: {
  paystackReference: string;
  refundAmount: number;
  reason: string;
  orderId: Id<"orders">;
}): Promise<{
  outcome: "processed" | "pending" | "failed";
  paystackRefundId?: string;
  errorMessage?: string;
}> {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    return {
      outcome: "failed",
      errorMessage: "PAYSTACK_SECRET_KEY is not configured.",
    };
  }

  const amountKobo = Math.round(params.refundAmount * 100);
  if (amountKobo <= 0) {
    return {
      outcome: "failed",
      errorMessage: "Refund amount must be greater than ₦0.",
    };
  }

  try {
    const response = await fetch("https://api.paystack.co/refund", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        transaction: params.paystackReference,
        amount: amountKobo,
        currency: "NGN",
        customer_note: `Refund for Beembai Order #${String(params.orderId).slice(-8).toUpperCase()}: ${params.reason}`,
        merchant_note: `Order cancelled (${params.reason})`,
      }),
    });

    const data = await response.json();

    if (!response.ok || !data.status) {
      return {
        outcome: "failed",
        errorMessage: data.message || "Paystack refund request failed.",
      };
    }

    const refundData = data.data;
    const paystackRefundId = refundData?.id ? String(refundData.id) : undefined;
    const statusStr = String(refundData?.status || "").toLowerCase();

    if (statusStr === "processed") {
      return { outcome: "processed", paystackRefundId };
    }
    if (statusStr === "failed") {
      return {
        outcome: "failed",
        paystackRefundId,
        errorMessage: refundData?.channel_message || "Paystack refund failed.",
      };
    }

    // Paystack often returns "pending" or "processing" for bank/card refunds
    return { outcome: "pending", paystackRefundId };
  } catch (err: any) {
    return {
      outcome: "failed",
      errorMessage: err?.message || "Network error calling Paystack refund API.",
    };
  }
}

/**
 * Cancel an order and refund the buyer via Paystack (called by seller, admin, or Beembai manager).
 */
export const cancelAndRefundOrder = action({
  args: {
    orderId: v.id("orders"),
    actorRole: v.union(
      v.literal("seller"),
      v.literal("admin"),
      v.literal("beembai_manager"),
    ),
    reason: v.string(),
    includeShippingFee: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    success: boolean;
    refundOutcome: "none" | "processed" | "pending" | "failed";
    refundAmount: number;
    paystackRefundId?: string;
    message: string;
  }> => {
    const prep = await ctx.runMutation(
      internal.refunds.prepareCancelOrderInternal,
      {
        orderId: args.orderId,
        actorRole: args.actorRole,
        reason: args.reason,
        includeShippingFee: args.includeShippingFee,
      },
    );

    if (!prep.needsPaystackRefund || !prep.paystackReference) {
      await ctx.runMutation(
        internal.refunds.notifyUnpaidOrderCancelledInternal,
        { orderId: args.orderId },
      );
      return {
        success: true,
        refundOutcome: "none",
        refundAmount: 0,
        message: "Order cancelled (no online payment to refund).",
      };
    }

    const result = await executePaystackRefund({
      paystackReference: prep.paystackReference,
      refundAmount: prep.refundAmount,
      reason: prep.reason,
      orderId: args.orderId,
    });

    await ctx.runMutation(internal.refunds.finalizeRefundResultInternal, {
      orderId: args.orderId,
      outcome: result.outcome,
      paystackRefundId: result.paystackRefundId,
      refundAmount: prep.refundAmount,
      errorMessage: result.errorMessage,
      notifyEmails: true,
    });

    if (result.outcome === "failed") {
      return {
        success: false,
        refundOutcome: "failed",
        refundAmount: prep.refundAmount,
        paystackRefundId: result.paystackRefundId,
        message: `Order cancelled & escrow reversed, but Paystack refund failed: ${result.errorMessage}`,
      };
    }

    return {
      success: true,
      refundOutcome: result.outcome,
      refundAmount: prep.refundAmount,
      paystackRefundId: result.paystackRefundId,
      message:
        result.outcome === "processed"
          ? `Order cancelled and ₦${prep.refundAmount.toLocaleString()} refunded via Paystack.`
          : `Order cancelled and ₦${prep.refundAmount.toLocaleString()} Paystack refund initiated (pending settlement).`,
    };
  },
});

/**
 * Retry a failed Paystack refund on an already-cancelled order (Admin / Beembai Manager).
 */
export const retryRefundOrder = action({
  args: {
    orderId: v.id("orders"),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    success: boolean;
    refundOutcome: "processed" | "pending" | "failed";
    message: string;
  }> => {
    const prep = await ctx.runMutation(
      internal.refunds.prepareRetryRefundInternal,
      { orderId: args.orderId },
    );

    const result = await executePaystackRefund({
      paystackReference: prep.paystackReference,
      refundAmount: prep.refundAmount,
      reason: prep.reason,
      orderId: args.orderId,
    });

    await ctx.runMutation(internal.refunds.finalizeRefundResultInternal, {
      orderId: args.orderId,
      outcome: result.outcome,
      paystackRefundId: result.paystackRefundId,
      refundAmount: prep.refundAmount,
      errorMessage: result.errorMessage,
      notifyEmails: result.outcome !== "failed",
    });

    if (result.outcome === "failed") {
      return {
        success: false,
        refundOutcome: "failed",
        message: `Refund retry failed: ${result.errorMessage}`,
      };
    }

    return {
      success: true,
      refundOutcome: result.outcome,
      message:
        result.outcome === "processed"
          ? `₦${prep.refundAmount.toLocaleString()} refunded via Paystack.`
          : `₦${prep.refundAmount.toLocaleString()} Paystack refund initiated (pending settlement).`,
    };
  },
});
