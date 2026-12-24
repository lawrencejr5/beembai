import {
  internalAction,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type QueryCtx,
} from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  buildAppUrl,
  dedupeEmails,
  getExtraAdminEmails,
  getFromAddress,
  getReplyToAddress,
  getSiteUrl,
  type EmailAlias,
} from "./emailConfig";
import {
  accountStatusUserEmail,
  adminNewOrderEmail,
  adminSellerOrderCancelledEmail,
  customerOrderConfirmedEmail,
  customerPaymentFailedEmail,
  escrowReleasedSellerEmail,
  newReviewSellerEmail,
  orderCancelledAdminAlertEmail,
  orderCancelledCustomerEmail,
  orderStatusUpdatedCustomerEmail,
  orderStatusUpdatedSellerEmail,
  productApprovedSellerEmail,
  productRejectedSellerEmail,
  productSubmittedAdminEmail,
  sellerNewOrderEmail,
  storeApplicationSubmittedAdminEmail,
  storeApplicationSubmittedSellerEmail,
  storeApprovedSellerEmail,
  storeRejectedSellerEmail,
  storeVerificationDecisionSellerEmail,
  storeVerificationSubmittedAdminEmail,
  waybillDispatchedCustomerEmail,
  withdrawalCompletedSellerEmail,
  withdrawalFailedAdminEmail,
  withdrawalFailedSellerEmail,
} from "./emailTemplates";

const BEEMBAI_STORE_SLUG = "beembai-official";
const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_BATCH_URL = "https://api.resend.com/emails/batch";

type EmailJob = {
  alias: EmailAlias;
  to: string[];
  subject: string;
  html: string;
  text: string;
  eventType: string;
  referenceId?: string;
};

type StoreInfo = {
  storeId: Id<"stores">;
  name: string;
  slug: string;
  email: string | null;
  ownerName: string;
  ownerEmail: string | null;
  isBeembaiOfficial: boolean;
};

type AdminEmailsResult = string[];

type OrderSummaryItem = {
  title: string;
  quantity: number;
  price: number;
  color?: string;
  size?: string;
  selectedOptions?: string;
  storeId?: Id<"stores">;
};

type CheckoutOrderRecord = {
  orderId: Id<"orders">;
  storeId: Id<"stores"> | null;
  subtotal: number;
  shippingFee: number;
  totalAmount: number;
  totalCheckoutAmount: number | null;
  shippingMethod: string;
  isImportOrder: boolean;
  addressSummary: string;
  buyerName: string;
  buyerEmail: string | null;
  items: OrderSummaryItem[];
};

type CheckoutEmailData = {
  orders: CheckoutOrderRecord[];
  stores: Record<string, StoreInfo>;
  beembaiStoreEmail: string | null;
  adminEmails: string[];
  beembaiManagerEmails: string[];
} | null;

type SingleOrderEmailData = {
  orderId: Id<"orders">;
  checkoutId: string | null;
  storeId: Id<"stores"> | null;
  status: string;
  paymentStatus: string;
  shippingMethod: string;
  shippingFee: number;
  subtotal: number;
  totalAmount: number;
  isImportOrder: boolean;
  waybillNumber: string | null;
  addressSummary: string;
  buyerName: string;
  buyerEmail: string | null;
  items: OrderSummaryItem[];
  store: StoreInfo | null;
  beembaiStoreEmail: string | null;
  adminEmails: string[];
  beembaiManagerEmails: string[];
} | null;

type StoreEmailData = {
  store: {
    storeId: Id<"stores">;
    name: string;
    slug: string;
    category: string;
    email: string | null;
    location: string;
    taxId: string | null;
    isBeembaiOfficial: boolean;
  };
  owner: {
    name: string;
    email: string | null;
  } | null;
  adminEmails: string[];
} | null;

type ProductEmailData = {
  product: {
    productId: Id<"products">;
    title: string;
    categoryName: string;
    price: number;
  };
  store: StoreInfo | null;
  adminEmails: string[];
} | null;

type WithdrawalEmailData = {
  transaction: {
    transactionId: Id<"walletTransactions">;
    amount: number;
    paystackTransferCode: string | null;
    paystackReference: string | null;
    description: string;
  };
  store: StoreInfo | null;
  walletAvailableBalance: number;
  bankName: string;
  maskedAccount: string;
  adminEmails: string[];
} | null;

type ReviewEmailData = {
  productTitle: string;
  reviewerName: string;
  store: StoreInfo;
} | null;

type UserEmailData = {
  userId: Id<"users">;
  name: string;
  email: string | null;
} | null;

// ── Shared DB Helpers ──────────────────────────────────────────

function formatAddressSummary(address: Doc<"orders">["address"]): string {
  if (address.pickupStationName) {
    return `GIGL Pickup: ${address.pickupStationName}${address.pickupStationAddress ? ` (${address.pickupStationAddress})` : ""}`;
  }
  return [
    address.streetAddress,
    address.apartment,
    address.city,
    address.lga,
    address.stateName,
    address.country,
  ]
    .filter(Boolean)
    .join(", ");
}

async function resolveAdminEmails(ctx: QueryCtx): Promise<string[]> {
  const admins = await ctx.db
    .query("users")
    .withIndex("by_isAdmin", (q) => q.eq("isAdmin", true))
    .collect();

  return dedupeEmails(
    admins.filter((u) => !u.isBanned).map((u) => u.email),
  );
}

async function resolveBeembaiManagerEmails(ctx: QueryCtx): Promise<string[]> {
  const managers = await ctx.db
    .query("users")
    .withIndex("by_isBeembaiManager", (q) => q.eq("isBeembaiManager", true))
    .collect();

  // Exclude full admins (who already get admin alerts) and banned users
  return dedupeEmails(
    managers
      .filter((u) => !u.isBanned && !u.isAdmin)
      .map((u) => u.email),
  );
}

async function resolveStoreInfo(
  ctx: QueryCtx,
  storeId: Id<"stores">,
): Promise<StoreInfo | null> {
  const store = await ctx.db.get(storeId);
  if (!store) return null;
  const owner = store.userId ? await ctx.db.get(store.userId) : null;
  return {
    storeId: store._id,
    name: store.name,
    slug: store.slug,
    email: store.email ?? null,
    ownerName: owner?.name?.trim() || store.name,
    ownerEmail: owner?.email ?? null,
    isBeembaiOfficial: store.slug === BEEMBAI_STORE_SLUG,
  };
}

async function resolveBeembaiStoreEmail(ctx: QueryCtx): Promise<string | null> {
  const beembaiStore = await ctx.db
    .query("stores")
    .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
    .unique();
  return beembaiStore?.email ?? null;
}

function getSellerRecipients(store: StoreInfo | null): string[] {
  if (!store || store.isBeembaiOfficial) return [];
  return dedupeEmails([store.email, store.ownerEmail]);
}

function getAdminRecipients(
  adminEmails: string[],
  beembaiStoreEmail?: string | null,
): string[] {
  return dedupeEmails([
    ...adminEmails,
    ...getExtraAdminEmails(),
    beembaiStoreEmail ?? null,
  ]);
}

function shortOrderRef(orderId: string, checkoutId?: string | null): string {
  if (checkoutId) {
    return checkoutId.slice(-8).toUpperCase();
  }
  return orderId.slice(-8).toUpperCase();
}

// ── Delivery Logging & Resend Transport ────────────────────────

export const logEmailDeliveryInternal = internalMutation({
  args: {
    to: v.array(v.string()),
    from: v.string(),
    alias: v.string(),
    eventType: v.string(),
    subject: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed"), v.literal("skipped")),
    resendId: v.optional(v.string()),
    error: v.optional(v.string()),
    referenceId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<null> => {
    await ctx.db.insert("emailLogs", {
      to: args.to,
      from: args.from,
      alias: args.alias,
      eventType: args.eventType,
      subject: args.subject,
      status: args.status,
      resendId: args.resendId,
      error: args.error,
      referenceId: args.referenceId,
      createdAt: Date.now(),
    });
    return null;
  },
});

async function writeEmailLog(
  ctx: ActionCtx,
  entry: {
    to: string[];
    from: string;
    alias: string;
    eventType: string;
    subject: string;
    status: "sent" | "failed" | "skipped";
    resendId?: string;
    error?: string;
    referenceId?: string;
  },
): Promise<void> {
  try {
    const _logged: null = await ctx.runMutation(
      internal.emails.logEmailDeliveryInternal,
      entry,
    );
    void _logged;
  } catch (logErr) {
    console.error("[Emails] Failed to write emailLogs entry:", logErr);
  }
}

async function deliverEmail(ctx: ActionCtx, job: EmailJob): Promise<void> {
  const to = dedupeEmails(job.to);
  const from = getFromAddress(job.alias);

  if (to.length === 0) {
    await writeEmailLog(ctx, {
      to: [],
      from,
      alias: job.alias,
      eventType: job.eventType,
      subject: job.subject,
      status: "skipped",
      error: "No valid recipient email address",
      referenceId: job.referenceId,
    });
    return;
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.warn(`[Emails] RESEND_API_KEY missing; skipping ${job.eventType} to ${to.join(", ")}`);
    await writeEmailLog(ctx, {
      to,
      from,
      alias: job.alias,
      eventType: job.eventType,
      subject: job.subject,
      status: "skipped",
      error: "RESEND_API_KEY not configured",
      referenceId: job.referenceId,
    });
    return;
  }

  try {
    const response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to,
        reply_to: getReplyToAddress(),
        subject: job.subject,
        html: job.html,
        text: job.text,
      }),
    });

    const rawText = await response.text();
    let parsed: { id?: string; message?: string; error?: { message?: string } } = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      // keep rawText fallback
    }

    if (!response.ok) {
      const errMsg =
        parsed?.message ||
        parsed?.error?.message ||
        `HTTP ${response.status}: ${rawText.slice(0, 300)}`;
      console.error(`[Emails] Resend error (${job.eventType}):`, errMsg);
      await writeEmailLog(ctx, {
        to,
        from,
        alias: job.alias,
        eventType: job.eventType,
        subject: job.subject,
        status: "failed",
        error: errMsg,
        referenceId: job.referenceId,
      });
      return;
    }

    await writeEmailLog(ctx, {
      to,
      from,
      alias: job.alias,
      eventType: job.eventType,
      subject: job.subject,
      status: "sent",
      resendId: parsed?.id,
      referenceId: job.referenceId,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Emails] Network exception (${job.eventType}):`, errMsg);
    await writeEmailLog(ctx, {
      to,
      from,
      alias: job.alias,
      eventType: job.eventType,
      subject: job.subject,
      status: "failed",
      error: errMsg,
      referenceId: job.referenceId,
    });
  }
}

async function deliverBatchEmails(ctx: ActionCtx, jobs: EmailJob[]): Promise<void> {
  const readyJobs: Array<EmailJob & { to: string[]; from: string }> = [];

  for (const job of jobs) {
    const to = dedupeEmails(job.to);
    const from = getFromAddress(job.alias);
    if (to.length === 0) {
      await writeEmailLog(ctx, {
        to: [],
        from,
        alias: job.alias,
        eventType: job.eventType,
        subject: job.subject,
        status: "skipped",
        error: "No valid recipient email address",
        referenceId: job.referenceId,
      });
      continue;
    }
    readyJobs.push({ ...job, to, from });
  }

  if (readyJobs.length === 0) return;
  if (readyJobs.length === 1) {
    await deliverEmail(ctx, readyJobs[0]);
    return;
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.warn(`[Emails] RESEND_API_KEY missing; skipping batch of ${readyJobs.length} emails`);
    for (const job of readyJobs) {
      await writeEmailLog(ctx, {
        to: job.to,
        from: job.from,
        alias: job.alias,
        eventType: job.eventType,
        subject: job.subject,
        status: "skipped",
        error: "RESEND_API_KEY not configured",
        referenceId: job.referenceId,
      });
    }
    return;
  }

  const replyTo = getReplyToAddress();
  const CHUNK_SIZE = 100;

  for (let i = 0; i < readyJobs.length; i += CHUNK_SIZE) {
    const chunk = readyJobs.slice(i, i + CHUNK_SIZE);
    try {
      const response = await fetch(RESEND_BATCH_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(
          chunk.map((job) => ({
            from: job.from,
            to: job.to,
            reply_to: replyTo,
            subject: job.subject,
            html: job.html,
            text: job.text,
          })),
        ),
      });

      const rawText = await response.text();
      let parsed: { data?: Array<{ id?: string }>; message?: string } = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        // keep rawText fallback
      }

      if (!response.ok) {
        const errMsg =
          parsed?.message || `HTTP ${response.status}: ${rawText.slice(0, 300)}`;
        console.error("[Emails] Resend batch error:", errMsg);
        for (const job of chunk) {
          await writeEmailLog(ctx, {
            to: job.to,
            from: job.from,
            alias: job.alias,
            eventType: job.eventType,
            subject: job.subject,
            status: "failed",
            error: errMsg,
            referenceId: job.referenceId,
          });
        }
        continue;
      }

      const ids = Array.isArray(parsed?.data) ? parsed.data : [];
      for (let idx = 0; idx < chunk.length; idx++) {
        const job = chunk[idx];
        await writeEmailLog(ctx, {
          to: job.to,
          from: job.from,
          alias: job.alias,
          eventType: job.eventType,
          subject: job.subject,
          status: "sent",
          resendId: ids[idx]?.id,
          referenceId: job.referenceId,
        });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error("[Emails] Resend batch network exception:", errMsg);
      for (const job of chunk) {
        await writeEmailLog(ctx, {
          to: job.to,
          from: job.from,
          alias: job.alias,
          eventType: job.eventType,
          subject: job.subject,
          status: "failed",
          error: errMsg,
          referenceId: job.referenceId,
        });
      }
    }
  }
}

// ── Internal Hydration Queries ─────────────────────────────────

export const getAdminEmailsInternal = internalQuery({
  args: {},
  handler: async (ctx): Promise<AdminEmailsResult> => {
    return await resolveAdminEmails(ctx);
  },
});

export const getCheckoutEmailDataInternal = internalQuery({
  args: { checkoutId: v.string() },
  handler: async (ctx, args): Promise<CheckoutEmailData> => {
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_checkoutId", (q) => q.eq("checkoutId", args.checkoutId))
      .collect();

    if (orders.length === 0) return null;

    const storeMap: Record<string, StoreInfo> = {};
    const storeIdSet = new Set<Id<"stores">>();

    for (const order of orders) {
      if (order.storeId) storeIdSet.add(order.storeId);
      for (const item of order.items) {
        if (item.storeId) storeIdSet.add(item.storeId);
      }
    }

    await Promise.all(
      Array.from(storeIdSet).map(async (sid) => {
        const info = await resolveStoreInfo(ctx, sid);
        if (info) storeMap[String(sid)] = info;
      }),
    );

    const hydratedOrders: CheckoutOrderRecord[] = await Promise.all(
      orders.map(async (order) => {
        const buyer = order.userId ? await ctx.db.get(order.userId) : null;
        const subtotal =
          order.subtotal ??
          order.items.reduce((sum, item) => sum + item.price * item.quantity, 0);

        return {
          orderId: order._id,
          storeId: order.storeId ?? null,
          subtotal,
          shippingFee: order.shippingFee,
          totalAmount: order.totalAmount,
          totalCheckoutAmount: order.totalCheckoutAmount ?? null,
          shippingMethod: order.shippingMethod,
          isImportOrder: Boolean(order.isImportOrder),
          addressSummary: formatAddressSummary(order.address),
          buyerName: buyer?.name?.trim() || order.address.fullName || "Customer",
          buyerEmail: order.email ?? buyer?.email ?? null,
          items: order.items.map((item) => ({
            title: item.title,
            quantity: item.quantity,
            price: item.price,
            color: item.color,
            size: item.size,
            selectedOptions: item.selectedOptions,
            storeId: item.storeId,
          })),
        };
      }),
    );

    const [beembaiStoreEmail, adminEmails, beembaiManagerEmails] =
      await Promise.all([
        resolveBeembaiStoreEmail(ctx),
        resolveAdminEmails(ctx),
        resolveBeembaiManagerEmails(ctx),
      ]);

    return {
      orders: hydratedOrders,
      stores: storeMap,
      beembaiStoreEmail,
      adminEmails,
      beembaiManagerEmails,
    };
  },
});

export const getSingleOrderEmailDataInternal = internalQuery({
  args: {
    orderId: v.id("orders"),
    storeId: v.optional(v.id("stores")),
  },
  handler: async (ctx, args): Promise<SingleOrderEmailData> => {
    const order = await ctx.db.get(args.orderId);
    if (!order) return null;

    const buyer = order.userId ? await ctx.db.get(order.userId) : null;
    const effectiveStoreId = args.storeId ?? order.storeId;
    const store = effectiveStoreId
      ? await resolveStoreInfo(ctx, effectiveStoreId)
      : null;

    const [beembaiStoreEmail, adminEmails, beembaiManagerEmails] =
      await Promise.all([
        resolveBeembaiStoreEmail(ctx),
        resolveAdminEmails(ctx),
        resolveBeembaiManagerEmails(ctx),
      ]);

    const relevantItems = effectiveStoreId
      ? order.items.filter((i) => i.storeId === effectiveStoreId || !order.storeId)
      : order.items;
    const subtotal =
      order.subtotal ??
      relevantItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

    return {
      orderId: order._id,
      checkoutId: order.checkoutId ?? null,
      storeId: effectiveStoreId ?? null,
      status: order.status,
      paymentStatus: order.paymentStatus,
      shippingMethod: order.shippingMethod,
      shippingFee: order.shippingFee,
      subtotal,
      totalAmount: order.totalAmount,
      isImportOrder: Boolean(order.isImportOrder),
      waybillNumber: order.waybillNumber ?? null,
      addressSummary: formatAddressSummary(order.address),
      buyerName: buyer?.name?.trim() || order.address.fullName || "Customer",
      buyerEmail: order.email ?? buyer?.email ?? null,
      items: relevantItems.map((item) => ({
        title: item.title,
        quantity: item.quantity,
        price: item.price,
        color: item.color,
        size: item.size,
        selectedOptions: item.selectedOptions,
        storeId: item.storeId,
      })),
      store,
      beembaiStoreEmail,
      adminEmails,
      beembaiManagerEmails,
    };
  },
});

export const getStoreEmailDataInternal = internalQuery({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args): Promise<StoreEmailData> => {
    const store = await ctx.db.get(args.storeId);
    if (!store) return null;

    const owner = store.userId ? await ctx.db.get(store.userId) : null;
    const adminEmails = await resolveAdminEmails(ctx);
    const location = [store.city, store.stateName, store.country]
      .filter(Boolean)
      .join(", ");

    return {
      store: {
        storeId: store._id,
        name: store.name,
        slug: store.slug,
        category: store.category,
        email: store.email ?? null,
        location: location || "Nigeria",
        taxId: store.taxId ?? null,
        isBeembaiOfficial: store.slug === BEEMBAI_STORE_SLUG,
      },
      owner: owner
        ? {
            name: owner.name?.trim() || store.name,
            email: owner.email ?? null,
          }
        : null,
      adminEmails,
    };
  },
});

export const getProductEmailDataInternal = internalQuery({
  args: { productId: v.id("products") },
  handler: async (ctx, args): Promise<ProductEmailData> => {
    const product = await ctx.db.get(args.productId);
    if (!product) return null;

    const store = product.storeId
      ? await resolveStoreInfo(ctx, product.storeId)
      : null;
    const adminEmails = await resolveAdminEmails(ctx);

    return {
      product: {
        productId: product._id,
        title: product.title,
        categoryName: product.categoryName,
        price: product.price,
      },
      store,
      adminEmails,
    };
  },
});

export const getWithdrawalEmailDataInternal = internalQuery({
  args: {
    transactionId: v.id("walletTransactions"),
    storeId: v.optional(v.id("stores")),
  },
  handler: async (ctx, args): Promise<WithdrawalEmailData> => {
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) return null;

    const targetStoreId = args.storeId ?? tx.storeId;
    const [storeDoc, storeInfo, wallet, adminEmails] = await Promise.all([
      ctx.db.get(targetStoreId),
      resolveStoreInfo(ctx, targetStoreId),
      ctx.db
        .query("storeWallets")
        .withIndex("by_storeId", (q) => q.eq("storeId", targetStoreId))
        .first(),
      resolveAdminEmails(ctx),
    ]);

    const accountNumber = storeDoc?.accountNumber ?? "";
    const maskedAccount =
      accountNumber.length >= 4 ? `••••${accountNumber.slice(-4)}` : "Configured Account";

    return {
      transaction: {
        transactionId: tx._id,
        amount: tx.amount,
        paystackTransferCode: tx.paystackTransferCode ?? null,
        paystackReference: tx.paystackReference ?? null,
        description: tx.description,
      },
      store: storeInfo,
      walletAvailableBalance: wallet?.availableBalance ?? 0,
      bankName: storeDoc?.bankName || "Bank",
      maskedAccount,
      adminEmails,
    };
  },
});

export const getReviewEmailDataInternal = internalQuery({
  args: {
    productId: v.id("products"),
    storeId: v.id("stores"),
    reviewerUserId: v.id("users"),
  },
  handler: async (ctx, args): Promise<ReviewEmailData> => {
    const [product, store, reviewer] = await Promise.all([
      ctx.db.get(args.productId),
      resolveStoreInfo(ctx, args.storeId),
      ctx.db.get(args.reviewerUserId),
    ]);
    if (!product || !store) return null;

    return {
      productTitle: product.title,
      reviewerName: reviewer?.name?.trim() || "Verified Customer",
      store,
    };
  },
});

export const getUserEmailDataInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<UserEmailData> => {
    const user = await ctx.db.get(args.userId);
    if (!user) return null;

    return {
      userId: user._id,
      name: user.name?.trim() || "Beembai User",
      email: user.email ?? null,
    };
  },
});

// ── Notification Dispatch Actions ──────────────────────────────

export const sendCheckoutPaidEmails = internalAction({
  args: {
    checkoutId: v.string(),
    paystackReference: v.string(),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: CheckoutEmailData = await ctx.runQuery(
      internal.emails.getCheckoutEmailDataInternal,
      { checkoutId: args.checkoutId },
    );
    if (!data || data.orders.length === 0) return null;

    const primary = data.orders[0];
    const checkoutRef = args.checkoutId.slice(-8).toUpperCase();
    const totalShippingFee = data.orders.reduce((sum, o) => sum + o.shippingFee, 0);
    const totalCheckoutAmount =
      primary.totalCheckoutAmount ??
      data.orders.reduce((sum, o) => sum + o.totalAmount, 0);

    const jobs: EmailJob[] = [];

    // 1. Consolidated customer order confirmation
    const customerGroups = data.orders.map((order) => {
      const store = order.storeId ? data.stores[String(order.storeId)] : null;
      return {
        storeName: store?.name ?? "Beembai Official",
        isImportOrder: order.isImportOrder,
        subtotal: order.subtotal,
        items: order.items,
      };
    });

    if (primary.buyerEmail) {
      const tpl = customerOrderConfirmedEmail({
        customerName: primary.buyerName,
        checkoutRef,
        paystackReference: args.paystackReference,
        totalAmount: totalCheckoutAmount,
        shippingFee: totalShippingFee,
        shippingMethod: primary.shippingMethod,
        addressSummary: primary.addressSummary,
        storeGroups: customerGroups,
        ordersUrl: buildAppUrl("/orders"),
      });
      jobs.push({
        alias: "orders",
        to: [primary.buyerEmail],
        ...tpl,
        eventType: "checkout_paid_customer",
        referenceId: args.checkoutId,
      });
    }

    // 2. One email per non-Beembai seller store, and collect Beembai/Import orders for store managers
    let hasBeembaiOrImport = false;
    let beembaiOrderIdForAdmin: Id<"orders"> | null = null;
    const beembaiManagerOrders: CheckoutOrderRecord[] = [];

    const adminStoreSummaries = data.orders.map((order) => {
      const store = order.storeId ? data.stores[String(order.storeId)] : null;
      const isBeembaiOfficial = !order.storeId || Boolean(store?.isBeembaiOfficial);
      if (isBeembaiOfficial || order.isImportOrder) {
        hasBeembaiOrImport = true;
        beembaiManagerOrders.push(order);
        if (!beembaiOrderIdForAdmin) {
          beembaiOrderIdForAdmin = order.orderId;
        }
      }

      if (!isBeembaiOfficial && store) {
        const sellerRecipients = getSellerRecipients(store);
        const tpl = sellerNewOrderEmail({
          storeName: store.name,
          orderId: String(order.orderId),
          shortRef: shortOrderRef(String(order.orderId), args.checkoutId),
          buyerName: order.buyerName,
          destination: order.addressSummary,
          shippingMethod: order.shippingMethod,
          items: order.items,
          subtotal: order.subtotal,
          orderUrl: buildAppUrl(`/sell/orders/${order.orderId}`),
        });
        jobs.push({
          alias: "sellers",
          to: sellerRecipients,
          ...tpl,
          eventType: "checkout_paid_seller",
          referenceId: String(order.orderId),
        });
      }

      return {
        storeName: store?.name ?? "Beembai Official",
        isBeembaiOfficial,
        isImportOrder: order.isImportOrder,
        subtotal: order.subtotal,
        itemCount: order.items.reduce((sum, i) => sum + i.quantity, 0),
      };
    });

    // 2b. Notify non-admin Beembai Official Store Managers for Beembai/Import orders ONLY
    if (
      beembaiManagerOrders.length > 0 &&
      data.beembaiManagerEmails.length > 0
    ) {
      for (const order of beembaiManagerOrders) {
        const managerTpl = sellerNewOrderEmail({
          storeName: order.isImportOrder
            ? "Beembai Official (Foreign Import)"
            : "Beembai Official",
          orderId: String(order.orderId),
          shortRef: shortOrderRef(String(order.orderId), args.checkoutId),
          buyerName: order.buyerName,
          destination: order.addressSummary,
          shippingMethod: order.shippingMethod,
          items: order.items,
          subtotal: order.subtotal,
          orderUrl: buildAppUrl(`/official-store/orders/${order.orderId}`),
        });
        jobs.push({
          alias: "sellers",
          to: data.beembaiManagerEmails,
          ...managerTpl,
          eventType: "checkout_paid_beembai_manager",
          referenceId: String(order.orderId),
        });
      }
    }

    // 3. Admin alert on ALL paid orders (flagging Beembai/Import orders)
    const adminActionUrl = beembaiOrderIdForAdmin
      ? buildAppUrl(`/admin/beembai/orders/${beembaiOrderIdForAdmin}`)
      : buildAppUrl(`/admin/orders/${primary.orderId}`);
    const adminTpl = adminNewOrderEmail({
      checkoutRef,
      paystackReference: args.paystackReference,
      buyerName: primary.buyerName,
      buyerEmail: primary.buyerEmail ?? "Guest",
      totalAmount: totalCheckoutAmount,
      hasBeembaiOrImport,
      storeSummaries: adminStoreSummaries,
      actionUrl: adminActionUrl,
    });

    jobs.push({
      alias: "admin",
      to: getAdminRecipients(
        data.adminEmails,
        hasBeembaiOrImport ? data.beembaiStoreEmail : null,
      ),
      ...adminTpl,
      eventType: "checkout_paid_admin",
      referenceId: args.checkoutId,
    });

    await deliverBatchEmails(ctx, jobs);
    return null;
  },
});

export const sendOrderPaidEmails = internalAction({
  args: {
    orderId: v.id("orders"),
    paystackReference: v.string(),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: SingleOrderEmailData = await ctx.runQuery(
      internal.emails.getSingleOrderEmailDataInternal,
      { orderId: args.orderId },
    );
    if (!data) return null;

    const shortRef = shortOrderRef(String(data.orderId), data.checkoutId);
    const jobs: EmailJob[] = [];

    if (data.buyerEmail) {
      const tpl = customerOrderConfirmedEmail({
        customerName: data.buyerName,
        checkoutRef: shortRef,
        paystackReference: args.paystackReference,
        totalAmount: data.totalAmount,
        shippingFee: data.shippingFee,
        shippingMethod: data.shippingMethod,
        addressSummary: data.addressSummary,
        storeGroups: [
          {
            storeName: data.store?.name ?? "Beembai Official",
            isImportOrder: data.isImportOrder,
            subtotal: data.subtotal,
            items: data.items,
          },
        ],
        ordersUrl: buildAppUrl("/orders"),
      });
      jobs.push({
        alias: "orders",
        to: [data.buyerEmail],
        ...tpl,
        eventType: "order_paid_customer",
        referenceId: String(data.orderId),
      });
    }

    const isBeembaiOfficial = !data.storeId || Boolean(data.store?.isBeembaiOfficial);
    const hasBeembaiOrImport = isBeembaiOfficial || data.isImportOrder;

    if (!isBeembaiOfficial && data.store) {
      const sellerTpl = sellerNewOrderEmail({
        storeName: data.store.name,
        orderId: String(data.orderId),
        shortRef,
        buyerName: data.buyerName,
        destination: data.addressSummary,
        shippingMethod: data.shippingMethod,
        items: data.items,
        subtotal: data.subtotal,
        orderUrl: buildAppUrl(`/sell/orders/${data.orderId}`),
      });
      jobs.push({
        alias: "sellers",
        to: getSellerRecipients(data.store),
        ...sellerTpl,
        eventType: "order_paid_seller",
        referenceId: String(data.orderId),
      });
    } else if (hasBeembaiOrImport && data.beembaiManagerEmails.length > 0) {
      const managerTpl = sellerNewOrderEmail({
        storeName: data.isImportOrder
          ? "Beembai Official (Foreign Import)"
          : "Beembai Official",
        orderId: String(data.orderId),
        shortRef,
        buyerName: data.buyerName,
        destination: data.addressSummary,
        shippingMethod: data.shippingMethod,
        items: data.items,
        subtotal: data.subtotal,
        orderUrl: buildAppUrl(`/official-store/orders/${data.orderId}`),
      });
      jobs.push({
        alias: "sellers",
        to: data.beembaiManagerEmails,
        ...managerTpl,
        eventType: "order_paid_beembai_manager",
        referenceId: String(data.orderId),
      });
    }

    const adminTpl = adminNewOrderEmail({
      checkoutRef: shortRef,
      paystackReference: args.paystackReference,
      buyerName: data.buyerName,
      buyerEmail: data.buyerEmail ?? "Guest",
      totalAmount: data.totalAmount,
      hasBeembaiOrImport,
      storeSummaries: [
        {
          storeName: data.store?.name ?? "Beembai Official",
          isBeembaiOfficial,
          isImportOrder: data.isImportOrder,
          subtotal: data.subtotal,
          itemCount: data.items.reduce((sum, i) => sum + i.quantity, 0),
        },
      ],
      actionUrl: hasBeembaiOrImport
        ? buildAppUrl(`/admin/beembai/orders/${data.orderId}`)
        : buildAppUrl(`/admin/orders/${data.orderId}`),
    });

    jobs.push({
      alias: "admin",
      to: getAdminRecipients(
        data.adminEmails,
        hasBeembaiOrImport ? data.beembaiStoreEmail : null,
      ),
      ...adminTpl,
      eventType: "order_paid_admin",
      referenceId: String(data.orderId),
    });

    await deliverBatchEmails(ctx, jobs);
    return null;
  },
});

export const sendPaymentFailedEmail = internalAction({
  args: {
    checkoutId: v.optional(v.string()),
    orderId: v.optional(v.id("orders")),
  },
  handler: async (ctx, args): Promise<null> => {
    if (args.checkoutId) {
      const data: CheckoutEmailData = await ctx.runQuery(
        internal.emails.getCheckoutEmailDataInternal,
        { checkoutId: args.checkoutId },
      );
      if (!data || data.orders.length === 0) return null;
      const primary = data.orders[0];
      if (!primary.buyerEmail) return null;

      const totalAmount =
        primary.totalCheckoutAmount ??
        data.orders.reduce((sum, o) => sum + o.totalAmount, 0);
      const tpl = customerPaymentFailedEmail({
        customerName: primary.buyerName,
        reference: args.checkoutId.slice(-8).toUpperCase(),
        amount: totalAmount,
        ordersUrl: buildAppUrl("/orders"),
      });

      await deliverEmail(ctx, {
        alias: "orders",
        to: [primary.buyerEmail],
        ...tpl,
        eventType: "payment_failed_customer",
        referenceId: args.checkoutId,
      });
      return null;
    }

    if (args.orderId) {
      const data: SingleOrderEmailData = await ctx.runQuery(
        internal.emails.getSingleOrderEmailDataInternal,
        { orderId: args.orderId },
      );
      if (!data || !data.buyerEmail) return null;

      const tpl = customerPaymentFailedEmail({
        customerName: data.buyerName,
        reference: shortOrderRef(String(data.orderId), data.checkoutId),
        amount: data.totalAmount,
        ordersUrl: buildAppUrl("/orders"),
      });

      await deliverEmail(ctx, {
        alias: "orders",
        to: [data.buyerEmail],
        ...tpl,
        eventType: "payment_failed_customer",
        referenceId: String(data.orderId),
      });
    }
    return null;
  },
});

export const sendOrderStatusUpdateEmails = internalAction({
  args: {
    orderId: v.id("orders"),
    status: v.union(
      v.literal("placed"),
      v.literal("processing"),
      v.literal("shipped"),
      v.literal("delivered"),
      v.literal("cancelled"),
    ),
    message: v.string(),
    storeId: v.optional(v.id("stores")),
    updatedBy: v.union(v.literal("seller"), v.literal("admin")),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: SingleOrderEmailData = await ctx.runQuery(
      internal.emails.getSingleOrderEmailDataInternal,
      { orderId: args.orderId, storeId: args.storeId },
    );
    if (!data) return null;

    const shortRef = shortOrderRef(String(data.orderId), data.checkoutId);
    const storeName = data.store?.name ?? "Beembai Official";
    const isBeembaiOfficial = !data.storeId || Boolean(data.store?.isBeembaiOfficial);
    const jobs: EmailJob[] = [];

    if (data.buyerEmail) {
      const customerTpl = orderStatusUpdatedCustomerEmail({
        customerName: data.buyerName,
        storeName,
        shortRef,
        status: args.status,
        message: args.message,
        waybillNumber: data.waybillNumber ?? undefined,
        ordersUrl: buildAppUrl("/orders"),
      });
      jobs.push({
        alias: "orders",
        to: [data.buyerEmail],
        ...customerTpl,
        eventType: `order_status_${args.status}_customer`,
        referenceId: String(data.orderId),
      });
    }

    if (args.updatedBy === "admin" && !isBeembaiOfficial && data.store) {
      const sellerTpl = orderStatusUpdatedSellerEmail({
        storeName: data.store.name,
        shortRef,
        status: args.status,
        message: args.message,
        orderUrl: buildAppUrl(`/sell/orders/${data.orderId}`),
      });
      jobs.push({
        alias: "sellers",
        to: getSellerRecipients(data.store),
        ...sellerTpl,
        eventType: `order_status_${args.status}_seller`,
        referenceId: String(data.orderId),
      });
    }

    if (
      args.updatedBy === "seller" &&
      args.status === "cancelled" &&
      data.paymentStatus === "paid"
    ) {
      const adminTpl = adminSellerOrderCancelledEmail({
        storeName,
        shortRef,
        buyerName: data.buyerName,
        amount: data.totalAmount,
        message: args.message,
        orderUrl: buildAppUrl(`/admin/orders/${data.orderId}`),
      });
      jobs.push({
        alias: "admin",
        to: getAdminRecipients(data.adminEmails),
        ...adminTpl,
        eventType: "seller_order_cancelled_admin",
        referenceId: String(data.orderId),
      });
    }

    await deliverBatchEmails(ctx, jobs);
    return null;
  },
});

export const sendOrderCancelledAndRefundedEmails = internalAction({
  args: {
    orderId: v.id("orders"),
    storeId: v.optional(v.id("stores")),
    refundOutcome: v.union(
      v.literal("none"),
      v.literal("processed"),
      v.literal("pending"),
      v.literal("failed"),
    ),
    refundAmount: v.number(),
    reason: v.string(),
    cancelledBy: v.union(
      v.literal("seller"),
      v.literal("admin"),
      v.literal("beembai_manager"),
    ),
    errorMessage: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: SingleOrderEmailData = await ctx.runQuery(
      internal.emails.getSingleOrderEmailDataInternal,
      { orderId: args.orderId, storeId: args.storeId },
    );
    if (!data) return null;

    const shortRef = shortOrderRef(String(data.orderId), data.checkoutId);
    const storeName = data.store?.name ?? "Beembai Official";
    const isBeembaiOfficial =
      !data.storeId || Boolean(data.store?.isBeembaiOfficial);
    const jobs: EmailJob[] = [];

    if (data.buyerEmail) {
      const customerTpl = orderCancelledCustomerEmail({
        customerName: data.buyerName,
        storeName,
        shortRef,
        reason: args.reason,
        refundOutcome: args.refundOutcome,
        refundAmount: args.refundAmount,
        items: data.items,
        ordersUrl: buildAppUrl("/orders"),
      });
      jobs.push({
        alias: "orders",
        to: [data.buyerEmail],
        ...customerTpl,
        eventType: "order_cancelled_refund_customer",
        referenceId: String(data.orderId),
      });
    }

    if (args.cancelledBy !== "seller" && !isBeembaiOfficial && data.store) {
      const sellerTpl = orderStatusUpdatedSellerEmail({
        storeName: data.store.name,
        shortRef,
        status: "cancelled",
        message: `Order cancelled by ${args.cancelledBy === "beembai_manager" ? "Beembai team" : "admin"}. Reason: ${args.reason}`,
        orderUrl: buildAppUrl(`/sell/orders/${data.orderId}`),
      });
      jobs.push({
        alias: "sellers",
        to: getSellerRecipients(data.store),
        ...sellerTpl,
        eventType: "order_cancelled_seller",
        referenceId: String(data.orderId),
      });
    }

    if (args.refundAmount > 0 || args.refundOutcome === "failed") {
      const adminUrl = data.isImportOrder
        ? buildAppUrl(`/admin/beembai/orders/${data.orderId}`)
        : buildAppUrl(`/admin/orders/${data.orderId}`);
      const adminTpl = orderCancelledAdminAlertEmail({
        storeName,
        shortRef,
        buyerName: data.buyerName,
        cancelledBy: args.cancelledBy,
        reason: args.reason,
        refundOutcome: args.refundOutcome,
        refundAmount: args.refundAmount,
        errorMessage: args.errorMessage,
        orderUrl: adminUrl,
      });
      jobs.push({
        alias: "admin",
        to: getAdminRecipients(data.adminEmails),
        ...adminTpl,
        eventType:
          args.refundOutcome === "failed"
            ? "order_refund_failed_admin"
            : "order_cancelled_refund_admin",
        referenceId: String(data.orderId),
      });
    }

    await deliverBatchEmails(ctx, jobs);
    return null;
  },
});

export const sendWaybillDispatchedEmail = internalAction({
  args: {
    orderId: v.id("orders"),
    waybillNumber: v.string(),
    storeId: v.optional(v.id("stores")),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: SingleOrderEmailData = await ctx.runQuery(
      internal.emails.getSingleOrderEmailDataInternal,
      { orderId: args.orderId, storeId: args.storeId },
    );
    if (!data || !data.buyerEmail) return null;

    const shortRef = shortOrderRef(String(data.orderId), data.checkoutId);
    const tpl = waybillDispatchedCustomerEmail({
      customerName: data.buyerName,
      storeName: data.store?.name ?? "Beembai Official",
      shortRef,
      waybillNumber: args.waybillNumber,
      shippingMethod: data.shippingMethod,
      ordersUrl: buildAppUrl("/orders"),
    });

    await deliverEmail(ctx, {
      alias: "orders",
      to: [data.buyerEmail],
      ...tpl,
      eventType: "waybill_dispatched_customer",
      referenceId: String(data.orderId),
    });
    return null;
  },
});

export const sendStoreApplicationEmails = internalAction({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args): Promise<null> => {
    const data: StoreEmailData = await ctx.runQuery(
      internal.emails.getStoreEmailDataInternal,
      { storeId: args.storeId },
    );
    if (!data) return null;

    const sellerRecipients = dedupeEmails([data.store.email, data.owner?.email]);
    const ownerName = data.owner?.name || data.store.name;

    const sellerTpl = storeApplicationSubmittedSellerEmail({
      ownerName,
      storeName: data.store.name,
      category: data.store.category,
      dashboardUrl: buildAppUrl("/sell"),
    });

    const adminTpl = storeApplicationSubmittedAdminEmail({
      storeName: data.store.name,
      ownerName,
      ownerEmail: data.owner?.email ?? "Unknown",
      storeEmail: data.store.email ?? "Unknown",
      category: data.store.category,
      location: data.store.location,
      reviewUrl: buildAppUrl(`/admin/stores/${data.store.storeId}`),
    });

    await deliverBatchEmails(ctx, [
      {
        alias: "sellers",
        to: sellerRecipients,
        ...sellerTpl,
        eventType: "store_application_seller",
        referenceId: String(data.store.storeId),
      },
      {
        alias: "admin",
        to: getAdminRecipients(data.adminEmails),
        ...adminTpl,
        eventType: "store_application_admin",
        referenceId: String(data.store.storeId),
      },
    ]);
    return null;
  },
});

export const sendStoreDecisionEmail = internalAction({
  args: {
    storeId: v.id("stores"),
    decision: v.union(v.literal("approved"), v.literal("rejected")),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: StoreEmailData = await ctx.runQuery(
      internal.emails.getStoreEmailDataInternal,
      { storeId: args.storeId },
    );
    if (!data) return null;

    const recipients = dedupeEmails([data.store.email, data.owner?.email]);
    const ownerName = data.owner?.name || data.store.name;

    const tpl =
      args.decision === "approved"
        ? storeApprovedSellerEmail({
            ownerName,
            storeName: data.store.name,
            storeSlug: data.store.slug,
            dashboardUrl: buildAppUrl("/sell"),
            storefrontUrl: buildAppUrl(`/stores/${data.store.slug}`),
          })
        : storeRejectedSellerEmail({
            ownerName,
            storeName: data.store.name,
            reason: args.reason || "Please review your application details.",
            settingsUrl: buildAppUrl("/sell/settings"),
          });

    await deliverEmail(ctx, {
      alias: "sellers",
      to: recipients,
      ...tpl,
      eventType: `store_${args.decision}_seller`,
      referenceId: String(data.store.storeId),
    });
    return null;
  },
});

export const sendStoreVerificationSubmittedEmail = internalAction({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args): Promise<null> => {
    const data: StoreEmailData = await ctx.runQuery(
      internal.emails.getStoreEmailDataInternal,
      { storeId: args.storeId },
    );
    if (!data) return null;

    const tpl = storeVerificationSubmittedAdminEmail({
      storeName: data.store.name,
      taxId: data.store.taxId || "Provided",
      reviewUrl: buildAppUrl(`/admin/stores/${data.store.storeId}`),
    });

    await deliverEmail(ctx, {
      alias: "admin",
      to: getAdminRecipients(data.adminEmails),
      ...tpl,
      eventType: "store_kyc_submitted_admin",
      referenceId: String(data.store.storeId),
    });
    return null;
  },
});

export const sendStoreVerificationDecisionEmail = internalAction({
  args: {
    storeId: v.id("stores"),
    verificationStatus: v.union(v.literal("verified"), v.literal("unverified")),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: StoreEmailData = await ctx.runQuery(
      internal.emails.getStoreEmailDataInternal,
      { storeId: args.storeId },
    );
    if (!data) return null;

    const recipients = dedupeEmails([data.store.email, data.owner?.email]);
    const ownerName = data.owner?.name || data.store.name;

    const tpl = storeVerificationDecisionSellerEmail({
      ownerName,
      storeName: data.store.name,
      verificationStatus: args.verificationStatus,
      settingsUrl: buildAppUrl("/sell/settings"),
    });

    await deliverEmail(ctx, {
      alias: "sellers",
      to: recipients,
      ...tpl,
      eventType: `store_kyc_${args.verificationStatus}_seller`,
      referenceId: String(data.store.storeId),
    });
    return null;
  },
});

export const sendProductSubmittedEmail = internalAction({
  args: { productId: v.id("products") },
  handler: async (ctx, args): Promise<null> => {
    const data: ProductEmailData = await ctx.runQuery(
      internal.emails.getProductEmailDataInternal,
      { productId: args.productId },
    );
    if (!data) return null;

    const tpl = productSubmittedAdminEmail({
      storeName: data.store?.name ?? "Seller Store",
      productTitle: data.product.title,
      categoryName: data.product.categoryName,
      price: data.product.price,
      reviewUrl: buildAppUrl(`/admin/products/${data.product.productId}`),
    });

    await deliverEmail(ctx, {
      alias: "admin",
      to: getAdminRecipients(data.adminEmails),
      ...tpl,
      eventType: "product_submitted_admin",
      referenceId: String(data.product.productId),
    });
    return null;
  },
});

export const sendProductDecisionEmail = internalAction({
  args: {
    productId: v.id("products"),
    decision: v.union(v.literal("approved"), v.literal("rejected")),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: ProductEmailData = await ctx.runQuery(
      internal.emails.getProductEmailDataInternal,
      { productId: args.productId },
    );
    if (!data || !data.store || data.store.isBeembaiOfficial) return null;

    const recipients = getSellerRecipients(data.store);
    const tpl =
      args.decision === "approved"
        ? productApprovedSellerEmail({
            ownerName: data.store.ownerName,
            storeName: data.store.name,
            productTitle: data.product.title,
            productUrl: buildAppUrl(`/product/${data.product.productId}`),
            sellerProductsUrl: buildAppUrl("/sell/products"),
          })
        : productRejectedSellerEmail({
            ownerName: data.store.ownerName,
            storeName: data.store.name,
            productTitle: data.product.title,
            reason: args.reason || "Product did not meet marketplace guidelines.",
            editUrl: buildAppUrl(`/sell/products/${data.product.productId}`),
          });

    await deliverEmail(ctx, {
      alias: "sellers",
      to: recipients,
      ...tpl,
      eventType: `product_${args.decision}_seller`,
      referenceId: String(data.product.productId),
    });
    return null;
  },
});

export const sendEscrowReleasedEmail = internalAction({
  args: {
    storeId: v.id("stores"),
    orderId: v.id("orders"),
    amount: v.number(),
  },
  handler: async (ctx, args): Promise<null> => {
    const [orderData, storeData]: [SingleOrderEmailData, StoreEmailData] =
      await Promise.all([
        ctx.runQuery(internal.emails.getSingleOrderEmailDataInternal, {
          orderId: args.orderId,
          storeId: args.storeId,
        }),
        ctx.runQuery(internal.emails.getStoreEmailDataInternal, {
          storeId: args.storeId,
        }),
      ]);
    if (!storeData || storeData.store.isBeembaiOfficial) return null;

    const recipients = dedupeEmails([
      storeData.store.email,
      storeData.owner?.email,
    ]);
    const shortRef = shortOrderRef(
      String(args.orderId),
      orderData?.checkoutId,
    );

    const availableBalance: number = await ctx.runQuery(
      internal.emails.getStoreAvailableBalanceInternal,
      { storeId: args.storeId },
    );

    const tpl = escrowReleasedSellerEmail({
      ownerName: storeData.owner?.name || storeData.store.name,
      storeName: storeData.store.name,
      amount: args.amount,
      shortRef,
      availableBalance,
      walletUrl: buildAppUrl("/sell/wallet"),
    });

    await deliverEmail(ctx, {
      alias: "payouts",
      to: recipients,
      ...tpl,
      eventType: "escrow_released_seller",
      referenceId: String(args.orderId),
    });
    return null;
  },
});

export const getStoreAvailableBalanceInternal = internalQuery({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args): Promise<number> => {
    const wallet = await ctx.db
      .query("storeWallets")
      .withIndex("by_storeId", (q) => q.eq("storeId", args.storeId))
      .first();
    return wallet?.availableBalance ?? 0;
  },
});

export const sendWithdrawalCompletedEmail = internalAction({
  args: { transactionId: v.id("walletTransactions") },
  handler: async (ctx, args): Promise<null> => {
    const data: WithdrawalEmailData = await ctx.runQuery(
      internal.emails.getWithdrawalEmailDataInternal,
      { transactionId: args.transactionId },
    );
    if (!data || !data.store || data.store.isBeembaiOfficial) return null;

    const tpl = withdrawalCompletedSellerEmail({
      ownerName: data.store.ownerName,
      storeName: data.store.name,
      amount: data.transaction.amount,
      bankName: data.bankName,
      maskedAccount: data.maskedAccount,
      transferCode: data.transaction.paystackTransferCode || "N/A",
      paystackReference: data.transaction.paystackReference || "N/A",
      walletUrl: buildAppUrl("/sell/wallet"),
    });

    await deliverEmail(ctx, {
      alias: "payouts",
      to: getSellerRecipients(data.store),
      ...tpl,
      eventType: "withdrawal_completed_seller",
      referenceId: String(args.transactionId),
    });
    return null;
  },
});

export const sendWithdrawalFailedEmails = internalAction({
  args: {
    storeId: v.id("stores"),
    transactionId: v.id("walletTransactions"),
    amount: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: WithdrawalEmailData = await ctx.runQuery(
      internal.emails.getWithdrawalEmailDataInternal,
      { transactionId: args.transactionId, storeId: args.storeId },
    );
    if (!data) return null;

    const jobs: EmailJob[] = [];
    const storeName = data.store?.name ?? "Seller Store";

    if (data.store && !data.store.isBeembaiOfficial) {
      const sellerTpl = withdrawalFailedSellerEmail({
        ownerName: data.store.ownerName,
        storeName: data.store.name,
        amount: args.amount,
        reason: args.reason,
        availableBalance: data.walletAvailableBalance,
        settingsUrl: buildAppUrl("/sell/settings"),
      });
      jobs.push({
        alias: "payouts",
        to: getSellerRecipients(data.store),
        ...sellerTpl,
        eventType: "withdrawal_failed_seller",
        referenceId: String(args.transactionId),
      });
    }

    const adminTpl = withdrawalFailedAdminEmail({
      storeName,
      amount: args.amount,
      reason: args.reason,
      transactionId: String(args.transactionId),
      adminStoresUrl: buildAppUrl("/admin/stores"),
    });
    jobs.push({
      alias: "admin",
      to: getAdminRecipients(data.adminEmails),
      ...adminTpl,
      eventType: "withdrawal_failed_admin",
      referenceId: String(args.transactionId),
    });

    await deliverBatchEmails(ctx, jobs);
    return null;
  },
});

export const sendNewReviewEmail = internalAction({
  args: {
    productId: v.id("products"),
    storeId: v.id("stores"),
    reviewerUserId: v.id("users"),
    rating: v.number(),
    comment: v.string(),
  },
  handler: async (ctx, args): Promise<null> => {
    const data: ReviewEmailData = await ctx.runQuery(
      internal.emails.getReviewEmailDataInternal,
      {
        productId: args.productId,
        storeId: args.storeId,
        reviewerUserId: args.reviewerUserId,
      },
    );
    if (!data || data.store.isBeembaiOfficial) return null;

    const tpl = newReviewSellerEmail({
      ownerName: data.store.ownerName,
      storeName: data.store.name,
      productTitle: data.productTitle,
      reviewerName: data.reviewerName,
      rating: args.rating,
      comment: args.comment,
      productUrl: buildAppUrl(`/product/${args.productId}`),
    });

    await deliverEmail(ctx, {
      alias: "sellers",
      to: getSellerRecipients(data.store),
      ...tpl,
      eventType: "new_review_seller",
      referenceId: String(args.productId),
    });
    return null;
  },
});

export const sendAccountStatusEmail = internalAction({
  args: {
    userId: v.id("users"),
    isBanned: v.boolean(),
  },
  handler: async (ctx, args): Promise<null> => {
    const user: UserEmailData = await ctx.runQuery(
      internal.emails.getUserEmailDataInternal,
      { userId: args.userId },
    );
    if (!user || !user.email) return null;

    const tpl = accountStatusUserEmail({
      userName: user.name,
      isBanned: args.isBanned,
      supportEmail: getReplyToAddress(),
      siteUrl: getSiteUrl(),
    });

    await deliverEmail(ctx, {
      alias: "security",
      to: [user.email],
      ...tpl,
      eventType: args.isBanned ? "account_banned_user" : "account_reinstated_user",
      referenceId: String(args.userId),
    });
    return null;
  },
});
