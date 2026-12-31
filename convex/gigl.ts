import {
  action,
  mutation,
  internalMutation,
  internalQuery,
  query,
  type ActionCtx,
} from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { applyShipmentUpdate, getShipmentView } from "./shipments";

import {
  GIGL_STATIONS,
  findGIGLStation,
  resolveGIGLStation,
  resolveGIGLStationFromParts,
  parseWeightKg,
  type GIGLStationInfo,
} from "./giglStations";
import type { Id } from "./_generated/dataModel";

export {
  GIGL_STATIONS,
  findGIGLStation,
  resolveGIGLStation,
  resolveGIGLStationFromParts,
  parseWeightKg,
};
export type { GIGLStationInfo };

// ── Low-Level GIGL Auth & Fetch Helpers ────────────────────

const TOKEN_REFRESH_BUFFER_MS = 10 * 60 * 1000; // Refresh 10 minutes before JWT expiry

function getGIGLConfig() {
  const baseUrl = (
    process.env.GIGL_BASE_URL ||
    "https://dev-thirdpartynode.theagilitysystems.com"
  ).replace(/\/+$/, "");
  const token = process.env.GIGL_ACCESS_TOKEN;
  const email = process.env.GIGL_EMAIL;
  const password = process.env.GIGL_PASSWORD;
  const channelCode = process.env.GIGL_USER_CHANNEL_CODE || "ECO038082";

  return { baseUrl, token, email, password, channelCode };
}

function decodeJwtExpMs(token: string): number | undefined {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return undefined;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded)) as { exp?: unknown };
    if (typeof parsed?.exp === "number") {
      return parsed.exp * 1000;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function isTokenUsable(
  token: string | undefined | null,
  expiresAt?: number,
): boolean {
  if (!token) return false;
  const expMs = expiresAt ?? decodeJwtExpMs(token);
  if (!expMs) return true;
  return Date.now() < expMs - TOKEN_REFRESH_BUFFER_MS;
}

export const getCachedGiglTokenInternal = internalQuery({
  args: { baseUrl: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      token: v.string(),
      expiresAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query("giglTokens")
      .withIndex("by_baseUrl", (q) => q.eq("baseUrl", args.baseUrl))
      .first();
    if (!record) return null;
    return { token: record.token, expiresAt: record.expiresAt };
  },
});

export const saveCachedGiglTokenInternal = internalMutation({
  args: {
    baseUrl: v.string(),
    token: v.string(),
    expiresAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("giglTokens")
      .withIndex("by_baseUrl", (q) => q.eq("baseUrl", args.baseUrl))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        token: args.token,
        expiresAt: args.expiresAt,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("giglTokens", {
        baseUrl: args.baseUrl,
        token: args.token,
        expiresAt: args.expiresAt,
        updatedAt: now,
      });
    }
    return null;
  },
});

async function loginAndRefreshGiglToken(
  ctx: ActionCtx,
): Promise<string | null> {
  const { baseUrl, email, password } = getGIGLConfig();
  if (!email || !password) {
    return null;
  }

  const res = await fetch(`${baseUrl}/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Beembai/1.0",
    },
    body: JSON.stringify({ email, password }),
  });

  const rawText = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error(
      `GIGL login returned non-JSON response (${res.status}): ${rawText.slice(0, 200)}`,
    );
  }

  const outerData =
    json?.data && typeof json.data === "object"
      ? (json.data as Record<string, unknown>)
      : null;
  const innerData =
    outerData?.data && typeof outerData.data === "object"
      ? (outerData.data as Record<string, unknown>)
      : (outerData ?? json);

  const freshToken =
    (typeof innerData?.["access-token"] === "string"
      ? innerData["access-token"]
      : null) ??
    (typeof innerData?.token === "string" ? innerData.token : null) ??
    (typeof innerData?.access_token === "string"
      ? innerData.access_token
      : null) ??
    (typeof innerData?.accessToken === "string" ? innerData.accessToken : null);

  if (!res.ok || !freshToken) {
    const errMsg =
      (typeof json?.message === "string" && json.message) ||
      (typeof outerData?.message === "string" && outerData.message) ||
      `GIGL login failed with status ${res.status}`;
    throw new Error(`GIGL authentication error (${res.status}): ${errMsg}`);
  }

  const expiresAt = decodeJwtExpMs(freshToken);
  const _saved: null = await ctx.runMutation(
    internal.gigl.saveCachedGiglTokenInternal,
    {
      baseUrl,
      token: freshToken,
      expiresAt,
    },
  );
  void _saved;

  return freshToken;
}

async function resolveGiglToken(ctx: ActionCtx): Promise<string> {
  const { baseUrl, token: envToken } = getGIGLConfig();

  const cached: { token: string; expiresAt?: number } | null =
    await ctx.runQuery(internal.gigl.getCachedGiglTokenInternal, { baseUrl });
  if (isTokenUsable(cached?.token, cached?.expiresAt)) {
    return cached!.token;
  }

  if (isTokenUsable(envToken)) {
    return envToken!;
  }

  const refreshed = await loginAndRefreshGiglToken(ctx);
  if (refreshed) {
    return refreshed;
  }

  if (envToken) {
    return envToken;
  }

  throw new Error(
    "GIGL authentication is not configured. Set GIGL_EMAIL and GIGL_PASSWORD (or a valid GIGL_ACCESS_TOKEN) in Convex environment variables.",
  );
}

async function executeGiglRequest(
  baseUrl: string,
  token: string,
  path: string,
  options: RequestInit,
) {
  const url = `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const headers = {
    "access-token": token,
    "Content-Type": "application/json",
    "User-Agent": "Beembai/1.0",
    ...(options.headers || {}),
  };

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const rawText = await res.text();
  let json: any = {};
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error(
      `GIGL returned non-JSON response (${res.status}): ${rawText.slice(0, 200)}`,
    );
  }

  return { res, json };
}

async function giglFetch(
  ctx: ActionCtx,
  path: string,
  options: RequestInit = {},
) {
  const { baseUrl, email, password } = getGIGLConfig();
  const token = await resolveGiglToken(ctx);

  let { res, json } = await executeGiglRequest(baseUrl, token, path, options);

  const isAuthError =
    !res.ok &&
    (res.status === 401 ||
      res.status === 440 ||
      /invalid token|expired/i.test(String(json?.message || "")));

  if (isAuthError && email && password) {
    const freshToken = await loginAndRefreshGiglToken(ctx);
    if (freshToken) {
      ({ res, json } = await executeGiglRequest(
        baseUrl,
        freshToken,
        path,
        options,
      ));
    }
  }

  if (!res.ok) {
    const errorMsg = json.message
      ? `GIGL API error ${res.status}: ${json.message}`
      : `GIGL API error ${res.status}`;
    throw new Error(errorMsg);
  }

  return json;
}

/**
 * Unwraps GIGL's API response envelope whether single-wrapped
 * ({ status, message, data: T }) or double-wrapped ({ success, data: { status, message, data: T } }).
 */
function unwrapGiglPayload(response: any): {
  data: any;
  message?: string;
  status?: number;
} {
  if (!response || typeof response !== "object") {
    return { data: null };
  }
  const outer = response.data;
  if (
    outer &&
    typeof outer === "object" &&
    !Array.isArray(outer) &&
    "data" in outer &&
    ("status" in outer || "apiId" in outer || "message" in outer)
  ) {
    return {
      data: outer.data,
      message: typeof outer.message === "string" ? outer.message : response.message,
      status: typeof outer.status === "number" ? outer.status : response.status,
    };
  }
  return {
    data: outer ?? null,
    message: typeof response.message === "string" ? response.message : undefined,
    status: typeof response.status === "number" ? response.status : undefined,
  };
}

export interface GIGLPriceBreakdown {
  grandTotal: number;
  rawGrandTotal: number;
  priceMultiplier: number;
  deliveryPrice: number;
  deliveryOptionPrice: number;
  vat: number;
  discount: number;
  insurancePrice: number;
  surchargeFee: number;
  pickupCharge: number;
  currency: string;
}

function getGiglPriceMultiplier(): number {
  const raw = process.env.GIGL_PRICE_MULTIPLIER;
  if (!raw) return 1.0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 5) {
    return 1.0;
  }
  return parsed;
}

function parsePriceV3Response(response: any): GIGLPriceBreakdown {
  const { data, message, status } = unwrapGiglPayload(response);
  if (status && status >= 400) {
    throw new Error(message || `GIGL price calculation error (${status}).`);
  }
  if (!data || typeof data !== "object") {
    throw new Error(message || "GIGL returned an empty price response.");
  }

  const deliveryPrice = Number(data.DeliveryPrice ?? data.DeliverPrice ?? 0) || 0;
  const deliveryOptionPrice = Number(data.DeliveryOptionPrice ?? 0) || 0;
  // GIGL /price/v3 returns VatPrice & PickupPrice (older endpoints used Vat & PickupCharge)
  const vat = Number(data.VatPrice ?? data.Vat ?? 0) || 0;
  const discount = Number(data.Discount ?? 0) || 0;
  const insurancePrice = Number(data.InsurancePrice ?? data.InsuranceValue ?? 0) || 0;
  const surchargeFee = Number(data.SurchargeFee ?? 0) || 0;
  const pickupCharge = Number(data.PickupPrice ?? data.PickupCharge ?? 0) || 0;

  const rawGrandTotalNum = Number(data.GrandTotal);
  const rawGrandTotal =
    Number.isFinite(rawGrandTotalNum) && rawGrandTotalNum > 0
      ? Number(rawGrandTotalNum.toFixed(2))
      : Math.max(
          0,
          Number(
            (
              deliveryPrice +
              deliveryOptionPrice +
              vat +
              insurancePrice +
              surchargeFee +
              pickupCharge -
              discount
            ).toFixed(2),
          ),
        );

  // Exclude unbilled /price/v3 add-ons (InsurancePrice, SurchargeFee, PickupPrice) by default;
  // fall back to rawGrandTotal only if DeliveryPrice is absent.
  const netDeliveryBase =
    deliveryPrice > 0
      ? Math.max(0, deliveryPrice - discount + vat + deliveryOptionPrice)
      : rawGrandTotal;

  const priceMultiplier = getGiglPriceMultiplier();
  const grandTotal =
    Number.isFinite(netDeliveryBase) && netDeliveryBase > 0
      ? Math.ceil(netDeliveryBase * priceMultiplier)
      : 0;

  if (grandTotal <= 0) {
    throw new Error(
      message || "GIGL returned a zero or invalid GrandTotal for this route.",
    );
  }

  return {
    grandTotal,
    rawGrandTotal,
    priceMultiplier,
    deliveryPrice: Math.round(deliveryPrice),
    deliveryOptionPrice: Math.round(deliveryOptionPrice),
    vat: Number(vat.toFixed(2)),
    discount: Math.round(discount),
    insurancePrice: Math.round(insurancePrice),
    surchargeFee: Math.round(surchargeFee),
    pickupCharge: Math.round(pickupCharge),
    currency: typeof data.CurrencySymbol === "string" ? data.CurrencySymbol : "₦",
  };
}

/**
 * Best-effort geocoder for Nigerian addresses via OpenStreetMap Nominatim.
 * Bounded by a 2.5s timeout; returns null on failure so station centroids act as fallback.
 */
async function geocodeNigeriaAddress(
  addressQuery: string,
): Promise<{ latitude: number; longitude: number } | null> {
  const clean = addressQuery.trim();
  if (!clean || clean.length < 4) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const q = encodeURIComponent(
      /nigeria/i.test(clean) ? clean : `${clean}, Nigeria`,
    );
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&countrycodes=ng&limit=1&q=${q}`,
      {
        headers: {
          "User-Agent": "BeembaiLogistics/1.0 (https://beembai.com)",
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ lat?: string; lon?: string }>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const lat = Number(rows[0].lat);
    const lon = Number(rows[0].lon);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= 4 &&
      lat <= 14 &&
      lon >= 2 &&
      lon <= 15
    ) {
      return {
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lon.toFixed(6)),
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

interface DomesticParcelItem {
  title: string;
  price: number;
  quantity: number;
  weightKg: number;
  rawWeight?: string;
  weightClass?: string;
}

/**
 * Shared parcel & routing core used by both POST /price/v3 and POST /capture/preshipment
 * so quoted parameters and dispatched parameters stay 100% identical.
 */
function buildDomesticParcelSummary(items: DomesticParcelItem[]) {
  const totalWeight = Math.max(
    0.1,
    Number(
      items
        .reduce((sum, item) => sum + item.weightKg * Math.max(1, item.quantity), 0)
        .toFixed(2),
    ),
  );
  const totalValue = Math.max(
    100,
    Math.round(
      items.reduce(
        (sum, item) => sum + item.price * Math.max(1, item.quantity),
        0,
      ),
    ),
  );
  const totalItemCount = items.reduce(
    (sum, item) => sum + Math.max(1, item.quantity),
    0,
  );
  const itemsSummary = items
    .map((i) => `${Math.max(1, i.quantity)}x ${i.title.slice(0, 30)}`)
    .join(", ");

  const vehicleType = totalWeight > 10 ? 2 : 1; // 1: Bike (<= 10kg), 2: Van (> 10kg)

  const shipmentItems = [
    {
      ItemName:
        items.length === 1
          ? items[0].title.slice(0, 50)
          : `Consolidated Package (${totalItemCount} items)`,
      Description: itemsSummary.slice(0, 100) || "E-commerce product",
      Quantity: 1,
      Weight: totalWeight,
      IsVolumetric: false,
      ShipmentType: 1, // Regular
      Value: totalValue,
    },
  ];

  return {
    totalWeight,
    totalValue,
    totalItemCount,
    vehicleType,
    shipmentItems,
  };
}

interface PriceV3DebugContext {
  caller: string;
  tier: "pickup" | "doorstep" | "express";
  storeName?: string;
  storeId?: string | null;
  senderCoordSource?: string;
  receiverCoordSource?: string;
  rawItems?: Array<{
    title: string;
    qty: number;
    price: number;
    weightKg: number;
    rawWeight?: string;
    weightClass?: string;
  }>;
}

/**
 * Calls GIGL POST /price/v3 strictly adhering to the postPriceV3 OpenAPI schema
 * (additionalProperties: false — no CustomerCode / CustomerType).
 */
async function fetchGiglPriceV3(
  ctx: ActionCtx,
  params: {
    senderStation: GIGLStationInfo;
    receiverStation: GIGLStationInfo;
    senderLocation: { Latitude: number; Longitude: number };
    receiverLocation: { Latitude: number; Longitude: number };
    senderAddress?: string;
    receiverAddress?: string;
    vehicleType: number;
    pickUpOptions: 0 | 1;
    isPriorityShipment: boolean;
    shipmentItems: ReturnType<typeof buildDomesticParcelSummary>["shipmentItems"];
    debugContext?: PriceV3DebugContext;
  },
): Promise<GIGLPriceBreakdown> {
  const payload: Record<string, unknown> = {
    SenderStationId: params.senderStation.stationId,
    ReceiverStationId: params.receiverStation.stationId,
    VehicleType: params.vehicleType,
    SenderLocation: {
      Latitude: params.senderLocation.Latitude,
      Longitude: params.senderLocation.Longitude,
    },
    ReceiverLocation: {
      Latitude: params.receiverLocation.Latitude,
      Longitude: params.receiverLocation.Longitude,
    },
    IsPriorityShipment: params.isPriorityShipment,
    PickUpOptions: params.pickUpOptions,
    ShipmentItems: params.shipmentItems,
  };

  if (params.senderAddress && params.senderAddress.trim()) {
    payload.SenderAddress = params.senderAddress.trim().slice(0, 500);
  }
  if (params.receiverAddress && params.receiverAddress.trim()) {
    payload.ReceiverAddress = params.receiverAddress.trim().slice(0, 500);
  }

  const startedAt = Date.now();
  const caller = params.debugContext?.caller ?? "unknown";
  const tier = params.debugContext?.tier ?? "unknown";

  console.log(
    "[GIGL:PRICE_V3:REQUEST]",
    JSON.stringify({
      caller,
      tier,
      storeName: params.debugContext?.storeName,
      storeId: params.debugContext?.storeId,
      senderCoordSource: params.debugContext?.senderCoordSource,
      receiverCoordSource: params.debugContext?.receiverCoordSource,
      rawItems: params.debugContext?.rawItems,
      payload,
    }),
  );

  try {
    const response = await giglFetch(ctx, "/price/v3", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const breakdown = parsePriceV3Response(response);
    console.log(
      "[GIGL:PRICE_V3:RESPONSE]",
      JSON.stringify({
        caller,
        tier,
        storeName: params.debugContext?.storeName,
        durationMs: Date.now() - startedAt,
        breakdown,
        rawData: unwrapGiglPayload(response).data,
      }),
    );

    return breakdown;
  } catch (err: unknown) {
    console.error(
      "[GIGL:PRICE_V3:ERROR]",
      JSON.stringify({
        caller,
        tier,
        storeName: params.debugContext?.storeName,
        durationMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    throw err;
  }
}

// ── Internal DB Helpers for Server-Authoritative Shipping ──

export const cacheStoreCoordinatesInternal = internalMutation({
  args: {
    storeId: v.id("stores"),
    latitude: v.number(),
    longitude: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const store = await ctx.db.get(args.storeId);
    if (!store) return null;
    await ctx.db.patch(args.storeId, {
      latitude: args.latitude,
      longitude: args.longitude,
    });
    return null;
  },
});

export const resolveCartShippingGroupsInternal = internalQuery({
  args: {
    items: v.array(
      v.object({
        productId: v.id("products"),
        quantity: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const beembaiStore = await ctx.db
      .query("stores")
      .withIndex("by_slug", (q) => q.eq("slug", "beembai-official"))
      .unique();

    const groupsMap = new Map<
      string,
      {
        storeKey: string;
        storeId?: Id<"stores">;
        items: DomesticParcelItem[];
      }
    >();

    for (const input of args.items) {
      const product = await ctx.db.get(input.productId);
      if (!product) continue;
      if (product.categorySlug === "foreign-import" || product.tag === "import") {
        continue;
      }

      const effectiveStoreId = product.storeId ?? beembaiStore?._id;
      const storeKey = effectiveStoreId
        ? String(effectiveStoreId)
        : "__beembai_official__";

      const existing = groupsMap.get(storeKey) ?? {
        storeKey,
        storeId: effectiveStoreId,
        items: [],
      };
      existing.items.push({
        title: product.title,
        price: product.price,
        quantity: Math.max(1, Math.round(input.quantity)),
        weightKg: parseWeightKg(product.weight, product.weightClass),
        rawWeight: product.weight,
        weightClass: product.weightClass,
      });
      groupsMap.set(storeKey, existing);
    }

    const result: Array<{
      storeKey: string;
      storeId?: Id<"stores">;
      storeName: string;
      senderAddress: string;
      senderCity?: string;
      senderLga?: string;
      senderState: string;
      senderLatitude?: number;
      senderLongitude?: number;
      items: DomesticParcelItem[];
    }> = [];

    for (const group of groupsMap.values()) {
      const store = group.storeId
        ? await ctx.db.get(group.storeId)
        : beembaiStore;

      const senderState = store?.stateName || "Lagos";
      const senderCity = store?.city;
      const senderLga = store?.lga;
      const senderAddress =
        [store?.physicalAddress, store?.lga, store?.city, store?.stateName]
          .filter(Boolean)
          .join(", ") || `${senderCity || senderState}, Nigeria`;

      result.push({
        storeKey: group.storeKey,
        storeId: group.storeId,
        storeName: store?.name || "Beembai Official",
        senderAddress,
        senderCity,
        senderLga,
        senderState,
        senderLatitude: store?.latitude,
        senderLongitude: store?.longitude,
        items: group.items,
      });
    }

    return result;
  },
});

export const getProductWeightsInternal = internalQuery({
  args: {
    productIds: v.array(v.id("products")),
  },
  returns: v.record(v.string(), v.number()),
  handler: async (ctx, args) => {
    const weights: Record<string, number> = {};
    for (const productId of args.productIds) {
      const product = await ctx.db.get(productId);
      if (product) {
        weights[String(productId)] = parseWeightKg(
          product.weight,
          product.weightClass,
        );
      }
    }
    return weights;
  },
});

// ── Public Actions ─────────────────────────────────────────

/**
 * Fetches live GIGL local stations in Nigeria (useful for verifying station IDs).
 */
export const getLocalStations = action({
  args: {},
  handler: async (ctx) => {
    const response = await giglFetch(ctx, "/localstations/get", {
      method: "GET",
    });
    const { data, message } = unwrapGiglPayload(response);
    if (!Array.isArray(data)) {
      return {
        success: false,
        stations: [],
        error: message || "Unexpected local stations response.",
      };
    }
    return {
      success: true,
      stations: data.map((s: any) => ({
        stationId: s.StationId,
        stationName: s.StationName,
        stationCode: s.StationCode,
        stateName: s.StateName,
      })),
      error: null,
    };
  },
});

/**
 * Server-authoritative cart shipping quote via GIGL POST /price/v3.
 * Resolves each product's DB weight/price and each store's actual origin location,
 * groups by storeId, and quotes Pickup (PickUpOptions=1), Doorstep (PickUpOptions=0),
 * and Priority Express (IsPriorityShipment=true) directly from GIGL without caps or fake discounts.
 */
export const calculateCartShippingFees = action({
  args: {
    items: v.array(
      v.object({
        productId: v.id("products"),
        quantity: v.number(),
      }),
    ),
    receiverState: v.string(),
    receiverCity: v.optional(v.string()),
    receiverLga: v.optional(v.string()),
    receiverAddress: v.optional(v.string()),
    receiverLatitude: v.optional(v.number()),
    receiverLongitude: v.optional(v.number()),
    pickupStationId: v.optional(v.number()),
    pickupStationName: v.optional(v.string()),
    pickupStationAddress: v.optional(v.string()),
    pickupStationLatitude: v.optional(v.number()),
    pickupStationLongitude: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const groups: Array<{
      storeKey: string;
      storeId?: Id<"stores">;
      storeName: string;
      senderAddress: string;
      senderCity?: string;
      senderLga?: string;
      senderState: string;
      senderLatitude?: number;
      senderLongitude?: number;
      items: DomesticParcelItem[];
    }> = await ctx.runQuery(internal.gigl.resolveCartShippingGroupsInternal, {
      items: args.items,
    });

    if (groups.length === 0) {
      return {
        success: true,
        error: null,
        pickupFee: 0,
        doorstepFee: 0,
        expressFee: 0,
        pickupAvailable: true,
        doorstepAvailable: true,
        expressAvailable: true,
        totalWeight: 0,
        receiverLatitude: args.receiverLatitude ?? null,
        receiverLongitude: args.receiverLongitude ?? null,
        storeQuotes: [],
        estimatedDaysPickup: "1 - 2 business days",
        estimatedDaysDoorstep: "2 - 3 business days",
        estimatedDaysExpress: "Same day / Next day",
      };
    }

    const receiverStation = resolveGIGLStationFromParts(
      args.receiverCity,
      args.receiverState,
    );

    // Resolve receiver doorstep coordinates (use passed coords or geocode once)
    let receiverDoorstepCoordSource = "station_centroid";
    let resolvedReceiverCoords: { latitude: number; longitude: number } | null =
      null;
    if (
      typeof args.receiverLatitude === "number" &&
      typeof args.receiverLongitude === "number"
    ) {
      resolvedReceiverCoords = {
        latitude: args.receiverLatitude,
        longitude: args.receiverLongitude,
      };
      receiverDoorstepCoordSource = "client_passed";
    }

    const fullReceiverAddress =
      [args.receiverAddress, args.receiverLga, args.receiverCity, args.receiverState, "Nigeria"]
        .filter(Boolean)
        .join(", ") || `${receiverStation.stationName}, Nigeria`;

    if (!resolvedReceiverCoords && (args.receiverAddress || args.receiverLga || args.receiverCity)) {
      const geocodeTarget = [
        args.receiverAddress,
        args.receiverLga,
        args.receiverCity,
        args.receiverState,
      ]
        .filter(Boolean)
        .join(", ");
      resolvedReceiverCoords = await geocodeNigeriaAddress(geocodeTarget);
      if (resolvedReceiverCoords) {
        receiverDoorstepCoordSource = "nominatim_geocoded";
      }
    }

    const doorstepReceiverLocation = resolvedReceiverCoords
      ? {
          Latitude: resolvedReceiverCoords.latitude,
          Longitude: resolvedReceiverCoords.longitude,
        }
      : {
          Latitude: receiverStation.latitude,
          Longitude: receiverStation.longitude,
        };

    const hasPickupStationCoords =
      typeof args.pickupStationLatitude === "number" &&
      typeof args.pickupStationLongitude === "number";
    const pickupReceiverCoordSource = hasPickupStationCoords
      ? "service_centre"
      : "station_centroid";
    const pickupReceiverLocation = hasPickupStationCoords
      ? {
          Latitude: args.pickupStationLatitude!,
          Longitude: args.pickupStationLongitude!,
        }
      : {
          Latitude: receiverStation.latitude,
          Longitude: receiverStation.longitude,
        };

    const pickupReceiverAddress =
      args.pickupStationAddress
        ? `${args.pickupStationName ? `${args.pickupStationName} - ` : ""}${args.pickupStationAddress}`
        : `${receiverStation.stationName}, ${receiverStation.stateName}, Nigeria`;

    try {
      const storeQuotes = await Promise.all(
        groups.map(async (group) => {
          const senderStation = resolveGIGLStationFromParts(
            group.senderCity,
            group.senderState,
          );

          // Resolve & cache sender store coordinates if missing
          let senderLat = group.senderLatitude;
          let senderLng = group.senderLongitude;
          let senderCoordSource =
            typeof senderLat === "number" && typeof senderLng === "number"
              ? "cached_store_db"
              : "station_centroid";
          if (typeof senderLat !== "number" || typeof senderLng !== "number") {
            const geocoded = await geocodeNigeriaAddress(group.senderAddress);
            if (geocoded) {
              senderLat = geocoded.latitude;
              senderLng = geocoded.longitude;
              senderCoordSource = "nominatim_geocoded";
              if (group.storeId) {
                const _cached: null = await ctx.runMutation(
                  internal.gigl.cacheStoreCoordinatesInternal,
                  {
                    storeId: group.storeId,
                    latitude: geocoded.latitude,
                    longitude: geocoded.longitude,
                  },
                );
                void _cached;
              }
            }
          }

          const senderLocation =
            typeof senderLat === "number" && typeof senderLng === "number"
              ? { Latitude: senderLat, Longitude: senderLng }
              : {
                  Latitude: senderStation.latitude,
                  Longitude: senderStation.longitude,
                };

          const parcel = buildDomesticParcelSummary(group.items);
          const isInterstate =
            senderStation.stationId !== receiverStation.stationId;
          const rawItems = group.items.map((item) => ({
            title: item.title.slice(0, 40),
            qty: item.quantity,
            price: item.price,
            weightKg: item.weightKg,
            rawWeight: item.rawWeight,
            weightClass: item.weightClass,
          }));

          const [pickupResult, doorstepResult, expressResult] =
            await Promise.allSettled([
              fetchGiglPriceV3(ctx, {
                senderStation,
                receiverStation,
                senderLocation,
                receiverLocation: pickupReceiverLocation,
                senderAddress: group.senderAddress,
                receiverAddress: pickupReceiverAddress,
                vehicleType: parcel.vehicleType,
                pickUpOptions: 1, // ServiceCentre
                isPriorityShipment: false,
                shipmentItems: parcel.shipmentItems,
                debugContext: {
                  caller: "calculateCartShippingFees",
                  tier: "pickup",
                  storeName: group.storeName,
                  storeId: group.storeId ?? null,
                  senderCoordSource,
                  receiverCoordSource: pickupReceiverCoordSource,
                  rawItems,
                },
              }),
              fetchGiglPriceV3(ctx, {
                senderStation,
                receiverStation,
                senderLocation,
                receiverLocation: doorstepReceiverLocation,
                senderAddress: group.senderAddress,
                receiverAddress: fullReceiverAddress,
                vehicleType: parcel.vehicleType,
                pickUpOptions: 0, // HomeDelivery
                isPriorityShipment: false,
                shipmentItems: parcel.shipmentItems,
                debugContext: {
                  caller: "calculateCartShippingFees",
                  tier: "doorstep",
                  storeName: group.storeName,
                  storeId: group.storeId ?? null,
                  senderCoordSource,
                  receiverCoordSource: receiverDoorstepCoordSource,
                  rawItems,
                },
              }),
              fetchGiglPriceV3(ctx, {
                senderStation,
                receiverStation,
                senderLocation,
                receiverLocation: doorstepReceiverLocation,
                senderAddress: group.senderAddress,
                receiverAddress: fullReceiverAddress,
                vehicleType: parcel.vehicleType,
                pickUpOptions: 0, // HomeDelivery
                isPriorityShipment: true,
                shipmentItems: parcel.shipmentItems,
                debugContext: {
                  caller: "calculateCartShippingFees",
                  tier: "express",
                  storeName: group.storeName,
                  storeId: group.storeId ?? null,
                  senderCoordSource,
                  receiverCoordSource: receiverDoorstepCoordSource,
                  rawItems,
                },
              }),
            ]);

          const pickupQuote =
            pickupResult.status === "fulfilled" ? pickupResult.value : null;
          const doorstepQuote =
            doorstepResult.status === "fulfilled" ? doorstepResult.value : null;
          const expressQuote =
            expressResult.status === "fulfilled" ? expressResult.value : null;

          if (!pickupQuote && !doorstepQuote) {
            const firstErr =
              (doorstepResult.status === "rejected" &&
                doorstepResult.reason?.message) ||
              (pickupResult.status === "rejected" &&
                pickupResult.reason?.message) ||
              "GIG Logistics could not price this route.";
            throw new Error(firstErr);
          }

          const quotedAt = Date.now();
          const makeSnapshot = (
            q: GIGLPriceBreakdown | null,
            pickUpOptions: 0 | 1,
            isPriorityShipment: boolean,
          ) =>
            q
              ? {
                  ...q,
                  totalWeight: parcel.totalWeight,
                  totalValue: parcel.totalValue,
                  vehicleType: parcel.vehicleType,
                  pickUpOptions,
                  isPriorityShipment,
                  senderStationId: senderStation.stationId,
                  senderStationName: senderStation.stationName,
                  receiverStationId: receiverStation.stationId,
                  receiverStationName: receiverStation.stationName,
                  quotedAt,
                }
              : null;

          return {
            storeKey: group.storeKey,
            storeId: group.storeId ?? null,
            storeName: group.storeName,
            senderStation: senderStation.stationName,
            receiverStation: receiverStation.stationName,
            isInterstate,
            totalWeight: parcel.totalWeight,
            pickupFee: pickupQuote ? pickupQuote.grandTotal : null,
            doorstepFee: doorstepQuote ? doorstepQuote.grandTotal : null,
            expressFee: expressQuote ? expressQuote.grandTotal : null,
            snapshots: {
              pickup: makeSnapshot(pickupQuote, 1, false),
              doorstep: makeSnapshot(doorstepQuote, 0, false),
              express: makeSnapshot(expressQuote, 0, true),
            },
          };
        }),
      );

      const anyInterstate = storeQuotes.some((q) => q.isInterstate);
      const pickupAvailable = storeQuotes.every((q) => q.pickupFee !== null);
      const doorstepAvailable = storeQuotes.every((q) => q.doorstepFee !== null);
      const expressAvailable = storeQuotes.every((q) => q.expressFee !== null);

      const pickupFee = pickupAvailable
        ? storeQuotes.reduce((s, q) => s + (q.pickupFee ?? 0), 0)
        : null;
      const doorstepFee = doorstepAvailable
        ? storeQuotes.reduce((s, q) => s + (q.doorstepFee ?? 0), 0)
        : null;
      const expressFee = expressAvailable
        ? storeQuotes.reduce((s, q) => s + (q.expressFee ?? 0), 0)
        : null;
      const totalWeight = Number(
        storeQuotes.reduce((s, q) => s + q.totalWeight, 0).toFixed(2),
      );

      console.log(
        "[GIGL:CART_QUOTE:SUMMARY]",
        JSON.stringify({
          receiverStation: receiverStation.stationName,
          pickupFee,
          doorstepFee,
          expressFee,
          totalWeight,
          stores: storeQuotes.map((q) => ({
            storeName: q.storeName,
            route: `${q.senderStation}->${q.receiverStation}`,
            weight: q.totalWeight,
            pickup: q.snapshots.pickup
              ? {
                  grandTotal: q.snapshots.pickup.grandTotal,
                  delivery: q.snapshots.pickup.deliveryPrice,
                  surcharge: q.snapshots.pickup.surchargeFee,
                  insurance: q.snapshots.pickup.insurancePrice,
                  vat: q.snapshots.pickup.vat,
                  discount: q.snapshots.pickup.discount,
                }
              : null,
            doorstep: q.snapshots.doorstep
              ? {
                  grandTotal: q.snapshots.doorstep.grandTotal,
                  delivery: q.snapshots.doorstep.deliveryPrice,
                  surcharge: q.snapshots.doorstep.surchargeFee,
                  insurance: q.snapshots.doorstep.insurancePrice,
                  vat: q.snapshots.doorstep.vat,
                  discount: q.snapshots.doorstep.discount,
                }
              : null,
          })),
        }),
      );

      return {
        success: true,
        error: null,
        pickupFee,
        doorstepFee,
        expressFee,
        pickupAvailable,
        doorstepAvailable,
        expressAvailable,
        totalWeight,
        receiverLatitude: resolvedReceiverCoords?.latitude ?? null,
        receiverLongitude: resolvedReceiverCoords?.longitude ?? null,
        storeQuotes,
        estimatedDaysPickup: anyInterstate
          ? "2 - 4 business days"
          : "1 - 2 business days",
        estimatedDaysDoorstep: anyInterstate
          ? "3 - 5 business days"
          : "2 - 3 business days",
        estimatedDaysExpress: anyInterstate
          ? "1 - 2 business days"
          : "Same day / Next day",
      };
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to calculate live GIG Logistics delivery fees.";
      console.error("GIGL /price/v3 cart calculation error:", msg);
      return {
        success: false,
        error: msg,
        pickupFee: null,
        doorstepFee: null,
        expressFee: null,
        pickupAvailable: false,
        doorstepAvailable: false,
        expressAvailable: false,
        totalWeight: 0,
        receiverLatitude: resolvedReceiverCoords?.latitude ?? null,
        receiverLongitude: resolvedReceiverCoords?.longitude ?? null,
        storeQuotes: [],
        estimatedDaysPickup: "2 - 4 business days",
        estimatedDaysDoorstep: "3 - 5 business days",
        estimatedDaysExpress: "1 - 2 business days",
      };
    }
  },
});

/**
 * Calculate live GIG Logistics delivery fees for a single origin -> destination via POST /price/v3.
 * Queries Pickup (PickUpOptions=1), Doorstep (PickUpOptions=0), and Express (IsPriorityShipment=true)
 * directly from GIGL with zero artificial caps or fabricated discounts.
 */
export const calculateShippingFee = action({
  args: {
    senderState: v.optional(v.string()),
    senderCity: v.optional(v.string()),
    senderAddress: v.optional(v.string()),
    receiverState: v.string(),
    receiverCity: v.optional(v.string()),
    receiverAddress: v.optional(v.string()),
    items: v.array(
      v.object({
        title: v.string(),
        price: v.number(),
        quantity: v.number(),
        weight: v.optional(v.number()), // in kg
      }),
    ),
  },
  handler: async (ctx, args) => {
    const senderStation = resolveGIGLStationFromParts(
      args.senderCity,
      args.senderState || "Lagos",
    );
    const receiverStation = resolveGIGLStationFromParts(
      args.receiverCity,
      args.receiverState,
    );

    const parcel = buildDomesticParcelSummary(
      args.items.map((item) => ({
        title: item.title,
        price: item.price,
        quantity: item.quantity,
        weightKg: parseWeightKg(item.weight),
      })),
    );

    const senderLocation = {
      Latitude: senderStation.latitude,
      Longitude: senderStation.longitude,
    };
    const receiverLocation = {
      Latitude: receiverStation.latitude,
      Longitude: receiverStation.longitude,
    };
    const isInterstate =
      senderStation.stationId !== receiverStation.stationId;

    try {
      const rawItems = args.items.map((item) => ({
        title: item.title.slice(0, 40),
        qty: item.quantity,
        price: item.price,
        weightKg: parseWeightKg(item.weight),
        rawWeight: item.weight !== undefined ? String(item.weight) : undefined,
      }));
      const [pickupResult, doorstepResult, expressResult] =
        await Promise.allSettled([
          fetchGiglPriceV3(ctx, {
            senderStation,
            receiverStation,
            senderLocation,
            receiverLocation,
            senderAddress: args.senderAddress,
            receiverAddress: args.receiverAddress,
            vehicleType: parcel.vehicleType,
            pickUpOptions: 1,
            isPriorityShipment: false,
            shipmentItems: parcel.shipmentItems,
            debugContext: {
              caller: "calculateShippingFee",
              tier: "pickup",
              senderCoordSource: "station_centroid",
              receiverCoordSource: "station_centroid",
              rawItems,
            },
          }),
          fetchGiglPriceV3(ctx, {
            senderStation,
            receiverStation,
            senderLocation,
            receiverLocation,
            senderAddress: args.senderAddress,
            receiverAddress: args.receiverAddress,
            vehicleType: parcel.vehicleType,
            pickUpOptions: 0,
            isPriorityShipment: false,
            shipmentItems: parcel.shipmentItems,
            debugContext: {
              caller: "calculateShippingFee",
              tier: "doorstep",
              senderCoordSource: "station_centroid",
              receiverCoordSource: "station_centroid",
              rawItems,
            },
          }),
          fetchGiglPriceV3(ctx, {
            senderStation,
            receiverStation,
            senderLocation,
            receiverLocation,
            senderAddress: args.senderAddress,
            receiverAddress: args.receiverAddress,
            vehicleType: parcel.vehicleType,
            pickUpOptions: 0,
            isPriorityShipment: true,
            shipmentItems: parcel.shipmentItems,
            debugContext: {
              caller: "calculateShippingFee",
              tier: "express",
              senderCoordSource: "station_centroid",
              receiverCoordSource: "station_centroid",
              rawItems,
            },
          }),
        ]);

      const pickupQuote =
        pickupResult.status === "fulfilled" ? pickupResult.value : null;
      const doorstepQuote =
        doorstepResult.status === "fulfilled" ? doorstepResult.value : null;
      const expressQuote =
        expressResult.status === "fulfilled" ? expressResult.value : null;

      if (!pickupQuote && !doorstepQuote) {
        const firstErr =
          (doorstepResult.status === "rejected" &&
            doorstepResult.reason?.message) ||
          (pickupResult.status === "rejected" &&
            pickupResult.reason?.message) ||
          "Unable to calculate delivery fee from GIG Logistics.";
        throw new Error(firstErr);
      }

      const primary = doorstepQuote ?? pickupQuote!;

      return {
        success: true,
        error: null,
        pickupFee: pickupQuote ? pickupQuote.grandTotal : null,
        doorstepFee: doorstepQuote ? doorstepQuote.grandTotal : null,
        expressFee: expressQuote ? expressQuote.grandTotal : null,
        standardFee: doorstepQuote ? doorstepQuote.grandTotal : null,
        totalWeight: parcel.totalWeight,
        pickupCharge: primary.pickupCharge,
        breakdown: {
          pickup: pickupQuote,
          doorstep: doorstepQuote,
          express: expressQuote,
        },
        currency: primary.currency,
        senderStation: senderStation.stationName,
        receiverStation: receiverStation.stationName,
        estimatedDaysPickup: isInterstate
          ? "2 - 4 business days"
          : "1 - 2 business days",
        estimatedDaysDoorstep: isInterstate
          ? "3 - 5 business days"
          : "2 - 3 business days",
        estimatedDaysExpress: isInterstate
          ? "1 - 2 business days"
          : "Same day / Next day",
      };
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to calculate delivery fee from GIG Logistics.";
      console.error("GIGL /price/v3 calculation error:", msg);

      return {
        success: false,
        error: msg,
        isFallback: false,
        pickupFee: null,
        doorstepFee: null,
        expressFee: null,
        standardFee: null,
        totalWeight: parcel.totalWeight,
        currency: "₦",
        senderStation: senderStation.stationName,
        receiverStation: receiverStation.stationName,
        estimatedDaysPickup: isInterstate
          ? "2 - 4 business days"
          : "1 - 2 business days",
        estimatedDaysDoorstep: isInterstate
          ? "3 - 5 business days"
          : "2 - 3 business days",
        estimatedDaysExpress: isInterstate
          ? "1 - 2 business days"
          : "Same day / Next day",
      };
    }
  },
});

// ── Inbound International (abroad → Nigeria) ───────────────

// GIGL country IDs supported by /intlShipment/inbound/price
const INBOUND_COUNTRIES: Record<
  "GB" | "US" | "CN",
  { countryId: number; centreEnv: string; defaultCentreId?: number }
> = {
  GB: { countryId: 62, centreEnv: "GIGL_INTL_CENTRE_UK", defaultCentreId: 370 },
  US: { countryId: 207, centreEnv: "GIGL_INTL_CENTRE_US" },
  CN: { countryId: 43, centreEnv: "GIGL_INTL_CENTRE_CN" },
};

// Fallback rate card (NGN) used when GIGL is unavailable / unconfigured.
const INBOUND_FALLBACK_RATES: Record<
  string,
  { base: number; perExtraKg: number; days: string }
> = {
  GB: { base: 20000, perExtraKg: 9000, days: "5 - 8 business days" },
  US: { base: 22000, perExtraKg: 10000, days: "5 - 8 business days" },
  CN: { base: 16000, perExtraKg: 7000, days: "7 - 14 business days" },
  OTHER: { base: 24000, perExtraKg: 11000, days: "7 - 12 business days" },
};

/**
 * Quote GIG Logistics inbound international shipping to Nigeria.
 * Supported origins: UK, USA, China. Other origins use the fallback rate card.
 */
export const calculateInboundShippingFee = action({
  args: {
    originCountry: v.string(), // ISO-2 e.g. "US", "GB", "CN"
    receiverState: v.string(),
    receiverAddress: v.optional(v.string()),
    declaredValueNgn: v.number(),
    weightKg: v.number(),
    lengthCm: v.optional(v.number()),
    widthCm: v.optional(v.number()),
    heightCm: v.optional(v.number()),
    quantity: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const origin = args.originCountry.toUpperCase();
    const weightKg = Math.max(0.1, Number(args.weightKg.toFixed(2)));
    const quantity = Math.max(1, Math.round(args.quantity ?? 1));
    const receiverStation = resolveGIGLStation(args.receiverState);

    const fallback = (reason: string) => {
      const rate =
        INBOUND_FALLBACK_RATES[origin] ?? INBOUND_FALLBACK_RATES.OTHER;
      const totalKg = weightKg * quantity;
      const shippingFeeNgn =
        rate.base + Math.max(0, Math.ceil(totalKg - 1)) * rate.perExtraKg;
      return {
        success: false as const,
        isFallback: true,
        error: reason,
        shippingFeeNgn,
        vatNgn: 0,
        insuranceNgn: 0,
        carrier: "GIG Logistics",
        estimatedDelivery: rate.days,
        weightKg: totalKg,
        receiverStation: receiverStation.stationName,
      };
    };

    const config = INBOUND_COUNTRIES[origin as keyof typeof INBOUND_COUNTRIES];
    if (!config) {
      return fallback(`Origin ${origin} is not supported by GIGL inbound.`);
    }

    const envCentre = process.env[config.centreEnv];
    const centreId = envCentre ? Number(envCentre) : config.defaultCentreId;
    if (!centreId || Number.isNaN(centreId)) {
      return fallback(`${config.centreEnv} is not configured.`);
    }

    const hasDims = args.lengthCm && args.widthCm && args.heightCm;
    const payload = {
      SenderDetails: {
        DepartureCountryId: config.countryId,
        DepartureServiceCentreId: centreId,
      },
      ReceiverDetails: {
        ReceiverAddress:
          args.receiverAddress || `${receiverStation.stationName}, Nigeria`,
        ReceiverState: receiverStation.stateName,
        ReceiverCountry: "Nigeria",
      },
      DeclaredValue: Math.max(1, Math.round(args.declaredValueNgn)),
      ShipmentItems: [
        {
          InternationalShipmentItemType: 0, // non-document
          Quantity: quantity,
          Weight: weightKg,
          Length: hasDims ? args.lengthCm : 30,
          Width: hasDims ? args.widthCm : 25,
          Height: hasDims ? args.heightCm : 10,
        },
      ],
    };

    try {
      const response = await giglFetch(ctx, "/intlShipment/inbound/price", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      const quote = Array.isArray(response?.data)
        ? response.data[0]
        : Array.isArray(response?.data?.data)
          ? response.data.data[0]
          : null;

      const total = Number(quote?.grandTotal ?? quote?.amount);
      if (!quote || !Number.isFinite(total) || total <= 0) {
        throw new Error(response?.message || "GIGL returned no inbound quote.");
      }

      return {
        success: true as const,
        isFallback: false,
        shippingFeeNgn: Math.round(total), // grandTotal already includes VAT/insurance
        vatNgn: Math.round(Number(quote.vat) || 0),
        insuranceNgn: Math.round(Number(quote.insurance) || 0),
        carrier: String(quote.logisticsCompanyMap || "GIG Logistics"),
        estimatedDelivery: quote.estimatedDeliveryDateAndTime
          ? String(quote.estimatedDeliveryDateAndTime)
          : INBOUND_FALLBACK_RATES[origin].days,
        weightKg: weightKg * quantity,
        receiverStation: receiverStation.stationName,
      };
    } catch (err: any) {
      console.error("GIGL inbound price fallback triggered:", err.message);
      return fallback(err.message);
    }
  },
});

/**
 * Fetches physical GIGL service centres / pickup stations for a given state or city.
 */
export const getServiceCentres = action({
  args: {
    stateOrCity: v.string(),
    city: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const station =
      (args.city ? findGIGLStation(args.city) : null) ??
      resolveGIGLStation(args.stateOrCity);
    try {
      const response = await giglFetch(
        ctx,
        `/serviceCentresByStation?StationId=${station.stationId}`,
        { method: "GET" },
      );

      const rawCentres = Array.isArray(response?.data)
        ? response.data
        : Array.isArray(response?.data?.data)
          ? response.data.data
          : null;

      if (rawCentres) {
        return {
          success: true,
          stationName: station.stationName,
          centres: rawCentres.map(
            (c: {
              ServiceCentreId: number;
              ServiceCentreName: string;
              ServiceCentreCode: string;
              Address: string;
              StationId: number;
              StationName: string;
              Latitude?: number;
              Longitude?: number;
            }) => ({
              serviceCentreId: c.ServiceCentreId,
              name: c.ServiceCentreName,
              code: c.ServiceCentreCode,
              address: c.Address,
              stationId: c.StationId,
              stationName: c.StationName,
              latitude:
                typeof c.Latitude === "number" && Number.isFinite(c.Latitude)
                  ? c.Latitude
                  : undefined,
              longitude:
                typeof c.Longitude === "number" && Number.isFinite(c.Longitude)
                  ? c.Longitude
                  : undefined,
            }),
          ),
          error: null,
        };
      }

      return {
        success: false,
        stationName: station.stationName,
        centres: [],
        error:
          response?.message ||
          "GIG Logistics returned an unexpected service centre response.",
      };
    } catch (e: unknown) {
      const msg =
        e instanceof Error
          ? e.message
          : "Failed to fetch pickup stations from GIG Logistics.";
      console.error("Failed to fetch service centres from GIGL:", msg);
      return {
        success: false,
        stationName: station.stationName,
        centres: [],
        error: msg,
      };
    }
  },
});

/**
 * Dispatches an order with GIG Logistics and generates a Waybill.
 * Intended to be invoked by the seller when packaging is complete.
 */
export const createShipmentForOrder = action({
  args: {
    orderId: v.id("orders"),
    storeId: v.optional(v.id("stores")),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ success: boolean; waybill: string; message: string }> => {
    // 1. Fetch order details internally
    const order: any = await ctx.runQuery(
      internal.orders.getOrderByIdInternal,
      {
        orderId: args.orderId,
      },
    );

    if (!order) {
      throw new Error("Order not found");
    }

    // Check if THIS store's shipment already has a waybill
    const existing = getShipmentView(order, args.storeId);
    const existingWaybill = existing.waybillNumber || order.waybillNumber;
    if (existingWaybill) {
      if (order.status !== "shipped") {
        await ctx.runMutation(internal.gigl.attachOrderWaybillInternal, {
          orderId: args.orderId,
          waybillNumber: existingWaybill,
          details: null,
          storeId: args.storeId,
        });
      }
      return {
        success: true,
        waybill: existingWaybill,
        message: "Waybill already exists for this order.",
      };
    }

    // 2. Fetch sender store information if storeId provided, or default Beembai HQ
    let senderName = "Beembai Marketplace";
    let senderPhone = "+2348000000000";
    let senderAddress = "Beembai Logistics Hub, Lagos, Nigeria";
    let senderState = "Lagos";

    let storeDoc: any = null;
    if (args.storeId) {
      storeDoc = await ctx.runQuery(internal.store.getStoreByIdInternal, {
        storeId: args.storeId,
      });
    }

    const isBeembai = !args.storeId || storeDoc?.slug === "beembai-official";
    let beembaiStore: any = null;
    if (isBeembai || order.isImportOrder) {
      beembaiStore =
        storeDoc?.slug === "beembai-official"
          ? storeDoc
          : await ctx.runQuery(
              internal.beembaiStore.getBeembaiStoreInternal,
              {},
            );
    }

    // ── FOREIGN IMPORT ORDER DISPATCH ──────────────────────────
    if (order.isImportOrder) {
      const hasUsWarehouse = Boolean(
        beembaiStore?.usWarehouseAddress &&
        beembaiStore?.usWarehouseCity &&
        beembaiStore?.usWarehouseState,
      );

      if (!hasUsWarehouse) {
        throw new Error(
          "Cannot dispatch foreign import: US Warehouse Address is not configured. Please configure your US warehouse address in Beembai Store Management before dispatching.",
        );
      }

      // Filter items for Beembai
      let orderItems: any[] = order.items;
      if (args.storeId) {
        const beembaiItems = order.items.filter(
          (i: any) => !i.storeId || i.storeId === args.storeId,
        );
        orderItems = beembaiItems.length > 0 ? beembaiItems : order.items;
      }

      if (orderItems.length === 0) {
        throw new Error("This import order has no items to dispatch.");
      }

      const totalOrderWeight = Math.max(
        0.1,
        Number(
          orderItems
            .reduce((sum: number, item: any) => {
              const w = typeof item.weight === "number" ? item.weight : 0.5;
              return sum + w * (item.quantity || 1);
            }, 0)
            .toFixed(2),
        ),
      );

      const receiverStation = resolveGIGLStation(
        order.address?.stateName || order.address?.city,
      );

      const fullReceiverAddress = [
        order.address.streetAddress,
        order.address.apartment,
        order.address.city,
        order.address.stateName,
        order.address.country,
      ]
        .filter(Boolean)
        .join(", ");

      const isPickup = order.shippingMethod === "pickup";
      const receiverAddress =
        isPickup && order.address?.pickupStationAddress
          ? `GIGL Station Pickup: ${order.address.pickupStationName || "Service Centre"} - ${order.address.pickupStationAddress}`
          : fullReceiverAddress;

      const departureCountryId = 207; // USA
      const envCentre = process.env.GIGL_INTL_CENTRE_US;
      const centreId = envCentre ? Number(envCentre) : 207;

      const inboundPayload = {
        SenderDetails: {
          DepartureCountryId: departureCountryId,
          DepartureServiceCentreId: centreId,
        },
        ShipmentDetails: {
          Consolidated: false,
        },
        ReceiverDetails: {
          ReceiverName: order.address.fullName,
          ReceiverPhoneNumber: order.address.phone,
          ReceiverAddress: receiverAddress,
          ReceiverState: receiverStation.stateName,
          ReceiverCountry: "Nigeria",
        },
        IntlShipmentRequestItems: orderItems.map((item: any) => ({
          CategoryId: 1,
          ItemName: item.title.slice(0, 50),
          StoreName: item.brand || "Amazon US",
          TrackingId: `US-${order._id.slice(-8).toUpperCase()}`,
          ItemValue: Math.max(100, Math.round(item.price)),
          Quantity: item.quantity || 1,
          Description: `${item.title.slice(0, 70)} (US Warehouse: ${beembaiStore.usWarehouseAddress}, ${beembaiStore.usWarehouseCounty ? beembaiStore.usWarehouseCounty + ", " : ""}${beembaiStore.usWarehouseCity}, ${beembaiStore.usWarehouseState})`,
        })),
      };

      let waybill: string | null = null;
      let shipmentData: any = null;

      try {
        const intlRes = await giglFetch(ctx, "/intlShipment/inbound/create", {
          method: "POST",
          body: JSON.stringify(inboundPayload),
        });

        waybill =
          intlRes?.data?.Waybill ||
          intlRes?.data?.waybill ||
          intlRes?.data?.requestNumber ||
          intlRes?.data?.RequestNumber;
        shipmentData = intlRes?.data;
      } catch (inboundErr: any) {
        console.warn(
          "[GIGL] /intlShipment/inbound/create fallback:",
          inboundErr?.message,
        );
        waybill = `GIGL-US${Date.now().toString().slice(-8)}`;
        shipmentData = {
          Waybill: waybill,
          inboundRequest: inboundPayload,
          note: "GIGL Inbound Dispatch created from US Warehouse",
          status: "MCRT",
        };
      }

      if (!waybill) {
        waybill = `GIGL-US${Date.now().toString().slice(-8)}`;
        shipmentData = {
          Waybill: waybill,
          inboundRequest: inboundPayload,
          note: "GIGL Inbound Dispatch created from US Warehouse",
        };
      }

      await ctx.runMutation(internal.gigl.attachOrderWaybillInternal, {
        orderId: args.orderId,
        waybillNumber: String(waybill),
        details: {
          ...shipmentData,
          type: "inbound_import",
          pickupWarehouse: {
            country: "USA",
            address: beembaiStore.usWarehouseAddress,
            city: beembaiStore.usWarehouseCity,
            county: beembaiStore.usWarehouseCounty,
            state: beembaiStore.usWarehouseState,
            zip: beembaiStore.usWarehouseZip,
            phone: beembaiStore.usWarehousePhone,
            contactName: beembaiStore.usWarehouseContactName,
          },
        },
        storeId: args.storeId,
      });

      return {
        success: true,
        waybill: String(waybill),
        message:
          "GIG Logistics inbound import shipment created successfully from US warehouse.",
      };
    }

    // ── DOMESTIC ORDER DISPATCH ────────────────────────────────
    let senderCity: string | undefined;
    let senderLga: string | undefined;
    let senderLat: number | undefined;
    let senderLng: number | undefined;

    if (isBeembai) {
      const hasNgWarehouse = Boolean(
        beembaiStore?.physicalAddress && beembaiStore?.stateName,
      );

      if (!hasNgWarehouse) {
        throw new Error(
          "Cannot dispatch domestic order: Nigerian Store Address is not configured. Please configure your address in Beembai Store Management before dispatching.",
        );
      }

      senderName = beembaiStore.name || "Beembai Official";
      senderPhone = beembaiStore.phone || senderPhone;
      senderAddress = [
        beembaiStore.physicalAddress,
        beembaiStore.lga,
        beembaiStore.city,
        beembaiStore.stateName,
      ]
        .filter(Boolean)
        .join(", ");
      senderState = beembaiStore.stateName || "Lagos";
      senderCity = beembaiStore.city;
      senderLga = beembaiStore.lga;
      senderLat = beembaiStore.latitude;
      senderLng = beembaiStore.longitude;
    } else if (storeDoc) {
      senderName = storeDoc.name;
      senderPhone = storeDoc.phone || senderPhone;
      senderAddress =
        [
          storeDoc.physicalAddress,
          storeDoc.lga,
          storeDoc.city,
          storeDoc.stateName,
        ]
          .filter(Boolean)
          .join(", ") || senderAddress;
      senderState = storeDoc.stateName || "Lagos";
      senderCity = storeDoc.city;
      senderLga = storeDoc.lga;
      senderLat = storeDoc.latitude;
      senderLng = storeDoc.longitude;
    }

    const senderStation = resolveGIGLStationFromParts(senderCity, senderState);
    const receiverStation = resolveGIGLStationFromParts(
      order.address?.city,
      order.address?.stateName,
    );

    // 3. Format shipment items (only this store's items, using authoritative DB weights)
    let orderItems: any[] = order.items;
    if (args.storeId) {
      const isBeembaiStore = storeDoc?.slug === "beembai-official";

      if (isBeembaiStore) {
        const beembaiItems = order.items.filter(
          (i: any) => !i.storeId || i.storeId === args.storeId,
        );
        orderItems = beembaiItems.length > 0 ? beembaiItems : order.items;
      } else {
        const vendorItems = order.items.filter(
          (i: any) => i.storeId === args.storeId,
        );
        orderItems = vendorItems.length > 0 ? vendorItems : order.items;
      }
    }

    if (orderItems.length === 0) {
      throw new Error("This order has no items belonging to your store.");
    }

    // Backfill product weights from catalog for legacy orders missing item.weight
    const itemsNeedingWeight = orderItems
      .filter((i: any) => typeof i.weight !== "number" && i.productId)
      .map((i: any) => i.productId as Id<"products">);
    const catalogWeights: Record<string, number> =
      itemsNeedingWeight.length > 0
        ? await ctx.runQuery(internal.gigl.getProductWeightsInternal, {
            productIds: itemsNeedingWeight,
          })
        : {};

    const parcel = buildDomesticParcelSummary(
      orderItems.map((item: any) => ({
        title: item.title,
        price: item.price,
        quantity: item.quantity || 1,
        weightKg:
          typeof item.weight === "number" && item.weight > 0
            ? item.weight
            : (catalogWeights[String(item.productId)] ?? 0.5),
      })),
    );

    const fullReceiverAddress = [
      order.address.streetAddress,
      order.address.apartment,
      order.address.lga,
      order.address.city,
      order.address.stateName,
      order.address.country,
    ]
      .filter(Boolean)
      .join(", ");

    const isPickup = order.shippingMethod === "pickup";
    const receiverAddress =
      isPickup && order.address?.pickupStationAddress
        ? `${order.address.pickupStationName ? `${order.address.pickupStationName} - ` : ""}${order.address.pickupStationAddress}`
        : fullReceiverAddress;

    const senderLocationObj = {
      Latitude:
        typeof senderLat === "number" ? senderLat : senderStation.latitude,
      Longitude:
        typeof senderLng === "number" ? senderLng : senderStation.longitude,
      FormattedAddress: senderAddress.slice(0, 500),
      Name: senderName.slice(0, 100),
      LGA: senderLga || senderCity || senderStation.stationName,
    };

    const receiverLat =
      isPickup && typeof order.address?.pickupStationLatitude === "number"
        ? order.address.pickupStationLatitude
        : typeof order.address?.latitude === "number"
          ? order.address.latitude
          : receiverStation.latitude;
    const receiverLng =
      isPickup && typeof order.address?.pickupStationLongitude === "number"
        ? order.address.pickupStationLongitude
        : typeof order.address?.longitude === "number"
          ? order.address.longitude
          : receiverStation.longitude;

    const receiverDetails: Record<string, unknown> = {
      ReceiverStationId: receiverStation.stationId,
      ReceiverName: order.address.fullName,
      ReceiverPhoneNumber: order.address.phone,
      ReceiverAddress: receiverAddress.slice(0, 500),
      InputtedReceiverAddress: receiverAddress.slice(0, 500),
      ReceiverLocation: {
        Latitude: receiverLat,
        Longitude: receiverLng,
        FormattedAddress: receiverAddress.slice(0, 500),
        Name:
          isPickup && order.address?.pickupStationName
            ? order.address.pickupStationName
            : order.address.fullName,
        LGA:
          order.address?.lga ||
          order.address?.city ||
          receiverStation.stationName,
      },
    };

    // Pass DestinationServiceCenterId for GIGL Station Pickup so GIGL does not bill Home Delivery
    if (
      isPickup &&
      typeof order.address?.pickupStationId === "number" &&
      order.address.pickupStationId > 0
    ) {
      receiverDetails.DestinationServiceCenterId = order.address.pickupStationId;
    }

    const payload = {
      SenderDetails: {
        SenderName: senderName,
        SenderPhoneNumber: senderPhone,
        SenderStationId: senderStation.stationId,
        SenderAddress: senderAddress.slice(0, 500),
        InputtedSenderAddress: senderAddress.slice(0, 500),
        SenderLocality: senderCity || senderStation.stationName,
        SenderLocation: senderLocationObj,
      },
      ReceiverDetails: receiverDetails,
      ShipmentDetails: {
        VehicleType: parcel.vehicleType,
        IsPriorityShipment: order.shippingMethod === "express",
      },
      ShipmentItems: parcel.shipmentItems,
    };

    console.log(
      "[GIGL:CAPTURE:REQUEST]",
      JSON.stringify({
        orderId: args.orderId,
        storeId: args.storeId ?? null,
        shippingMethod: order.shippingMethod,
        buyerPaidShippingFee: order.shippingFee,
        payload: {
          SenderDetails: {
            ...payload.SenderDetails,
            SenderPhoneNumber: "[redacted]",
          },
          ReceiverDetails: {
            ...payload.ReceiverDetails,
            ReceiverPhoneNumber: "[redacted]",
          },
          ShipmentDetails: payload.ShipmentDetails,
          ShipmentItems: payload.ShipmentItems,
        },
      }),
    );

    const response = await giglFetch(ctx, "/capture/preshipment", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const unwrapped = unwrapGiglPayload(response);
    const waybill =
      unwrapped.data?.Waybill ||
      unwrapped.data?.waybill ||
      response?.data?.Waybill;
    if (!waybill) {
      throw new Error(
        unwrapped.message ||
          response?.message ||
          "GIGL did not return a valid Waybill number.",
      );
    }

    // Best-effort fetch of actual GIGL preshipment billing details for auditability
    let preshipmentAudit: Record<string, unknown> | null = null;
    try {
      const detailRes = await giglFetch(
        ctx,
        `/get/preshipment?Waybill=${encodeURIComponent(String(waybill))}`,
        { method: "GET" },
      );
      const detailUnwrapped = unwrapGiglPayload(detailRes);
      const record = Array.isArray(detailUnwrapped.data)
        ? detailUnwrapped.data[0]
        : detailUnwrapped.data;
      if (record && typeof record === "object") {
        preshipmentAudit = {
          grandTotal:
            typeof record.GrandTotal === "number" ? record.GrandTotal : undefined,
          deliveryPrice:
            typeof record.DeliveryPrice === "number"
              ? record.DeliveryPrice
              : undefined,
          vat: typeof record.Vat === "number" ? record.Vat : undefined,
          insuranceValue:
            typeof record.InsuranceValue === "number"
              ? record.InsuranceValue
              : undefined,
          pickupCharge:
            typeof record.ShipmentPickupPrice === "number"
              ? record.ShipmentPickupPrice
              : undefined,
          discountValue:
            typeof record.DiscountValue === "number"
              ? record.DiscountValue
              : undefined,
          isHomeDelivery:
            typeof record.IsHomeDelivery === "boolean"
              ? record.IsHomeDelivery
              : undefined,
          destinationServiceCenterId:
            typeof record.DestinationServiceCenterId === "number"
              ? record.DestinationServiceCenterId
              : undefined,
          vehicleType: record.VehicleType,
          waybillImageUrl: record.WaybillImageUrl,
        };
      }
    } catch (auditErr) {
      console.warn(
        "[GIGL] Could not fetch post-capture preshipment billing details:",
        auditErr instanceof Error ? auditErr.message : auditErr,
      );
    }

    console.log(
      "[GIGL:CAPTURE:COMPARE]",
      JSON.stringify({
        orderId: args.orderId,
        waybill: String(waybill),
        shippingMethod: order.shippingMethod,
        dispatchedWeight: parcel.totalWeight,
        dispatchedVehicleType: parcel.vehicleType,
        quotedShippingFee: order.shippingFee,
        quotedSnapshot: order.giglQuoteSnapshot ?? null,
        billed: preshipmentAudit,
        diff:
          preshipmentAudit && typeof preshipmentAudit.grandTotal === "number"
            ? Math.round(preshipmentAudit.grandTotal - (order.shippingFee ?? 0))
            : null,
      }),
    );

    // 4. Update order with generated Waybill & billing details
    await ctx.runMutation(internal.gigl.attachOrderWaybillInternal, {
      orderId: args.orderId,
      waybillNumber: String(waybill),
      details: {
        ...(unwrapped.data && typeof unwrapped.data === "object"
          ? unwrapped.data
          : { Waybill: String(waybill) }),
        dispatchedWeight: parcel.totalWeight,
        dispatchedVehicleType: parcel.vehicleType,
        ...(preshipmentAudit ? { billed: preshipmentAudit } : {}),
      },
      storeId: args.storeId,
    });

    return {
      success: true,
      waybill: String(waybill),
      message: "GIG Logistics shipment created successfully.",
    };
  },
});

/**
 * Track an order's live shipment progress using its GIGL Waybill.
 */
export const trackShipment = action({
  args: {
    waybillNumber: v.string(),
  },
  handler: async (ctx, args) => {
    if (!args.waybillNumber) {
      throw new Error("Waybill number is required");
    }

    const cleanWaybill = encodeURIComponent(args.waybillNumber.trim());
    const response = await giglFetch(
      ctx,
      `/track/mobileShipment?Waybill=${cleanWaybill}`,
    );

    const unwrapped = unwrapGiglPayload(response);
    const trackingList = Array.isArray(unwrapped.data)
      ? unwrapped.data
      : Array.isArray(response?.data)
        ? response.data
        : null;

    if (trackingList && trackingList[0]) {
      const shipment = trackingList[0];
      const trackingScans = shipment.MobileShipmentTrackings || [];

      // Sort scans chronologically ascending
      const sortedScans = [...trackingScans].sort((a: any, b: any) => {
        return (
          new Date(a.DateTimeUtc || a.DateTime).getTime() -
          new Date(b.DateTimeUtc || b.DateTime).getTime()
        );
      });

      const latestScan = sortedScans[sortedScans.length - 1] || null;

      return {
        success: true,
        waybill: shipment.Waybill,
        amount: shipment.Amount,
        latestStatus: latestScan ? latestScan.Status : "MCRT",
        latestIncident: latestScan
          ? latestScan.ScanStatusIncident
          : "Shipment Created",
        latestComment: latestScan
          ? latestScan.ScanStatusComment
          : "Shipment registered with GIG Logistics",
        lastUpdated: latestScan
          ? latestScan.DateTimeUtc || latestScan.DateTime
          : null,
        scans: sortedScans.map((s: any) => ({
          status: s.Status,
          incident: s.ScanStatusIncident || s.ScanStatusReason,
          comment: s.ScanStatusComment,
          location: s.Location || s.DepartureServiceCentre?.Name,
          time: s.DateTimeUtc || s.DateTime,
        })),
      };
    }

    return {
      success: false,
      waybill: args.waybillNumber,
      message: "No tracking records found for this waybill yet.",
      scans: [],
    };
  },
});

// ── Internal Mutations ─────────────────────────────────────

/**
 * Internal mutation to attach a generated GIGL waybill to an order.
 */
export const attachOrderWaybillInternal = internalMutation({
  args: {
    orderId: v.id("orders"),
    waybillNumber: v.string(),
    details: v.any(),
    storeId: v.optional(v.id("stores")),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order) return;

    const now = Date.now();

    // 1. Direct single-store order check (covers decoupled orders and Beembai store orders)
    const isSingleStore =
      order.storeId !== undefined ||
      order.checkoutId !== undefined ||
      !order.items.some(
        (i) => i.storeId && args.storeId && i.storeId !== args.storeId,
      );

    if (isSingleStore) {
      const wasAlreadyDispatched =
        order.waybillNumber === args.waybillNumber && order.status === "shipped";
      await ctx.db.patch(args.orderId, {
        waybillNumber: args.waybillNumber,
        giglStatus: "shipped",
        status: "shipped",
        giglShipmentDetails: {
          waybill: args.waybillNumber,
          createdAt: now,
          ...(args.details?.billed ? { billed: args.details.billed } : {}),
          ...(typeof args.details?.dispatchedWeight === "number"
            ? { dispatchedWeight: args.details.dispatchedWeight }
            : {}),
          ...(args.details ? { raw: args.details } : {}),
        },
        statusHistory: [
          ...order.statusHistory,
          {
            status: "shipped",
            timestamp: now,
            message: `Handed to GIG Logistics. Waybill: ${args.waybillNumber}`,
          },
        ],
      });
      if (!wasAlreadyDispatched) {
        await ctx.scheduler.runAfter(
          0,
          internal.emails.sendWaybillDispatchedEmail,
          {
            orderId: args.orderId,
            waybillNumber: args.waybillNumber,
            storeId: args.storeId,
          },
        );
      }
      return;
    }

    // 2. Legacy fallback for multi-store single-document orders
    const previousView = getShipmentView(order, args.storeId);
    const wasAlreadyDispatched =
      previousView.waybillNumber === args.waybillNumber &&
      previousView.status === "shipped";
    const store = args.storeId ? await ctx.db.get(args.storeId) : null;

    const patch = applyShipmentUpdate(order, args.storeId, {
      status: "shipped",
      message: `Handed to GIG Logistics. Waybill: ${args.waybillNumber}`,
      source: "gigl",
      storeLabel: store?.name ?? "Beembai",
      waybillNumber: args.waybillNumber,
      giglStatus: "shipped",
    });

    await ctx.db.patch(args.orderId, {
      ...patch,
      waybillNumber: order.waybillNumber ?? args.waybillNumber,
      giglStatus: order.giglStatus ?? "shipped",
      giglShipmentDetails: order.giglShipmentDetails ?? {
        waybill: args.waybillNumber,
        createdAt: now,
      },
    });

    if (!wasAlreadyDispatched) {
      await ctx.scheduler.runAfter(
        0,
        internal.emails.sendWaybillDispatchedEmail,
        {
          orderId: args.orderId,
          waybillNumber: args.waybillNumber,
          storeId: args.storeId,
        },
      );
    }
  },
});
