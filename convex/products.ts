import {
  query,
  mutation,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";

export const getProducts = query({
  args: {},
  handler: async (ctx) => {
    // Only return approved products to regular queries
    return await ctx.db
      .query("products")
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "approved"),
          // Backwards compatibility with seeded products that don't have a status field yet
          q.eq(q.field("status"), undefined),
        ),
      )
      .collect();
  },
});

export const getNewArrivalProducts = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("products")
      .withIndex("by_isNewArrival_and_newArrivalAt", (q) =>
        q.eq("isNewArrival", true),
      )
      .order("desc")
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "approved"),
          q.eq(q.field("status"), undefined),
        ),
      )
      .take(30);
  },
});

export const getStores = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("stores")
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "approved"),
          q.eq(q.field("status"), undefined),
        ),
      )
      .collect();
  },
});

// Create a new product for a store, setting it to pending
export const createProduct = mutation({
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
    storeId: v.id("stores"),
    images: v.optional(v.array(v.string())),
    image: v.string(),
    youtubeLink: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    // Verify the user owns the store
    const store = await ctx.db.get(args.storeId);
    if (!store || store.userId !== userId) {
      throw new Error("Unauthorized or Store not found");
    }

    // Generate categorySlug automatically from categoryName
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
      image: args.image, // main image URL
      description: args.description,
      brand: store.name,
      condition: args.condition,
      colors: args.colors,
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
      stock: args.stock,
      storeId: args.storeId,
      images: args.images,
      youtubeLink: args.youtubeLink,
      status: "pending", // Always pending upon creation
    });

    await ctx.scheduler.runAfter(0, internal.emails.sendProductSubmittedEmail, {
      productId,
    });

    return productId;
  },
});

// Resolve a storage ID to a public URL
export const resolveStorageUrl = mutation({
  args: { storageId: v.string() },
  handler: async (ctx, args) => {
    const url = await ctx.storage.getUrl(args.storageId);
    return url;
  },
});

// Fetch product details by ID with permission checks for pending products
export const getProductDetails = query({
  args: { productId: v.string() },
  handler: async (ctx, args) => {
    // Check if ID is a valid products ID
    let product;
    try {
      const parsedId = ctx.db.normalizeId("products", args.productId);
      if (!parsedId) return null;
      product = await ctx.db.get(parsedId);
    } catch {
      return null;
    }
    if (!product) return null;

    // If product is approved, anyone can see it
    if (product.status === "approved" || product.status === undefined) {
      return product;
    }

    // If pending, only the store owner can see it
    const userId = await getAuthUserId(ctx);
    if (!userId || !product.storeId) return null;

    const store = await ctx.db.get(product.storeId);
    if (store && store.userId === userId) {
      return product;
    }

    return null;
  },
});

// Full-text search for products by title
export const searchProducts = query({
  args: {
    query: v.string(),
  },
  returns: v.array(
    v.object({
      _id: v.id("products"),
      title: v.string(),
      price: v.number(),
      originalPrice: v.optional(v.number()),
      image: v.string(),
      categoryName: v.string(),
      categorySlug: v.string(),
      brand: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    if (!args.query.trim()) return [];

    const results = await ctx.db
      .query("products")
      .withSearchIndex("search_products", (q) => q.search("title", args.query))
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "approved"),
          q.eq(q.field("status"), undefined),
        ),
      )
      .take(10);

    return results.map((p) => ({
      _id: p._id,
      title: p.title,
      price: p.price,
      originalPrice: p.originalPrice,
      image: p.image,
      categoryName: p.categoryName,
      categorySlug: p.categorySlug,
      brand: p.brand,
    }));
  },
});

// Get all categories for search suggestion dropdown
export const getCategories = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("categories").take(20);
  },
});

// Update an existing product
export const updateProduct = mutation({
  args: {
    productId: v.id("products"),
    title: v.string(),
    price: v.number(),
    originalPrice: v.optional(v.number()),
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
    categoryName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const product = await ctx.db.get(args.productId);
    if (!product) {
      throw new Error("Product not found");
    }

    // Verify user owns the store that sells the product
    if (product.storeId) {
      const store = await ctx.db.get(product.storeId);
      if (!store || store.userId !== userId) {
        throw new Error("Unauthorized");
      }
    } else {
      throw new Error("Unauthorized");
    }

    const patch: any = {
      title: args.title,
      price: args.price,
      originalPrice: args.originalPrice,
      description: args.description,
      condition: args.condition,
      colors: args.colors,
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
      stock: args.stock,
    };

    if (args.image !== undefined) patch.image = args.image;
    if (args.images !== undefined) patch.images = args.images;
    if (args.youtubeLink !== undefined) patch.youtubeLink = args.youtubeLink;

    if (args.categoryName !== undefined) {
      patch.categoryName = args.categoryName;
      patch.categorySlug = args.categoryName
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
    }

    await ctx.db.patch(args.productId, patch);
    return args.productId;
  },
});

// Fetch a single category by its slug
export const getCategoryBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("categories")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .unique();
  },
});

// Fetch all approved products for a specific category slug
export const getProductsByCategorySlug = query({
  args: { categorySlug: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("products")
      .withIndex("by_categorySlug", (q) =>
        q.eq("categorySlug", args.categorySlug),
      )
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "approved"),
          q.eq(q.field("status"), undefined),
        ),
      )
      .collect();
  },
});

// Delete an existing product owned by the current user
export const sellerDeleteProduct = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const product = await ctx.db.get(args.productId);
    if (!product) {
      throw new Error("Product not found");
    }

    // Verify user owns the store that sells this product
    if (product.storeId) {
      const store = await ctx.db.get(product.storeId);
      if (!store || store.userId !== userId) {
        throw new Error("Unauthorized");
      }
    } else {
      throw new Error("Unauthorized");
    }

    await ctx.db.delete(args.productId);
    return { success: true };
  },
});

// Delete multiple products owned by the current seller
export const sellerDeleteProducts = mutation({
  args: { productIds: v.array(v.id("products")) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const ownedStores = await ctx.db
      .query("stores")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    const ownedStoreIds = new Set(ownedStores.map((s) => s._id));

    const uniqueIds = Array.from(new Set(args.productIds));
    const toDelete: typeof uniqueIds = [];

    for (const productId of uniqueIds) {
      const product = await ctx.db.get(productId);
      if (!product) continue;
      if (!product.storeId || !ownedStoreIds.has(product.storeId)) {
        throw new Error("Unauthorized: you do not own one or more selected products");
      }
      toDelete.push(productId);
    }

    for (const productId of toDelete) {
      await ctx.db.delete(productId);
    }

    return { deletedCount: toDelete.length };
  },
});

// Create a new foreign product in the database so that it has a valid Convex ID for the cart
export const createForeignProduct = mutation({
  args: {
    title: v.string(),
    price: v.number(),
    image: v.string(),
    description: v.optional(v.string()),
    brand: v.optional(v.string()),
    originalPrice: v.optional(v.number()),
    inStock: v.optional(v.boolean()),
    sourceUrl: v.optional(v.string()),
    variants: v.optional(v.array(v.string())),
    weightKg: v.optional(v.number()),
    originCountry: v.optional(v.string()),
    buyerNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Ensure the Beembai Official Store exists and get its ID
    const beembaiStoreId: string = await ctx.runMutation(
      internal.beembaiStore.getOrCreateBeembaiStoreInternal,
      {},
    );

    const productId = await ctx.db.insert("products", {
      title: args.title,
      categorySlug: "foreign-import",
      categoryName: "Foreign Import",
      price: args.price,
      originalPrice: args.originalPrice,
      image: args.image,
      tag: "import",
      description: args.description,
      brand: args.brand || "International Store",
      condition: "New",
      colors: [],
      productDetails: [],
      isFeatured: false,
      isNewArrival: false,
      isSponsored: false,
      stock: 999,
      status: "approved",
      inStock: args.inStock ?? true,
      sourceUrl: args.sourceUrl,
      variants: args.variants,
      weight: args.weightKg !== undefined ? String(args.weightKg) : undefined,
      originCountry: args.originCountry,
      buyerNote: args.buyerNote?.trim() || undefined,
      storeId: beembaiStoreId as any,
    });
    return productId;
  },
});

// Fast dedicated mutation to update only a product's weight and weight class
export const updateProductWeight = mutation({
  args: {
    productId: v.id("products"),
    weight: v.string(),
    weightClass: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const product = await ctx.db.get(args.productId);
    if (!product) {
      throw new Error("Product not found");
    }

    const user = await ctx.db.get(userId);
    const isAdmin = Boolean(user?.isAdmin && !user?.isBanned);
    const isBeembaiManager = Boolean(user?.isBeembaiManager && !user?.isBanned);

    if (!isAdmin) {
      if (product.storeId) {
        const store = await ctx.db.get(product.storeId);
        const isOwner = Boolean(store && store.userId === userId);
        const isOfficialStoreManager = Boolean(
          isBeembaiManager && store?.slug === "beembai-official",
        );
        if (!isOwner && !isOfficialStoreManager) {
          throw new Error(
            "Unauthorized: you do not own the store for this product",
          );
        }
      } else {
        throw new Error("Unauthorized");
      }
    }

    await ctx.db.patch(args.productId, {
      weight: args.weight,
      weightClass: args.weightClass,
    });

    return args.productId;
  },
});
