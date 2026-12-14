import { query, mutation, action, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { api, internal } from "./_generated/api";
import { getFromAddress, getReplyToAddress } from "./emailConfig";
import { otpVerificationEmail } from "./emailTemplates";

// Get user's store
export const getStoreByOwner = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return null;
    }
    return await ctx.db
      .query("stores")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();
  },
});

// Get ALL stores owned by the current user (supports multiple stores)
export const getStoresByOwner = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return [];
    }
    return await ctx.db
      .query("stores")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
  },
});

// Get a store by its slug publicly
export const getStoreBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .first();
  },
});

// Get all products belonging to a specific store publicly (only approved, excluding foreign imports)
export const getProductsByStore = query({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("products")
      .withIndex("by_storeId", (q) => q.eq("storeId", args.storeId))
      .filter((q) =>
        q.and(
          q.or(
            q.eq(q.field("status"), "approved"),
            q.eq(q.field("status"), undefined),
          ),
          q.neq(q.field("categorySlug"), "foreign-import"),
          q.neq(q.field("tag"), "import"),
        ),
      )
      .collect();
  },
});

// Get all products belonging to a specific store for the owner (including pending ones, excluding foreign imports)
export const getProductsByStoreForOwner = query({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      return [];
    }

    return await ctx.db
      .query("products")
      .withIndex("by_storeId", (q) => q.eq("storeId", args.storeId))
      .filter((q) =>
        q.and(
          q.neq(q.field("categorySlug"), "foreign-import"),
          q.neq(q.field("tag"), "import"),
        ),
      )
      .order("desc")
      .collect();
  },
});

// Get a store by its slug, only if owned by the current user
export const getStoreBySlugForOwner = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const store = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .first();
    if (!store || store.userId !== userId) return null;
    return store;
  },
});

// Get a store by its ID, only if owned by the current user (for edit pre-populate)
export const getStoreById = query({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) return null;
    return store;
  },
});

// Helper slug generator
function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

// Create a new store application
export const createStore = mutation({
  args: {
    name: v.string(),
    category: v.string(),
    description: v.string(),
    physicalAddress: v.string(),
    addressLine2: v.optional(v.string()),
    city: v.string(),
    lga: v.optional(v.string()),
    stateName: v.string(),
    country: v.string(),
    email: v.string(),
    phone: v.string(),
    bankName: v.string(),
    bankCode: v.optional(v.string()),
    accountName: v.string(),
    accountNumber: v.string(),
    routingNumber: v.optional(v.string()),
    faceVerificationImage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    // Check if store already exists
    const existing = await ctx.db
      .query("stores")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();

    if (existing) {
      throw new Error("Store application already exists for this user");
    }

    let slug = generateSlug(args.name);
    // Ensure slug is unique
    let slugExists = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .first();

    if (slugExists) {
      slug = `${slug}-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    const storeId = await ctx.db.insert("stores", {
      name: args.name,
      slug,
      logo: "",
      banner: "",
      rating: 5.0,
      verified: false,
      category: args.category,
      description: args.description,
      userId,
      status: "pending",
      physicalAddress: args.physicalAddress,
      addressLine2: args.addressLine2,
      city: args.city,
      lga: args.lga,
      stateName: args.stateName,
      country: args.country,
      email: args.email,
      phone: args.phone,
      bankName: args.bankName,
      bankCode: args.bankCode,
      accountName: args.accountName,
      accountNumber: args.accountNumber,
      routingNumber: args.routingNumber,
      faceVerificationImage: args.faceVerificationImage,
    });

    await ctx.scheduler.runAfter(0, internal.emails.sendStoreApplicationEmails, {
      storeId,
    });

    return storeId;
  },
});

// Update store details
export const updateStore = mutation({
  args: {
    storeId: v.id("stores"),
    name: v.string(),
    slug: v.optional(v.string()),
    category: v.string(),
    description: v.string(),
    physicalAddress: v.string(),
    addressLine2: v.optional(v.string()),
    city: v.string(),
    lga: v.optional(v.string()),
    stateName: v.string(),
    country: v.string(),
    email: v.string(),
    phone: v.string(),
    bankName: v.string(),
    bankCode: v.optional(v.string()),
    accountName: v.string(),
    accountNumber: v.string(),
    routingNumber: v.optional(v.string()),
    faceVerificationImage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      throw new Error("Unauthorized or Store not found");
    }

    // Use manually provided slug or fallback to name generator
    let slug = generateSlug(args.slug || args.name);
    if (slug !== store.slug) {
      const slugExists = await ctx.db
        .query("stores")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .first();

      if (slugExists && slugExists._id !== args.storeId) {
        slug = `${slug}-${Math.floor(1000 + Math.random() * 9000)}`;
      }
    } else {
      slug = store.slug;
    }

    // Update the store
    await ctx.db.patch(args.storeId, {
      name: args.name,
      slug,
      category: args.category,
      description: args.description,
      physicalAddress: args.physicalAddress,
      addressLine2: args.addressLine2,
      city: args.city,
      lga: args.lga,
      stateName: args.stateName,
      country: args.country,
      email: args.email,
      phone: args.phone,
      bankName: args.bankName,
      bankCode: args.bankCode,
      accountName: args.accountName,
      accountNumber: args.accountNumber,
      routingNumber: args.routingNumber,
      faceVerificationImage: args.faceVerificationImage,
    });

    // If store is approved, ensure wallet exists and if banking details are present, refresh Paystack recipient code
    if (store.status === "approved") {
      await ctx.scheduler.runAfter(0, (internal as any).wallets.ensureWalletExistsInternal, {
        storeId: args.storeId,
      });

      if (args.accountNumber && args.bankCode) {
        await ctx.scheduler.runAfter(0, (api as any).wallets.createOrUpdatePaystackRecipientAction, {
          storeId: args.storeId,
          accountName: args.accountName || args.name,
          accountNumber: args.accountNumber,
          bankCode: args.bankCode,
        });
      }
    }

    return args.storeId;
  },
});

// Generate an upload URL for files (images)
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }
    return await ctx.storage.generateUploadUrl();
  },
});

// Update store logo image
export const updateStoreLogo = mutation({
  args: {
    storeId: v.id("stores"),
    storageId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }
    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      throw new Error("Unauthorized or Store not found");
    }

    const logoUrl = await ctx.storage.getUrl(args.storageId);
    if (!logoUrl) {
      throw new Error("File not found");
    }

    await ctx.db.patch(args.storeId, { logo: logoUrl });
    return logoUrl;
  },
});

// Update store banner image
export const updateStoreBanner = mutation({
  args: {
    storeId: v.id("stores"),
    storageId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }
    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      throw new Error("Unauthorized or Store not found");
    }

    const bannerUrl = await ctx.storage.getUrl(args.storageId);
    if (!bannerUrl) {
      throw new Error("File not found");
    }

    await ctx.db.patch(args.storeId, { banner: bannerUrl });
    return bannerUrl;
  },
});

// Update general store details (name, category, description, and location) from dashboard without resetting status
export const updateStoreDetails = mutation({
  args: {
    storeId: v.id("stores"),
    name: v.string(),
    slug: v.optional(v.string()),
    category: v.string(),
    description: v.string(),
    physicalAddress: v.optional(v.string()),
    addressLine2: v.optional(v.string()),
    city: v.optional(v.string()),
    lga: v.optional(v.string()),
    stateName: v.optional(v.string()),
    country: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }
    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      throw new Error("Unauthorized or Store not found");
    }

    let newSlug = store.slug;
    if (args.slug !== undefined && args.slug !== store.slug) {
      newSlug = generateSlug(args.slug);

      // Ensure slug is unique
      let slugExists = await ctx.db
        .query("stores")
        .withIndex("by_slug", (q) => q.eq("slug", newSlug))
        .first();

      if (slugExists && slugExists._id !== args.storeId) {
        newSlug = `${newSlug}-${Math.floor(1000 + Math.random() * 9000)}`;
      }
    } else if (store.name !== args.name) {
      newSlug = generateSlug(args.name);

      // Ensure slug is unique
      let slugExists = await ctx.db
        .query("stores")
        .withIndex("by_slug", (q) => q.eq("slug", newSlug))
        .first();

      if (slugExists && slugExists._id !== args.storeId) {
        newSlug = `${newSlug}-${Math.floor(1000 + Math.random() * 9000)}`;
      }
    }

    await ctx.db.patch(args.storeId, {
      name: args.name,
      slug: newSlug,
      category: args.category,
      description: args.description,
      physicalAddress: args.physicalAddress,
      addressLine2: args.addressLine2,
      city: args.city,
      lga: args.lga,
      stateName: args.stateName,
      country: args.country,
    });

    return { storeId: args.storeId, slug: newSlug };
  },
});

// Mutation to save the generated OTP
export const saveOTP = mutation({
  args: {
    email: v.string(),
    code: v.string(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    // Delete any old OTPs for this email
    const existing = await ctx.db
      .query("storeVerifications")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .collect();

    for (const record of existing) {
      await ctx.db.delete(record._id);
    }

    await ctx.db.insert("storeVerifications", {
      email: args.email,
      code: args.code,
      expiresAt: args.expiresAt,
    });
  },
});

// Mutation to verify the OTP code
export const verifyEmailOTP = mutation({
  args: {
    email: v.string(),
    code: v.string(),
  },
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query("storeVerifications")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .first();

    if (!record) {
      return false;
    }

    if (record.code !== args.code) {
      return false;
    }

    if (record.expiresAt < Date.now()) {
      return false;
    }

    // Clean up used OTP code
    await ctx.db.delete(record._id);
    return true;
  },
});

// Action to send OTP email
export const sendEmailOTP = action({
  args: {
    email: v.string(),
  },
  handler: async (ctx, args) => {
    // Generate 6 digit code
    const digits = "0123456789";
    let token = "";
    for (let i = 0; i < 6; i++) {
      token += digits[Math.floor(Math.random() * 10)];
    }

    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes from now

    // Save token to database via mutation
    await ctx.runMutation(api.store.saveOTP, {
      email: args.email,
      code: token,
      expiresAt,
    });

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      console.warn("RESEND_API_KEY not configured. Mocking email delivery.");
      return { success: true, mocked: true, token }; // return token for developer ease if mock
    }

    try {
      const tpl = otpVerificationEmail({ code: token, purpose: "store" });
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: getFromAddress("auth"),
          reply_to: getReplyToAddress(),
          to: [args.email],
          subject: tpl.subject,
          html: tpl.html,
          text: tpl.text,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Resend API failed: ${errorText}`);
      }

      return { success: true, mocked: false };
    } catch (error) {
      console.error("Failed to send verification email:", error);
      throw new Error("Could not send verification email");
    }
  },
});

// Submit verification documents for a store
export const submitStoreVerification = mutation({
  args: {
    storeId: v.id("stores"),
    businessRegistrationFile: v.string(),
    taxId: v.string(),
    proofOfAddressFile: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      throw new Error("Unauthorized or Store not found");
    }

    await ctx.db.patch(args.storeId, {
      verificationStatus: "under_review",
      businessRegistrationFile: args.businessRegistrationFile,
      taxId: args.taxId,
      proofOfAddressFile: args.proofOfAddressFile,
    });

    await ctx.scheduler.runAfter(
      0,
      internal.emails.sendStoreVerificationSubmittedEmail,
      { storeId: args.storeId },
    );

    return args.storeId;
  },
});

// Get aggregated analytics across all stores owned by the user
export const getSellerAnalyticsAllStores = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        totalSales: 0,
        totalOrders: 0,
        totalProducts: 0,
        averageRating: 5.0,
      };
    }

    const stores = await ctx.db
      .query("stores")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();

    if (stores.length === 0) {
      return {
        totalSales: 0,
        totalOrders: 0,
        totalProducts: 0,
        averageRating: 5.0,
      };
    }

    const storeIds = new Set(stores.map((s) => s._id));

    // Get all products count
    const allProducts = await ctx.db.query("products").collect();
    const sellerProducts = allProducts.filter((p) => p.storeId && storeIds.has(p.storeId));

    // Get all orders and calculate total sales + order counts
    const allOrders = await ctx.db.query("orders").collect();
    const paidOrders = allOrders.filter(
      (order) =>
        order.paymentStatus === "paid" &&
        order.items.some((item) => item.storeId && storeIds.has(item.storeId))
    );

    let totalSales = 0;
    for (const order of paidOrders) {
      const sellerItems = order.items.filter(
        (item) => item.storeId && storeIds.has(item.storeId)
      );
      const subtotal = sellerItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
      totalSales += subtotal;
    }

    // Average rating
    const ratedStores = stores.filter((s) => s.rating > 0);
    const averageRating =
      ratedStores.length > 0
        ? ratedStores.reduce((sum, s) => sum + s.rating, 0) / ratedStores.length
        : 5.0;

    return {
      totalSales,
      totalOrders: paidOrders.length,
      totalProducts: sellerProducts.length,
      averageRating,
    };
  },
});

// Get all products across all stores owned by the user
export const getSellerProductsAllStores = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const stores = await ctx.db
      .query("stores")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();

    if (stores.length === 0) return [];
    const storeIds = new Set(stores.map((s) => s._id));

    const allProducts = await ctx.db.query("products").collect();
    return allProducts
      .filter((p) => p.storeId && storeIds.has(p.storeId))
      .sort((a, b) => b._creationTime - a._creationTime);
  },
});

// Get store analytics for a single store owned by the user
export const getStoreAnalyticsForOwner = query({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { totalSales: 0, totalOrders: 0, totalProducts: 0, averageRating: 5.0 };
    }

    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      throw new Error("Unauthorized or Store not found");
    }

    // Fetch products count
    const products = await ctx.db
      .query("products")
      .withIndex("by_storeId", (q) => q.eq("storeId", args.storeId))
      .collect();

    // Fetch orders and calculate total sales
    const allOrders = await ctx.db.query("orders").collect();
    const paidOrders = allOrders.filter(
      (order) =>
        order.paymentStatus === "paid" &&
        order.items.some((item) => item.storeId === args.storeId)
    );

    let totalSales = 0;
    for (const order of paidOrders) {
      const sellerItems = order.items.filter((item) => item.storeId === args.storeId);
      const subtotal = sellerItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
      totalSales += subtotal;
    }

    return {
      totalSales,
      totalOrders: paidOrders.length,
      totalProducts: products.length,
      averageRating: store.rating || 5.0,
    };
  },
});

// Delete a store owned by the user, along with all its products
export const sellerDeleteStore = mutation({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      throw new Error("Unauthorized or Store not found");
    }

    // Delete all products associated with this store
    const products = await ctx.db
      .query("products")
      .withIndex("by_storeId", (q) => q.eq("storeId", args.storeId))
      .collect();

    for (const product of products) {
      await ctx.db.delete(product._id);
    }

    // Delete the store itself
    await ctx.db.delete(args.storeId);

    return { success: true };
  },
});

/** Internal query to fetch a store by ID (used by GIGL logistics action) */
export const getStoreByIdInternal = internalQuery({
  args: { storeId: v.id("stores") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.storeId);
  },
});


