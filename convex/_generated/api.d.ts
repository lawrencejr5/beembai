/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as addresses from "../addresses.js";
import type * as admin from "../admin.js";
import type * as auth from "../auth.js";
import type * as beembaiStore from "../beembaiStore.js";
import type * as billing from "../billing.js";
import type * as cart from "../cart.js";
import type * as crons from "../crons.js";
import type * as emailConfig from "../emailConfig.js";
import type * as emailTemplates from "../emailTemplates.js";
import type * as emails from "../emails.js";
import type * as exchangeRates from "../exchangeRates.js";
import type * as foreignScrape from "../foreignScrape.js";
import type * as gigl from "../gigl.js";
import type * as giglStations from "../giglStations.js";
import type * as http from "../http.js";
import type * as orders from "../orders.js";
import type * as paystackActions from "../paystackActions.js";
import type * as paystackBilling from "../paystackBilling.js";
import type * as products from "../products.js";
import type * as refunds from "../refunds.js";
import type * as reviews from "../reviews.js";
import type * as seed from "../seed.js";
import type * as shipments from "../shipments.js";
import type * as store from "../store.js";
import type * as users from "../users.js";
import type * as wallets from "../wallets.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  addresses: typeof addresses;
  admin: typeof admin;
  auth: typeof auth;
  beembaiStore: typeof beembaiStore;
  billing: typeof billing;
  cart: typeof cart;
  crons: typeof crons;
  emailConfig: typeof emailConfig;
  emailTemplates: typeof emailTemplates;
  emails: typeof emails;
  exchangeRates: typeof exchangeRates;
  foreignScrape: typeof foreignScrape;
  gigl: typeof gigl;
  giglStations: typeof giglStations;
  http: typeof http;
  orders: typeof orders;
  paystackActions: typeof paystackActions;
  paystackBilling: typeof paystackBilling;
  products: typeof products;
  refunds: typeof refunds;
  reviews: typeof reviews;
  seed: typeof seed;
  shipments: typeof shipments;
  store: typeof store;
  users: typeof users;
  wallets: typeof wallets;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
