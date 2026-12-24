import { query, mutation, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { paginationOptsValidator } from "convex/server";
import { QueryCtx, MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { applyShipmentUpdate, getShipmentView } from "./shipments";

const BEEMBAI_STORE_SLUG = "beembai-official";

// ── Admin & Store Manager Guard Helpers ───────────────────
async function requireAdmin(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Unauthorized: not authenticated");
  const user = await ctx.db.get(userId);
  if (!user || user.isBanned) throw new Error("Forbidden: account unavailable");
  if (!user.isAdmin) throw new Error("Forbidden: admin access required");
  return userId;
}

async function requireBeembaiStoreAccess(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Unauthorized: not authenticated");
  const user = await ctx.db.get(userId);
  if (!user || user.isBanned) throw new Error("Forbidden: account unavailable");
  if (!user.isAdmin && !user.isBeembaiManager) {
    throw new Error("Forbidden: Beembai store manager access required");
  }
  return userId;
}

// Items in an order that belong to the Beembai Official store.
// Import-order items without a storeId are treated as Beembai's (legacy data).
function getBeembaiItems<T extends { storeId?: any }>(
  order: { isImportOrder?: boolean; items: T[] },
  beembaiStoreId: any
): T[] {
  return order.items.filter(
    (item) =>
      (beembaiStoreId && item.storeId === beembaiStoreId) ||
      (order.isImportOrder === true && !item.storeId)
  );
}

// ── Internal: Get or create the Beembai Official Store ────
// Called from createForeignProduct so every import product has a storeId.
export const getOrCreateBeembaiStoreInternal = internalMutation({
  args: {},
  handler: async (ctx): Promise<string> => {
    const existing = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    if (existing) return existing._id;

    const id = await ctx.db.insert("stores", {
      name: "Beembai Official",
      slug: BEEMBAI_STORE_SLUG,
      logo: "/images/logos/beembai-official.png",
      banner: "",
      rating: 5,
      verified: true,
      category: "Import & Fulfilment",
      description:
        "Beembai's official import fulfilment store. We source, inspect, and deliver products from international retailers directly to your door in Nigeria.",
      status: "approved",
      verificationStatus: "verified",
    });
    return id;
  },
});

// ── Public: Ensure store exists (called from admin / official-store layout on mount) ──
export const ensureBeembaiStore = mutation({
  args: {},
  handler: async (ctx): Promise<string> => {
    await requireBeembaiStoreAccess(ctx);
    const id: string = await ctx.runMutation(
      internal.beembaiStore.getOrCreateBeembaiStoreInternal,
      {}
    );
    return id;
  },
});

// ── Query: Get the Beembai Official Store record ──────────
export const getBeembaiStore = query({
  args: {},
  handler: async (ctx) => {
    await requireBeembaiStoreAccess(ctx);
    return await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
  },
});

export const getBeembaiStoreInternal = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
  },
});

// ── Mutation: Update Beembai Official Store settings ──────
export const updateBeembaiStore = mutation({
  args: {
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    logo: v.optional(v.string()),
    banner: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    physicalAddress: v.optional(v.string()),
    addressLine2: v.optional(v.string()),
    city: v.optional(v.string()),
    lga: v.optional(v.string()),
    stateName: v.optional(v.string()),
    country: v.optional(v.string()),
    bannerMessage: v.optional(v.string()),
    // US Fulfillment Warehouse (Foreign Imports)
    usWarehouseAddress: v.optional(v.string()),
    usWarehouseCity: v.optional(v.string()),
    usWarehouseCounty: v.optional(v.string()),
    usWarehouseState: v.optional(v.string()),
    usWarehouseZip: v.optional(v.string()),
    usWarehousePhone: v.optional(v.string()),
    usWarehouseContactName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireBeembaiStoreAccess(ctx);
    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    if (!store) throw new Error("Beembai Official Store not found");

    // Build patch object with only defined fields
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(args)) {
      if (v !== undefined) patch[k] = v;
    }
    await ctx.db.patch(store._id, patch);
    return store._id;
  },
});

// ── Query: Paginated orders (isImportOrder === true OR contains Beembai products) ──
export const getBeembaiStoreOrders = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(
      v.union(
        v.literal("placed"),
        v.literal("processing"),
        v.literal("shipped"),
        v.literal("delivered"),
        v.literal("cancelled"),
        v.literal("all")
      )
    ),
    paymentStatus: v.optional(
      v.union(
        v.literal("paid"),
        v.literal("unpaid"),
        v.literal("failed"),
        v.literal("all")
      )
    ),
  },
  handler: async (ctx, args) => {
    await requireBeembaiStoreAccess(ctx);

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    const beembaiStoreId = store?._id;

    // Fetch directly via index: orders belonging to Beembai Store (storeId: beembaiStoreId) or unassigned orders (storeId: undefined)
    const directStoreOrders = beembaiStoreId
      ? await ctx.db
          .query("orders")
          .withIndex("by_storeId", (q) => q.eq("storeId", beembaiStoreId))
          .collect()
      : [];

    const unassignedOrders = await ctx.db
      .query("orders")
      .withIndex("by_storeId", (q) => q.eq("storeId", undefined))
      .collect();

    const allBeembaiCandidateOrders = [...directStoreOrders, ...unassignedOrders];

    const filteredOrders = allBeembaiCandidateOrders
      .filter((order) => {
        // Exclude placed but unpaid orders
        if (order.status === "placed" && order.paymentStatus !== "paid") return false;
        
        return getBeembaiItems(order, beembaiStoreId).length > 0;
      })
      .sort((a, b) => b.createdAt - a.createdAt);

    // Apply status and payment filters in JS (status = Beembai's own shipment status)
    const beembaiStatusOf = (o: (typeof filteredOrders)[number]) =>
      getShipmentView(o, beembaiStoreId).status;
    let finalOrders = filteredOrders;
    if (args.status && args.status !== "all") {
      finalOrders = finalOrders.filter((o) => beembaiStatusOf(o) === args.status);
    }
    if (args.paymentStatus && args.paymentStatus !== "all") {
      finalOrders = finalOrders.filter((o) => o.paymentStatus === args.paymentStatus);
    }

    // Manual pagination
    const cursor = args.paginationOpts.cursor;
    const numItems = args.paginationOpts.numItems;
    let startIndex = 0;
    if (cursor) {
      const decoded = parseInt(cursor, 10);
      if (!isNaN(decoded)) {
        startIndex = decoded;
      }
    }

    const page = finalOrders.slice(startIndex, startIndex + numItems);
    const hasMore = startIndex + numItems < finalOrders.length;
    const continueCursor = hasMore ? String(startIndex + numItems) : null;

    const pageWithBuyer = await Promise.all(
      page.map(async (order) => {
        const buyer = order.userId ? await ctx.db.get(order.userId) : null;
        const beembaiItems = getBeembaiItems(order, beembaiStoreId);
        const view = getShipmentView(order, beembaiStoreId);
        return {
          ...order,
          status: view.status as typeof order.status,
          statusHistory: view.statusHistory,
          waybillNumber: view.waybillNumber,
          items: beembaiItems,
          beembaiSubtotal: beembaiItems.reduce((s, i) => s + i.price * i.quantity, 0),
          buyerName: buyer?.name ?? order.address.fullName ?? "Guest",
          buyerEmail: buyer?.email ?? order.email ?? "Guest",
        };
      })
    );

    return {
      page: pageWithBuyer,
      isDone: !hasMore,
      continueCursor: continueCursor || "",
    };
  },
});

// ── Query: Single Beembai order detail ─────────────────────
export const getBeembaiOrderById = query({
  args: { orderId: v.id("orders") },
  handler: async (ctx, args) => {
    await requireBeembaiStoreAccess(ctx);
    const order = await ctx.db.get(args.orderId);
    if (!order) return null;

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    const beembaiStoreId = store?._id;

    const beembaiItems = getBeembaiItems(order, beembaiStoreId);
    if (beembaiItems.length === 0) return null;

    const buyer = order.userId ? await ctx.db.get(order.userId) : null;

    // Attach sourceUrl from products table for each Beembai item
    const itemsWithSource = await Promise.all(
      beembaiItems.map(async (item) => {
        const product = await ctx.db.get(item.productId);
        return {
          ...item,
          sourceUrl: product?.sourceUrl ?? null,
          brand: product?.brand ?? null,
          buyerNote: product?.buyerNote ?? null,
        };
      })
    );

    const isSingleStore = !order.items.some(
      (i) => i.storeId && beembaiStoreId && i.storeId !== beembaiStoreId
    );

    if (isSingleStore) {
      return {
        ...order,
        status: order.status,
        statusHistory: order.statusHistory,
        waybillNumber: order.waybillNumber,
        giglStatus: order.giglStatus,
        buyerName: buyer?.name ?? order.address.fullName ?? "Guest",
        buyerEmail: buyer?.email ?? order.email ?? "Guest",
        items: itemsWithSource,
        beembaiSubtotal: beembaiItems.reduce((s, i) => s + i.price * i.quantity, 0),
        beembaiStoreId: beembaiStoreId ?? null,
      };
    }

    const view = getShipmentView(order, beembaiStoreId);

    return {
      ...order,
      status: (view.status !== "placed" ? view.status : order.status) as typeof order.status,
      statusHistory: view.statusHistory && view.statusHistory.length > 0 ? view.statusHistory : order.statusHistory,
      waybillNumber: view.waybillNumber ?? order.waybillNumber,
      giglStatus: view.giglStatus ?? order.giglStatus,
      buyerName: buyer?.name ?? order.address.fullName ?? "Guest",
      buyerEmail: buyer?.email ?? order.email ?? "Guest",
      items: itemsWithSource,
      beembaiSubtotal: beembaiItems.reduce((s, i) => s + i.price * i.quantity, 0),
      beembaiStoreId: beembaiStoreId ?? null,
    };
  },
});

// ── Mutation: Update Beembai/import order status ───────────
export const updateBeembaiOrderStatus = mutation({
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
    await requireBeembaiStoreAccess(ctx);
    const order = await ctx.db.get(args.orderId);
    if (!order) throw new Error("Order not found");

    if (args.status === "cancelled") {
      throw new Error(
        "Use the dedicated Cancel Order action to cancel and refund this order.",
      );
    }

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    const beembaiStoreId = store?._id;

    if (getBeembaiItems(order, beembaiStoreId).length === 0) {
      throw new Error("Unauthorized access to this order");
    }

    const defaultMessages: Record<string, string> = {
      placed: "Order placed and awaiting processing.",
      processing: "Order is being packaged and prepared for shipping.",
      shipped: "Order has been dispatched and is on its way to you.",
      delivered: "Order has been delivered successfully.",
      cancelled: "Order has been cancelled.",
    };

    const isSingleStore = !order.items.some(
      (i) => i.storeId && beembaiStoreId && i.storeId !== beembaiStoreId
    );
    const now = Date.now();
    const statusMsg = args.message ?? defaultMessages[args.status];

    if (isSingleStore) {
      const previousStatus = order.status;
      await ctx.db.patch(args.orderId, {
        status: args.status,
        statusHistory: [
          ...order.statusHistory,
          {
            status: args.status,
            timestamp: now,
            message: statusMsg,
          },
        ],
      });
      if (previousStatus !== args.status) {
        await ctx.scheduler.runAfter(
          0,
          internal.emails.sendOrderStatusUpdateEmails,
          {
            orderId: args.orderId,
            status: args.status,
            message: statusMsg,
            storeId: beembaiStoreId,
            updatedBy: "admin",
          },
        );
      }
      return { success: true };
    }

    const previousView = getShipmentView(order, beembaiStoreId);
    const patch = applyShipmentUpdate(order, beembaiStoreId, {
      status: args.status,
      message: statusMsg,
      storeLabel: store?.name ?? "Beembai",
    });
    await ctx.db.patch(args.orderId, patch);

    if (previousView.status !== args.status) {
      await ctx.scheduler.runAfter(
        0,
        internal.emails.sendOrderStatusUpdateEmails,
        {
          orderId: args.orderId,
          status: args.status,
          message: statusMsg,
          storeId: beembaiStoreId,
          updatedBy: "admin",
        },
      );
    }
    return { success: true };
  },
});

// ── Query: All products belonging to Beembai Official Store (excluding foreign imports) ──
export const getBeembaiStoreProducts = query({
  args: {
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    await requireBeembaiStoreAccess(ctx);

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    if (!store) {
      return {
        page: [],
        isDone: true,
        continueCursor: "",
      };
    }

    return await ctx.db
      .query("products")
      .withIndex("by_storeId", (q) => q.eq("storeId", store._id))
      .filter((q) =>
        q.and(
          q.neq(q.field("categorySlug"), "foreign-import"),
          q.neq(q.field("tag"), "import")
        )
      )
      .order("desc")
      .paginate(args.paginationOpts);
  },
});

// ── Mutation: Create product on Beembai Official Store ──
export const adminCreateProduct = mutation({
  args: {
    title: v.string(),
    price: v.number(),
    originalPrice: v.optional(v.number()),
    categoryName: v.string(),
    description: v.optional(v.string()),
    condition: v.optional(v.string()),
    colors: v.optional(v.array(v.string())),
    sizes: v.optional(v.array(v.string())),
    gender: v.optional(v.string()),
    material: v.optional(v.string()),
    warranty: v.optional(v.string()),
    weight: v.optional(v.string()),
    weightClass: v.optional(v.string()),
    ram: v.optional(v.string()),
    storage: v.optional(v.string()),
    batteryCapacity: v.optional(v.string()),
    screenSize: v.optional(v.string()),
    displayType: v.optional(v.string()),
    stock: v.optional(v.number()),
    image: v.string(),
    images: v.optional(v.array(v.string())),
    youtubeLink: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireBeembaiStoreAccess(ctx);

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    if (!store) throw new Error("Beembai Official Store not found");

    const categorySlug = args.categoryName
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");

    const productId = await ctx.db.insert("products", {
      title: args.title,
      categorySlug,
      categoryName: args.categoryName,
      price: args.price,
      originalPrice: args.originalPrice,
      image: args.image,
      description: args.description,
      brand: store.name,
      condition: args.condition || "New",
      colors: args.colors || [],
      sizes: args.sizes,
      gender: args.gender,
      material: args.material,
      warranty: args.warranty,
      weight: args.weight,
      weightClass: args.weightClass,
      ram: args.ram,
      storage: args.storage,
      batteryCapacity: args.batteryCapacity,
      screenSize: args.screenSize,
      displayType: args.displayType,
      productDetails: [],
      isFeatured: false,
      isNewArrival: false,
      isSponsored: false,
      stock: args.stock ?? 10,
      storeId: store._id,
      images: args.images || [args.image],
      youtubeLink: args.youtubeLink,
      status: "approved", // Admin products are auto-approved
    });

    return productId;
  },
});

// ── Mutation: Update a product on Beembai Official Store ──
export const adminUpdateProduct = mutation({
  args: {
    productId: v.id("products"),
    title: v.optional(v.string()),
    price: v.optional(v.number()),
    originalPrice: v.optional(v.number()),
    categoryName: v.optional(v.string()),
    description: v.optional(v.string()),
    condition: v.optional(v.string()),
    colors: v.optional(v.array(v.string())),
    sizes: v.optional(v.array(v.string())),
    gender: v.optional(v.string()),
    material: v.optional(v.string()),
    warranty: v.optional(v.string()),
    weight: v.optional(v.string()),
    weightClass: v.optional(v.string()),
    ram: v.optional(v.string()),
    storage: v.optional(v.string()),
    batteryCapacity: v.optional(v.string()),
    screenSize: v.optional(v.string()),
    displayType: v.optional(v.string()),
    stock: v.optional(v.number()),
    image: v.optional(v.string()),
    images: v.optional(v.array(v.string())),
    youtubeLink: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireBeembaiStoreAccess(ctx);

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    if (!store || product.storeId !== store._id) {
      throw new Error("Unauthorized or Product does not belong to Beembai");
    }

    const patch: Record<string, any> = {};
    if (args.title !== undefined) patch.title = args.title;
    if (args.price !== undefined) patch.price = args.price;
    if (args.originalPrice !== undefined) patch.originalPrice = args.originalPrice;
    if (args.categoryName !== undefined) {
      patch.categoryName = args.categoryName;
      patch.categorySlug = args.categoryName
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
    }
    if (args.description !== undefined) patch.description = args.description;
    if (args.condition !== undefined) patch.condition = args.condition;
    if (args.colors !== undefined) patch.colors = args.colors;
    if (args.sizes !== undefined) patch.sizes = args.sizes;
    if (args.gender !== undefined) patch.gender = args.gender;
    if (args.material !== undefined) patch.material = args.material;
    if (args.warranty !== undefined) patch.warranty = args.warranty;
    if (args.weight !== undefined) patch.weight = args.weight;
    if (args.weightClass !== undefined) patch.weightClass = args.weightClass;
    if (args.ram !== undefined) patch.ram = args.ram;
    if (args.storage !== undefined) patch.storage = args.storage;
    if (args.batteryCapacity !== undefined) patch.batteryCapacity = args.batteryCapacity;
    if (args.screenSize !== undefined) patch.screenSize = args.screenSize;
    if (args.displayType !== undefined) patch.displayType = args.displayType;
    if (args.stock !== undefined) patch.stock = args.stock;
    if (args.image !== undefined) patch.image = args.image;
    if (args.images !== undefined) patch.images = args.images;
    if (args.youtubeLink !== undefined) patch.youtubeLink = args.youtubeLink;

    await ctx.db.patch(args.productId, patch);
    return product._id;
  },
});

// ── Mutation: Delete a product ──
export const adminDeleteProduct = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    await requireBeembaiStoreAccess(ctx);

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    if (!store || product.storeId !== store._id) {
      throw new Error("Unauthorized or Product does not belong to Beembai");
    }

    await ctx.db.delete(args.productId);
    return { success: true };
  },
});

// ── Mutation: Bulk delete Beembai Official Store products ──
export const adminDeleteProducts = mutation({
  args: { productIds: v.array(v.id("products")) },
  handler: async (ctx, args) => {
    await requireBeembaiStoreAccess(ctx);

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    if (!store) {
      throw new Error("Beembai Official Store not found");
    }

    const uniqueIds = Array.from(new Set(args.productIds));
    const toDelete: typeof uniqueIds = [];

    for (const productId of uniqueIds) {
      const product = await ctx.db.get(productId);
      if (!product) continue;
      if (product.storeId !== store._id) {
        throw new Error("Unauthorized: one or more products do not belong to Beembai Official Store");
      }
      toDelete.push(productId);
    }

    for (const productId of toDelete) {
      await ctx.db.delete(productId);
    }

    return { deletedCount: toDelete.length };
  },
});

// ── Internal Mutation: Unassign any foreign-import products from Beembai store ──
export const unassignForeignProductStoreIds = internalMutation({
  args: {},
  handler: async (ctx) => {
    const products = await ctx.db
      .query("products")
      .filter((q) =>
        q.or(
          q.eq(q.field("categorySlug"), "foreign-import"),
          q.eq(q.field("tag"), "import")
        )
      )
      .collect();

    let unassigned = 0;
    for (const product of products) {
      if (product.storeId) {
        await ctx.db.patch(product._id, { storeId: undefined });
        unassigned++;
      }
    }
    return { unassigned };
  },
});

// ── Public Mutation: Clean up foreign product store assignments (admin only) ────────
export const runUnassignForeignProducts = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const result: { unassigned: number } = await ctx.runMutation(
      internal.beembaiStore.unassignForeignProductStoreIds,
      {}
    );
    return result;
  },
});

// ── Query: Analytics for Beembai store (admin & store manager) ──
export const getBeembaiStoreAnalytics = query({
  args: {},
  handler: async (ctx) => {
    await requireBeembaiStoreAccess(ctx);

    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", BEEMBAI_STORE_SLUG))
      .unique();
    if (!store) {
      return {
        totalRevenue: 0,
        activeProductsCount: 0,
        activeOrdersCount: 0,
        newBeembaiOrdersCount: 0,
        totalOrdersCount: 0,
      };
    }

    const products = await ctx.db
      .query("products")
      .withIndex("by_storeId", (q) => q.eq("storeId", store._id))
      .collect();

    // Only count local products (strictly excluding foreign imports)
    const localProducts = products.filter(
      (p) => p.categorySlug !== "foreign-import" && p.tag !== "import"
    );

    const allOrders = await ctx.db.query("orders").collect();
    const beembaiOrders = allOrders.filter((o) => {
      // Exclude placed but unpaid orders
      if (o.status === "placed" && o.paymentStatus !== "paid") return false;

      return (
        o.isImportOrder === true ||
        o.items.some((item) => item.storeId === store._id)
      );
    });

    const totalRevenue = beembaiOrders
      .filter((o) => o.paymentStatus === "paid")
      .reduce((sum, o) => sum + o.totalAmount, 0);

    const activeOrdersCount = beembaiOrders.filter(
      (o) => o.status === "placed" || o.status === "processing"
    ).length;

    const newBeembaiOrdersCount = beembaiOrders.filter(
      (o) => o.status === "placed"
    ).length;

    return {
      totalRevenue,
      activeProductsCount: localProducts.length,
      activeOrdersCount,
      newBeembaiOrdersCount,
      totalOrdersCount: beembaiOrders.length,
    };
  },
});


