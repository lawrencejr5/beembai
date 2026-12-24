import { query, mutation, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { QueryCtx, MutationCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { paginationOptsValidator } from "convex/server";
import { internal, api } from "./_generated/api";

// ── Admin Guard Helper ────────────────────────────────────
async function requireAdmin(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Unauthorized: not authenticated");
  const user = await ctx.db.get(userId);
  if (!user || user.isBanned) throw new Error("Forbidden: account unavailable");
  if (!user.isAdmin) throw new Error("Forbidden: admin access required");
  return userId;
}

// ── Dashboard Stats ───────────────────────────────────────
export const getDashboardStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const [users, stores, allProducts, orders] = await Promise.all([
      ctx.db.query("users").collect(),
      ctx.db.query("stores").collect(),
      ctx.db.query("products").collect(),
      ctx.db.query("orders").collect(),
    ]);

    const products = allProducts.filter(
      (p) => p.categorySlug !== "foreign-import" && p.tag !== "import"
    );

    const totalRevenue = orders
      .filter((o) => o.paymentStatus === "paid")
      .reduce((sum, o) => sum + o.totalAmount, 0);

    const beembaiStore = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", "beembai-official"))
      .unique();
    const beembaiStoreId = beembaiStore?._id;

    const beembaiOrders = orders.filter((o) => {
      if (o.status === "placed" && o.paymentStatus !== "paid") return false;
      return (
        o.isImportOrder === true ||
        (beembaiStoreId && o.items.some((item) => item.storeId === beembaiStoreId))
      );
    });

    const newBeembaiOrdersCount = beembaiOrders.filter(
      (o) => o.status === "placed"
    ).length;

    return {
      totalUsers: users.length,
      totalStores: stores.length,
      pendingStores: stores.filter((s) => s.status === "pending").length,
      approvedStores: stores.filter(
        (s) => s.status === "approved" || s.status === undefined
      ).length,
      rejectedStores: stores.filter((s) => s.status === "rejected").length,
      storesUnderVerification: stores.filter(
        (s) => s.verificationStatus === "under_review"
      ).length,
      totalProducts: products.length,
      pendingProducts: products.filter((p) => p.status === "pending").length,
      approvedProducts: products.filter(
        (p) => p.status === "approved" || p.status === undefined
      ).length,
      rejectedProducts: products.filter((p) => p.status === "rejected").length,
      featuredProducts: products.filter((p) => p.isFeatured).length,
      newArrivalProducts: products.filter((p) => p.isNewArrival).length,
      sponsoredProducts: products.filter((p) => p.isSponsored).length,
      totalOrders: orders.length,
      beembaiOrders: beembaiOrders.length,
      newBeembaiOrders: newBeembaiOrdersCount,
      paidOrders: orders.filter((o) => o.paymentStatus === "paid").length,
      pendingOrders: orders.filter((o) => (o.status === "placed" && o.paymentStatus === "paid") || o.status === "processing").length,
      totalRevenue,
    };
  },
});

// Get recent items for activity feed
export const getRecentActivity = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const [recentOrders, recentStores, recentProducts] = await Promise.all([
      ctx.db.query("orders").order("desc").take(5),
      ctx.db.query("stores").order("desc").take(5),
      ctx.db
        .query("products")
        .order("desc")
        .filter((q) =>
          q.and(
            q.neq(q.field("categorySlug"), "foreign-import"),
            q.neq(q.field("tag"), "import")
          )
        )
        .take(5),
    ]);

    return { recentOrders, recentStores, recentProducts };
  },
});

// ── Store Management ──────────────────────────────────────

export const getAllStores = query({
  args: {
    status: v.optional(v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("all")
    )),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    let query = ctx.db.query("stores");

    let baseQuery = query.order("desc");

    if (args.status && args.status !== "all") {
      baseQuery = baseQuery.filter((q) => q.eq(q.field("status"), args.status)) as any;
    }

    const results = await baseQuery.paginate(args.paginationOpts);

    // Resolve owner info
    const page = await Promise.all(
      results.page.map(async (store) => {
        const owner = store.userId ? await ctx.db.get(store.userId) : null;
        const productCount = await ctx.db
          .query("products")
          .withIndex("by_storeId", (q) => q.eq("storeId", store._id))
          .collect();
        return {
          ...store,
          ownerName: owner?.name ?? "Unknown",
          ownerEmail: owner?.email ?? "Unknown",
          productCount: productCount.length,
        };
      })
    );

    return {
      ...results,
      page,
    };
  },
});

export const getStoreByIdAdmin = query({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(args.storeId);
    if (!store) return null;
    const owner = store.userId ? await ctx.db.get(store.userId) : null;
    const products = await ctx.db
      .query("products")
      .withIndex("by_storeId", (q) => q.eq("storeId", args.storeId))
      .collect();
    return { ...store, owner, products };
  },
});

export const approveStore = mutation({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const existingStore = await ctx.db.get(args.storeId);
    await ctx.db.patch(args.storeId, {
      status: "approved",
      verified: true,
    });

    // 1. Ensure wallet exists for this store
    await (ctx as any).runMutation((internal as any).wallets.ensureWalletExistsInternal, {
      storeId: args.storeId,
    });

    // 2. If banking details exist on the store, generate Paystack recipient code
    const store = await ctx.db.get(args.storeId);
    if (store && store.accountNumber && store.bankCode) {
      await ctx.scheduler.runAfter(0, (api as any).wallets.createOrUpdatePaystackRecipientAction, {
        storeId: args.storeId,
        accountName: store.accountName || store.name,
        accountNumber: store.accountNumber,
        bankCode: store.bankCode,
      });
    }

    if (existingStore && existingStore.status !== "approved") {
      await ctx.scheduler.runAfter(0, internal.emails.sendStoreDecisionEmail, {
        storeId: args.storeId,
        decision: "approved",
      });
    }
  },
});

export const rejectStore = mutation({
  args: { storeId: v.id("stores"), reason: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const existingStore = await ctx.db.get(args.storeId);
    await ctx.db.patch(args.storeId, {
      status: "rejected",
      verified: false,
      rejectionReason: args.reason,
    });

    if (existingStore && existingStore.status !== "rejected") {
      await ctx.scheduler.runAfter(0, internal.emails.sendStoreDecisionEmail, {
        storeId: args.storeId,
        decision: "rejected",
        reason: args.reason,
      });
    }
  },
});

export const adminSetStoreVerification = mutation({
  args: {
    storeId: v.id("stores"),
    verificationStatus: v.union(
      v.literal("unverified"),
      v.literal("under_review"),
      v.literal("verified")
    ),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const existingStore = await ctx.db.get(args.storeId);
    await ctx.db.patch(args.storeId, {
      verificationStatus: args.verificationStatus,
      verified: args.verificationStatus === "verified",
    });

    if (
      existingStore &&
      existingStore.verificationStatus !== args.verificationStatus &&
      (args.verificationStatus === "verified" ||
        args.verificationStatus === "unverified")
    ) {
      await ctx.scheduler.runAfter(
        0,
        internal.emails.sendStoreVerificationDecisionEmail,
        {
          storeId: args.storeId,
          verificationStatus: args.verificationStatus,
        },
      );
    }
  },
});

// ── Product Management ────────────────────────────────────

export const getAllProducts = query({
  args: {
    status: v.optional(v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("all")
    )),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    let query = ctx.db.query("products").order("desc");

    if (args.status && args.status !== "all") {
      query = query.filter((q) =>
        q.and(
          q.eq(q.field("status"), args.status),
          q.neq(q.field("categorySlug"), "foreign-import"),
          q.neq(q.field("tag"), "import")
        )
      ) as any;
    } else {
      query = query.filter((q) =>
        q.and(
          q.neq(q.field("categorySlug"), "foreign-import"),
          q.neq(q.field("tag"), "import")
        )
      ) as any;
    }

    const results = await query.paginate(args.paginationOpts);

    // Attach store name
    const page = await Promise.all(
      results.page.map(async (product) => {
        const store = product.storeId ? await ctx.db.get(product.storeId) : null;
        return {
          ...product,
          storeName: store?.name ?? "Direct (no store)",
        };
      })
    );

    return {
      ...results,
      page,
    };
  },
});

export const getProductByIdAdmin = query({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(args.productId);
    if (!product) return null;
    const store = product.storeId ? await ctx.db.get(product.storeId) : null;
    return { ...product, store };
  },
});

export const approveProduct = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const existingProduct = await ctx.db.get(args.productId);
    await ctx.db.patch(args.productId, {
      status: "approved",
    });

    if (existingProduct && existingProduct.status !== "approved") {
      await ctx.scheduler.runAfter(0, internal.emails.sendProductDecisionEmail, {
        productId: args.productId,
        decision: "approved",
      });
    }
  },
});

export const rejectProduct = mutation({
  args: { productId: v.id("products"), reason: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const existingProduct = await ctx.db.get(args.productId);
    await ctx.db.patch(args.productId, {
      status: "rejected",
      rejectionReason: args.reason,
    });

    if (existingProduct && existingProduct.status !== "rejected") {
      await ctx.scheduler.runAfter(0, internal.emails.sendProductDecisionEmail, {
        productId: args.productId,
        decision: "rejected",
        reason: args.reason,
      });
    }
  },
});

export const setProductFeatured = mutation({
  args: { productId: v.id("products"), isFeatured: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await ctx.db.patch(args.productId, { isFeatured: args.isFeatured });
  },
});

export const setProductSponsored = mutation({
  args: { productId: v.id("products"), isSponsored: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await ctx.db.patch(args.productId, { isSponsored: args.isSponsored });
  },
});

async function clearProductNewArrival(
  ctx: MutationCtx,
  product: { _id: Id<"products">; tag?: string },
) {
  const shouldClearTag =
    product.tag === "New Arrival" || product.tag === "new";
  await ctx.db.patch(product._id, {
    isNewArrival: false,
    newArrivalAt: undefined,
    ...(shouldClearTag ? { tag: undefined } : {}),
  });
}

async function resetNewArrivalsBatch(ctx: MutationCtx) {
  const products = await ctx.db
    .query("products")
    .withIndex("by_isNewArrival_and_newArrivalAt", (q) =>
      q.eq("isNewArrival", true)
    )
    .take(100);

  for (const product of products) {
    await clearProductNewArrival(ctx, product);
  }

  const hasMore = products.length === 100;
  if (hasMore) {
    await ctx.scheduler.runAfter(0, internal.admin.resetAllNewArrivals, {});
  }

  return { cleared: products.length, hasMore };
}

export const setProductNewArrival = mutation({
  args: { productId: v.id("products"), isNewArrival: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(args.productId);
    if (!product) {
      throw new Error("Product not found");
    }

    if (args.isNewArrival) {
      await ctx.db.patch(args.productId, {
        isNewArrival: true,
        newArrivalAt: Date.now(),
        tag: product.tag === "import" ? "import" : "New Arrival",
      });
    } else {
      await clearProductNewArrival(ctx, product);
    }
  },
});

/**
 * Internal batch mutation to clear `isNewArrival` flags and legacy
 * `"new"` / `"New Arrival"` tags across existing products.
 */
export const resetAllNewArrivals = internalMutation({
  args: {},
  handler: async (ctx) => {
    return await resetNewArrivalsBatch(ctx);
  },
});

/**
 * Admin-callable mutation to reset all products' New Arrival flags.
 */
export const adminResetAllNewArrivals = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await resetNewArrivalsBatch(ctx);
  },
});

export const deleteProduct = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await ctx.db.delete(args.productId);
  },
});

export const deleteProducts = mutation({
  args: { productIds: v.array(v.id("products")) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const uniqueIds = Array.from(new Set(args.productIds));
    let deletedCount = 0;
    for (const productId of uniqueIds) {
      const existing = await ctx.db.get(productId);
      if (existing) {
        await ctx.db.delete(productId);
        deletedCount++;
      }
    }
    return { deletedCount };
  },
});

// ── Category Management ───────────────────────────────────

export const getAllCategoriesAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db.query("categories").collect();
  },
});

export const createCategory = mutation({
  args: {
    name: v.string(),
    slug: v.string(),
    description: v.string(),
    bannerImage: v.string(),
    filterValue: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    // Check slug uniqueness
    const existing = await ctx.db
      .query("categories")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .first();
    if (existing) throw new Error("A category with this slug already exists");
    return await ctx.db.insert("categories", {
      name: args.name,
      slug: args.slug,
      description: args.description,
      bannerImage: args.bannerImage,
      filterValue: args.filterValue,
    });
  },
});

export const updateCategory = mutation({
  args: {
    categoryId: v.id("categories"),
    name: v.string(),
    slug: v.string(),
    description: v.string(),
    bannerImage: v.string(),
    filterValue: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { categoryId, ...fields } = args;
    await ctx.db.patch(categoryId, fields);
    return categoryId;
  },
});

export const deleteCategory = mutation({
  args: { categoryId: v.id("categories") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await ctx.db.delete(args.categoryId);
  },
});

export const getCategoryByIdAdmin = query({
  args: { categoryId: v.id("categories") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    return await ctx.db.get(args.categoryId);
  },
});

// ── Order Management ──────────────────────────────────────

export const getAllOrdersAdmin = query({
  args: {
    status: v.optional(v.union(
      v.literal("placed"),
      v.literal("processing"),
      v.literal("shipped"),
      v.literal("delivered"),
      v.literal("cancelled"),
      v.literal("all")
    )),
    paymentStatus: v.optional(v.union(
      v.literal("paid"),
      v.literal("unpaid"),
      v.literal("failed"),
      v.literal("all")
    )),
    orderType: v.optional(v.union(
      v.literal("all"),
      v.literal("regular"),
      v.literal("import")
    )),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    let query = ctx.db.query("orders").order("desc");

    // Exclude placed but unpaid orders
    query = query.filter((q) =>
      q.or(
        q.neq(q.field("status"), "placed"),
        q.eq(q.field("paymentStatus"), "paid")
      )
    ) as any;

    if (args.status && args.status !== "all") {
      query = query.filter((q) => q.eq(q.field("status"), args.status)) as any;
    }
    if (args.paymentStatus && args.paymentStatus !== "all") {
      query = query.filter((q) => q.eq(q.field("paymentStatus"), args.paymentStatus)) as any;
    }
    if (args.orderType === "import") {
      query = query.filter((q) => q.eq(q.field("isImportOrder"), true)) as any;
    } else if (args.orderType === "regular") {
      query = query.filter((q) => q.neq(q.field("isImportOrder"), true)) as any;
    }

    const results = await query.paginate(args.paginationOpts);

    // Attach buyer info
    const page = await Promise.all(
      results.page.map(async (order) => {
        const buyer = order.userId ? await ctx.db.get(order.userId) : null;
        return {
          ...order,
          buyerName: buyer?.name ?? order.address.fullName ?? "Guest",
          buyerEmail: buyer?.email ?? order.email ?? "Guest",
        };
      })
    );

    return {
      ...results,
      page,
    };
  },
});

export const getOrderByIdAdmin = query({
  args: { orderId: v.id("orders") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const order = await ctx.db.get(args.orderId);
    if (!order) return null;
    const buyer = order.userId ? await ctx.db.get(order.userId) : null;
    return { ...order, buyer };
  },
});

export const adminUpdateOrderStatus = mutation({
  args: {
    orderId: v.id("orders"),
    status: v.union(
      v.literal("placed"),
      v.literal("processing"),
      v.literal("shipped"),
      v.literal("delivered"),
      v.literal("cancelled")
    ),
    message: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const order = await ctx.db.get(args.orderId);
    if (!order) throw new Error("Order not found");

    if (args.status === "cancelled") {
      throw new Error(
        "Use the dedicated Cancel Order action to cancel and refund this order.",
      );
    }

    const defaultMessages: Record<string, string> = {
      placed: "Order placed successfully.",
      processing: "Order is being processed by the admin.",
      shipped: "Order has been shipped.",
      delivered: "Order has been delivered.",
      cancelled: "Order has been cancelled by admin.",
    };

    const previousStatus = order.status;
    const statusMsg = args.message ?? defaultMessages[args.status];

    await ctx.db.patch(args.orderId, {
      status: args.status,
      statusHistory: [
        ...order.statusHistory,
        {
          status: args.status,
          timestamp: Date.now(),
          message: statusMsg,
        },
      ],
    });

    // If marked delivered and payment is paid, release funds to the store's availableBalance
    if (args.status === "delivered" && order.paymentStatus === "paid" && order.storeId) {
      const releaseAmount = order.subtotal ?? (order.totalAmount - (order.shippingFee ?? 0));
      await (ctx as any).runMutation((internal as any).wallets.releaseOrderFundsInternal, {
        storeId: order.storeId,
        orderId: args.orderId,
        amount: releaseAmount,
      });
    }

    if (previousStatus !== args.status) {
      await ctx.scheduler.runAfter(
        0,
        internal.emails.sendOrderStatusUpdateEmails,
        {
          orderId: args.orderId,
          status: args.status,
          message: statusMsg,
          storeId: order.storeId,
          updatedBy: "admin",
        },
      );
    }
  },
});

// ── User Management ───────────────────────────────────────

export const getAllUsers = query({
  args: {
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const results = await ctx.db.query("users").order("desc").paginate(args.paginationOpts);

    const page = await Promise.all(
      results.page.map(async (user) => {
        const store = await ctx.db
          .query("stores")
          .withIndex("by_userId", (q) => q.eq("userId", user._id))
          .first();
        const orderCount = (
          await ctx.db
            .query("orders")
            .withIndex("by_userId", (q) => q.eq("userId", user._id))
            .collect()
        ).length;
        return {
          ...user,
          hasStore: !!store,
          storeName: store?.name,
          storeStatus: store?.status,
          orderCount,
        };
      })
    );

    return {
      ...results,
      page,
    };
  },
});

export const setUserAdminRole = mutation({
  args: { userId: v.id("users"), isAdmin: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await ctx.db.patch(args.userId, { isAdmin: args.isAdmin });
  },
});

export const setUserBeembaiManagerRole = mutation({
  args: { userId: v.id("users"), isBeembaiManager: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    await ctx.db.patch(args.userId, {
      isBeembaiManager: args.isBeembaiManager,
    });
  },
});

export const setUserBanned = mutation({
  args: { userId: v.id("users"), isBanned: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const existingUser = await ctx.db.get(args.userId);
    await ctx.db.patch(args.userId, { isBanned: args.isBanned });

    if (existingUser && Boolean(existingUser.isBanned) !== args.isBanned) {
      await ctx.scheduler.runAfter(0, internal.emails.sendAccountStatusEmail, {
        userId: args.userId,
        isBanned: args.isBanned,
      });
    }
  },
});
