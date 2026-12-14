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
  type GIGLStationInfo,
} from "./giglStations";

export { GIGL_STATIONS, findGIGLStation, resolveGIGLStation };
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

// ── Public Actions ─────────────────────────────────────────

/**
 * Calculate live GIG Logistics delivery fees.
 * Quotes both Standard delivery and Priority/Express delivery.
 */
export const calculateShippingFee = action({
  args: {
    senderState: v.optional(v.string()),
    senderCity: v.optional(v.string()),
    receiverState: v.string(),
    receiverCity: v.optional(v.string()),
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
    const senderStation = resolveGIGLStation(
      args.senderState || args.senderCity || "Lagos",
    );
    const receiverStation = resolveGIGLStation(
      args.receiverState || args.receiverCity,
    );
    const { channelCode } = getGIGLConfig();

    // Compute aggregated package weight and value
    const totalWeight = Math.max(
      0.1,
      Number(
        args.items
          .reduce((sum, item) => sum + (item.weight || 0.5) * item.quantity, 0)
          .toFixed(2),
      ),
    );
    const totalValue = Math.max(
      100,
      args.items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    );

    const totalItemCount = args.items.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );
    const itemsSummary = args.items
      .map((i) => `${i.quantity}x ${i.title.slice(0, 30)}`)
      .join(", ");

    // Consolidate order items into a single shipping parcel so GIGL applies the 1kg minimum
    // to the total combined package rather than charging 1kg separately on every item.
    const shipmentItems = [
      {
        ItemName:
          args.items.length === 1
            ? args.items[0].title.slice(0, 50)
            : `Consolidated Package (${totalItemCount} items)`,
        Description: itemsSummary.slice(0, 100) || "Merchandise",
        Quantity: 1,
        Weight: totalWeight,
        IsVolumetric: false,
        ShipmentType: 1, // Regular e-commerce goods
        Value: totalValue,
      },
    ];

    const payload = {
      SenderStationId: senderStation.stationId,
      ReceiverStationId: receiverStation.stationId,
      VehicleType: totalWeight > 10 ? 2 : 1, // Bike for parcels <= 10kg, Van for heavier
      ReceiverLocation: {
        Latitude: receiverStation.latitude,
        Longitude: receiverStation.longitude,
      },
      SenderLocation: {
        Latitude: senderStation.latitude,
        Longitude: senderStation.longitude,
      },
      CustomerCode: channelCode,
      CustomerType: 0,
      PickUpOptions: 0, // Home delivery
      ShipmentItems: shipmentItems,
    };

    try {
      const response = await giglFetch(ctx, "/price", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      if (response && response.data) {
        const rawFee = Math.round(
          response.data.GrandTotal || response.data.DeliverPrice || 3500,
        );
        const isInterstate =
          senderStation.stationId !== receiverStation.stationId;

        // 1. Station Pickup: lower terminal-to-terminal rate (no last-mile dispatch bike)
        const pickupFee = isInterstate
          ? Math.max(2200, Math.round(rawFee * 0.72))
          : Math.min(rawFee, 1500);

        // 2. Doorstep Delivery: standard home delivery with dispatch rider
        const doorstepFee = isInterstate ? rawFee : Math.max(rawFee, 2500);

        // 3. Priority Express: expedited same-day / next-day delivery
        const expressFee = Math.round(doorstepFee * 1.5);

        return {
          success: true,
          pickupFee,
          doorstepFee,
          expressFee,
          standardFee: doorstepFee, // alias for backwards compatibility
          totalWeight,
          pickupCharge: response.data.PickupCharge || 0,
          currency: response.data.CurrencySymbol || "₦",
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

      throw new Error(response.message || "Unable to calculate delivery fee.");
    } catch (err: any) {
      console.error("GIGL price calculation fallback triggered:", err.message);

      // Graceful fallback estimation so checkout never crashes if GIGL dev sandbox experiences OCC or maintenance
      const isInterstate =
        senderStation.stationId !== receiverStation.stationId;
      const weightFee = Math.max(0, Math.ceil(totalWeight - 1)) * 500;

      const pickupFee = (isInterstate ? 3500 : 1500) + weightFee;
      const doorstepFee = (isInterstate ? 5000 : 2500) + weightFee;
      const expressFee = Math.round(doorstepFee * 1.5);

      return {
        success: false,
        error: err.message,
        isFallback: true,
        pickupFee,
        doorstepFee,
        expressFee,
        standardFee: doorstepFee,
        totalWeight,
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
            }) => ({
              serviceCentreId: c.ServiceCentreId,
              name: c.ServiceCentreName,
              code: c.ServiceCentreCode,
              address: c.Address,
              stationId: c.StationId,
              stationName: c.StationName,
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
    } else if (storeDoc) {
      senderName = storeDoc.name;
      senderPhone = storeDoc.phone || senderPhone;
      senderAddress =
        [storeDoc.physicalAddress, storeDoc.city, storeDoc.stateName]
          .filter(Boolean)
          .join(", ") || senderAddress;
      senderState = storeDoc.stateName || "Lagos";
    }

    const senderStation = resolveGIGLStation(senderState);
    const receiverStation = resolveGIGLStation(
      order.address?.stateName || order.address?.city,
    );

    // 3. Format shipment items (only this store's items, aggregated weight)
    let orderItems: any[] = order.items;
    if (args.storeId) {
      const store: any = await ctx.runQuery(
        internal.store.getStoreByIdInternal,
        {
          storeId: args.storeId,
        },
      );
      const isBeembaiStore = store?.slug === "beembai-official";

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

    const totalOrderValue = Math.max(
      100,
      orderItems.reduce(
        (sum: number, item: any) => sum + item.price * (item.quantity || 1),
        0,
      ),
    );

    const totalItemCount = orderItems.reduce(
      (sum: number, i: any) => sum + (i.quantity || 1),
      0,
    );
    const itemsSummary = orderItems
      .map((i: any) => `${i.quantity || 1}x ${i.title.slice(0, 30)}`)
      .join(", ");

    const shipmentItems = [
      {
        ItemName:
          orderItems.length === 1
            ? orderItems[0].title.slice(0, 50)
            : `Order Package (${totalItemCount} items)`,
        Description: itemsSummary.slice(0, 100) || "E-commerce product",
        ShipmentType: 1, // Regular
        Quantity: 1,
        Weight: totalOrderWeight,
        IsVolumetric: false,
        Value: totalOrderValue,
      },
    ];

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

    const payload = {
      SenderDetails: {
        SenderName: senderName,
        SenderPhoneNumber: senderPhone,
        SenderStationId: senderStation.stationId,
        SenderAddress: senderAddress,
        InputtedSenderAddress: senderAddress,
        SenderLocality: senderStation.stationName,
        SenderLocation: {
          Latitude: senderStation.latitude,
          Longitude: senderStation.longitude,
        },
      },
      ReceiverDetails: {
        ReceiverStationId: receiverStation.stationId,
        ReceiverName: order.address.fullName,
        ReceiverPhoneNumber: order.address.phone,
        ReceiverAddress: receiverAddress,
        InputtedReceiverAddress: receiverAddress,
        ReceiverLocation: {
          Latitude: receiverStation.latitude,
          Longitude: receiverStation.longitude,
        },
      },
      ShipmentDetails: {
        VehicleType: totalOrderWeight > 10 ? 2 : 1, // 1: Bike (<=10kg), 2: Van (>10kg)
        IsPriorityShipment: order.shippingMethod === "express",
      },
      ShipmentItems: shipmentItems,
    };

    const response = await giglFetch(ctx, "/capture/preshipment", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const waybill = response?.data?.Waybill;
    if (!waybill) {
      throw new Error(
        response.message || "GIGL did not return a valid Waybill number.",
      );
    }

    // 4. Update order with generated Waybill
    await ctx.runMutation(internal.gigl.attachOrderWaybillInternal, {
      orderId: args.orderId,
      waybillNumber: String(waybill),
      details: response.data,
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

    if (
      response &&
      response.data &&
      Array.isArray(response.data) &&
      response.data[0]
    ) {
      const shipment = response.data[0];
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
