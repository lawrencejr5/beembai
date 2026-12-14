export type EmailAlias =
  | "auth"
  | "orders"
  | "sellers"
  | "payouts"
  | "admin"
  | "security";

const ALIAS_DISPLAY_NAMES: Record<EmailAlias, string> = {
  auth: "Beembai Auth",
  orders: "Beembai Orders",
  sellers: "Beembai Sellers",
  payouts: "Beembai Payouts",
  admin: "Beembai Admin Alerts",
  security: "Beembai Account",
};

const DEFAULT_RESEND_DOMAIN = "resend.lawjun.ng";
const DEFAULT_SITE_URL = "https://beembai.com";

/**
 * Resolve and normalize the configured Resend sending domain from `RESEND_DOMAIN`.
 * Strips protocol prefixes, leading `@`, whitespace, and any path suffix.
 */
export function getResendDomain(): string {
  const raw = process.env.RESEND_DOMAIN?.trim() ?? "";
  if (!raw) return DEFAULT_RESEND_DOMAIN;

  const cleaned = raw
    .replace(/^https?:\/\//i, "")
    .replace(/^@+/, "")
    .split("/")[0]
    .trim()
    .toLowerCase();

  return cleaned || DEFAULT_RESEND_DOMAIN;
}

/**
 * Build an RFC 5322 `From` header for a purpose-specific Beembai sender alias.
 */
export function getFromAddress(alias: EmailAlias): string {
  const domain = getResendDomain();
  const displayName = ALIAS_DISPLAY_NAMES[alias];
  return `${displayName} <${alias}@${domain}>`;
}

/**
 * Resolve the reply-to email address for transactional emails.
 */
export function getReplyToAddress(): string {
  const configured = process.env.RESEND_REPLY_TO?.trim();
  if (configured && configured.includes("@")) {
    return configured;
  }
  return `support@${getResendDomain()}`;
}

/**
 * Resolve the public application base URL from `SITE_URL` (or `NEXT_PUBLIC_SITE_URL`).
 */
export function getSiteUrl(): string {
  const raw =
    process.env.SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    DEFAULT_SITE_URL;
  return raw.replace(/\/+$/, "") || DEFAULT_SITE_URL;
}

/**
 * Join the configured site URL with an app path.
 */
export function buildAppUrl(path: string): string {
  const base = getSiteUrl();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

/**
 * Format an NGN currency amount cleanly for email copy.
 */
export function formatNaira(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `₦${safe.toLocaleString("en-NG")}`;
}

/**
 * Validate basic email shape and deduplicate case-insensitively while preserving original casing.
 */
export function dedupeEmails(
  emails: Array<string | null | undefined>,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const candidate of emails) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (!trimmed) continue;

    const atIndex = trimmed.indexOf("@");
    if (atIndex <= 0 || atIndex === trimmed.length - 1) continue;
    const domainPart = trimmed.slice(atIndex + 1);
    if (!domainPart.includes(".") || /\s/.test(trimmed)) continue;

    const lower = trimmed.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      result.push(trimmed);
    }
  }

  return result;
}

/**
 * Parse optional comma-separated `ADMIN_NOTIFICATION_EMAIL` env var into deduplicated addresses.
 */
export function getExtraAdminEmails(): string[] {
  const raw = process.env.ADMIN_NOTIFICATION_EMAIL;
  if (!raw) return [];
  return dedupeEmails(raw.split(","));
}
