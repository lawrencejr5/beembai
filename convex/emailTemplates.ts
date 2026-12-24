import { formatNaira } from "./emailConfig";

export type EmailTemplate = {
  subject: string;
  html: string;
  text: string;
};

type BadgeTone = "palm" | "success" | "warning" | "error" | "papyrus";

const COLORS = {
  papyrus: "#282600",
  palm: "#636d21",
  lemonade: "#fff6a0",
  coconut: "#fff8ea",
  sand: "#fcf6e3",
  cream: "#fffdf6",
  oliveGray: "#5a5732",
  border: "#dad4c2",
  success: "#3e5c1e",
  successBg: "#eef5e4",
  warning: "#9c6d0d",
  warningBg: "#fdf4dc",
  error: "#a63e26",
  errorBg: "#fbeae6",
};

const BADGE_STYLES: Record<BadgeTone, { bg: string; color: string; border: string }> = {
  palm: { bg: "#eef2d6", color: "#434b14", border: "#d4ddb0" },
  success: { bg: COLORS.successBg, color: COLORS.success, border: "#c6ddb0" },
  warning: { bg: COLORS.warningBg, color: COLORS.warning, border: "#eed69b" },
  error: { bg: COLORS.errorBg, color: COLORS.error, border: "#efc4ba" },
  papyrus: { bg: COLORS.sand, color: COLORS.papyrus, border: COLORS.border },
};

/**
 * Escape untrusted strings before interpolating into HTML email markup.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(url: string): string {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return "#";
}

function renderKeyValueRows(
  rows: Array<{ label: string; value: string; bold?: boolean }>,
): string {
  const trs = rows
    .map(
      (row) => `
      <tr>
        <td style="padding:8px 0;color:${COLORS.oliveGray};font-size:13px;vertical-align:top;border-bottom:1px solid ${COLORS.border};">${escapeHtml(row.label)}</td>
        <td style="padding:8px 0 8px 16px;color:${COLORS.papyrus};font-size:13px;text-align:right;vertical-align:top;border-bottom:1px solid ${COLORS.border};font-weight:${row.bold ? "700" : "500"};">${escapeHtml(row.value)}</td>
      </tr>`,
    )
    .join("");

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;background:${COLORS.sand};border:1px solid ${COLORS.border};border-radius:10px;padding:12px 16px;margin:16px 0;">
      <tbody>${trs}</tbody>
    </table>`;
}

type EmailOrderItem = {
  title: string;
  quantity: number;
  price: number;
  color?: string;
  size?: string;
  selectedOptions?: string;
};

function formatItemOptionsText(item: EmailOrderItem): string {
  if (item.selectedOptions) return item.selectedOptions;
  const parts: string[] = [];
  if (item.color) parts.push(`Color: ${item.color}`);
  if (item.size) parts.push(`Size: ${item.size}`);
  return parts.join(" • ");
}

function renderItemsTable(items: EmailOrderItem[]): string {
  const rows = items
    .map((item) => {
      const optionsText = formatItemOptionsText(item);
      const optionsNote = optionsText
        ? `<div style="font-size:12px;color:${COLORS.oliveGray};margin-top:2px;">Options: ${escapeHtml(optionsText)}</div>`
        : "";
      return `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid ${COLORS.border};font-size:14px;color:${COLORS.papyrus};">
            <div style="font-weight:600;">${escapeHtml(item.title)}</div>
            ${optionsNote}
            <div style="font-size:12px;color:${COLORS.oliveGray};margin-top:2px;">Qty: ${item.quantity} × ${escapeHtml(formatNaira(item.price))}</div>
          </td>
          <td style="padding:10px 0 10px 12px;border-bottom:1px solid ${COLORS.border};font-size:14px;font-weight:600;color:${COLORS.papyrus};text-align:right;vertical-align:top;white-space:nowrap;">
            ${escapeHtml(formatNaira(item.price * item.quantity))}
          </td>
        </tr>`;
    })
    .join("");

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;margin:12px 0;">
      <tbody>${rows}</tbody>
    </table>`;
}

function renderCallout(
  label: string,
  message: string,
  tone: BadgeTone = "papyrus",
): string {
  const style = BADGE_STYLES[tone];
  return `
    <div style="background:${style.bg};border:1px solid ${style.border};border-radius:10px;padding:14px 16px;margin:16px 0;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${style.color};margin-bottom:4px;">${escapeHtml(label)}</div>
      <div style="font-size:14px;line-height:1.55;color:${COLORS.papyrus};">${escapeHtml(message)}</div>
    </div>`;
}

function renderEmailLayout(params: {
  preheader: string;
  badge: string;
  badgeTone?: BadgeTone;
  title: string;
  intro: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  secondaryCtaLabel?: string;
  secondaryCtaUrl?: string;
  footerNote?: string;
}): string {
  const badgeStyle = BADGE_STYLES[params.badgeTone ?? "palm"];
  const primaryButton =
    params.ctaLabel && params.ctaUrl
      ? `<a href="${safeUrl(params.ctaUrl)}" style="display:inline-block;background:${COLORS.palm};color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">${escapeHtml(params.ctaLabel)}</a>`
      : "";
  const secondaryButton =
    params.secondaryCtaLabel && params.secondaryCtaUrl
      ? `<a href="${safeUrl(params.secondaryCtaUrl)}" style="display:inline-block;background:${COLORS.sand};color:${COLORS.papyrus};border:1px solid ${COLORS.border};text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px;margin-left:10px;">${escapeHtml(params.secondaryCtaLabel)}</a>`
      : "";
  const ctaBlock =
    primaryButton || secondaryButton
      ? `<div style="margin:24px 0 8px 0;">${primaryButton}${secondaryButton}</div>`
      : "";

  const footerText =
    params.footerNote ??
    "This is an automated notification from Beembai. If you have questions, reply directly to this email.";

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1.0" />
    <title>${escapeHtml(params.title)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:${COLORS.coconut};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${COLORS.papyrus};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(params.preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;background-color:${COLORS.coconut};padding:28px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background-color:${COLORS.cream};border:1px solid ${COLORS.border};border-radius:14px;overflow:hidden;">
            <tr>
              <td style="background-color:${COLORS.papyrus};padding:20px 28px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:${COLORS.coconut};">Beembai</td>
                    <td align="right" style="font-size:12px;color:${COLORS.lemonade};font-weight:500;">Curated Marketplace</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <div style="display:inline-block;background:${badgeStyle.bg};color:${badgeStyle.color};border:1px solid ${badgeStyle.border};border-radius:999px;padding:4px 12px;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;margin-bottom:14px;">
                  ${escapeHtml(params.badge)}
                </div>
                <h1 style="margin:0 0 10px 0;font-size:22px;line-height:1.3;font-weight:700;color:${COLORS.papyrus};">
                  ${escapeHtml(params.title)}
                </h1>
                <p style="margin:0 0 18px 0;font-size:15px;line-height:1.6;color:${COLORS.oliveGray};">
                  ${escapeHtml(params.intro)}
                </p>
                ${params.bodyHtml}
                ${ctaBlock}
              </td>
            </tr>
            <tr>
              <td style="background-color:${COLORS.sand};border-top:1px solid ${COLORS.border};padding:18px 28px;font-size:12px;line-height:1.5;color:${COLORS.oliveGray};">
                ${escapeHtml(footerText)}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

// ── 1. Auth & Verification OTP ─────────────────────────────────

export function otpVerificationEmail(params: {
  code: string;
  purpose: "account" | "store";
}): EmailTemplate {
  const isStore = params.purpose === "store";
  const subject = isStore
    ? "Verify your email for your Beembai Store"
    : "Verify your email for Beembai";
  const title = isStore
    ? "Confirm your store email address"
    : "Your Beembai verification code";
  const intro = isStore
    ? "Use the 6-digit verification code below to confirm your store contact email on Beembai."
    : "Use the 6-digit verification code below to complete your sign-in on Beembai.";

  const bodyHtml = `
    <div style="background:${COLORS.sand};border:1px solid ${COLORS.border};border-radius:12px;padding:22px;text-align:center;margin:16px 0;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${COLORS.oliveGray};margin-bottom:8px;">Verification Code</div>
      <div style="font-size:32px;font-weight:800;letter-spacing:0.22em;color:${COLORS.papyrus};font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">
        ${escapeHtml(params.code)}
      </div>
      <div style="font-size:12px;color:${COLORS.oliveGray};margin-top:10px;">This code expires in 10 minutes.</div>
    </div>`;

  const html = renderEmailLayout({
    preheader: `Your Beembai verification code is ${params.code}`,
    badge: isStore ? "Store Verification" : "Account Security",
    badgeTone: "palm",
    title,
    intro,
    bodyHtml,
    footerNote:
      "If you did not request this code, you can safely ignore this email.",
  });

  const text = `${title}\n\n${intro}\n\nYour verification code is ${params.code}\nThis code expires in 10 minutes.`;
  return { subject, html, text };
}

// ── 2. Orders, Payments & Logistics ────────────────────────────

export function customerOrderConfirmedEmail(params: {
  customerName: string;
  checkoutRef: string;
  paystackReference: string;
  totalAmount: number;
  shippingFee: number;
  shippingMethod: string;
  addressSummary: string;
  storeGroups: Array<{
    storeName: string;
    isImportOrder?: boolean;
    subtotal: number;
    items: EmailOrderItem[];
  }>;
  ordersUrl: string;
}): EmailTemplate {
  const subject = `Order Confirmed (#${params.checkoutRef}) — Beembai`;
  const groupBlocks = params.storeGroups
    .map((group) => {
      const importBadge = group.isImportOrder
        ? `<span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:${COLORS.warningBg};color:${COLORS.warning};">Foreign Import</span>`
        : "";
      return `
        <div style="margin:18px 0;padding:14px 16px;background:${COLORS.sand};border:1px solid ${COLORS.border};border-radius:10px;">
          <div style="font-size:13px;font-weight:700;color:${COLORS.papyrus};margin-bottom:6px;">
            Sold by ${escapeHtml(group.storeName)}${importBadge}
          </div>
          ${renderItemsTable(group.items)}
          <div style="text-align:right;font-size:13px;color:${COLORS.oliveGray};margin-top:8px;">
            Package Subtotal: <strong style="color:${COLORS.papyrus};">${escapeHtml(formatNaira(group.subtotal))}</strong>
          </div>
        </div>`;
    })
    .join("");

  const summaryTable = renderKeyValueRows([
    { label: "Order Reference", value: `#${params.checkoutRef}` },
    { label: "Payment Reference", value: params.paystackReference },
    { label: "Shipping Method", value: params.shippingMethod },
    { label: "Shipping Fee", value: formatNaira(params.shippingFee) },
    { label: "Delivery Destination", value: params.addressSummary },
    { label: "Total Paid", value: formatNaira(params.totalAmount), bold: true },
  ]);

  const html = renderEmailLayout({
    preheader: `Payment received for order #${params.checkoutRef} (${formatNaira(params.totalAmount)}).`,
    badge: "Order Confirmed",
    badgeTone: "success",
    title: `Thank you for your order, ${params.customerName}!`,
    intro:
      "We've verified your payment and notified the store(s) to prepare your items for dispatch.",
    bodyHtml: `${summaryTable}${groupBlocks}`,
    ctaLabel: "Track Your Order",
    ctaUrl: params.ordersUrl,
  });

  const itemsText = params.storeGroups
    .map(
      (g) =>
        `- ${g.storeName}:\n` +
        g.items
          .map((i) => {
            const opts = formatItemOptionsText(i);
            return `  * ${i.quantity}x ${i.title}${opts ? ` [${opts}]` : ""} (${formatNaira(i.price * i.quantity)})`;
          })
          .join("\n"),
    )
    .join("\n");

  const text = `Order Confirmed (#${params.checkoutRef})\n\nHi ${params.customerName},\nYour payment of ${formatNaira(params.totalAmount)} has been confirmed (Ref: ${params.paystackReference}).\nDelivery: ${params.addressSummary}\n\nItems:\n${itemsText}\n\nTrack your order: ${params.ordersUrl}`;
  return { subject, html, text };
}

export function sellerNewOrderEmail(params: {
  storeName: string;
  orderId: string;
  shortRef: string;
  buyerName: string;
  destination: string;
  shippingMethod: string;
  items: EmailOrderItem[];
  subtotal: number;
  orderUrl: string;
}): EmailTemplate {
  const subject = `New Paid Order #${params.shortRef} for ${params.storeName}`;
  const summary = renderKeyValueRows([
    { label: "Store", value: params.storeName },
    { label: "Order Reference", value: `#${params.shortRef}` },
    { label: "Order ID", value: params.orderId },
    { label: "Customer", value: params.buyerName },
    { label: "Shipping Method", value: params.shippingMethod },
    { label: "Destination", value: params.destination },
    { label: "Your Earnings (Escrow)", value: formatNaira(params.subtotal), bold: true },
  ]);

  const bodyHtml = `
    ${summary}
    <div style="font-size:13px;font-weight:700;color:${COLORS.papyrus};margin:16px 0 4px 0;">Items to Fulfill</div>
    ${renderItemsTable(params.items)}
    ${renderCallout(
      "Next Step",
      "Your earnings have been credited to your Beembai escrow balance and will clear to your available balance once the order is delivered.",
      "palm",
    )}`;

  const html = renderEmailLayout({
    preheader: `New paid order #${params.shortRef} worth ${formatNaira(params.subtotal)} for ${params.storeName}.`,
    badge: "New Paid Order",
    badgeTone: "success",
    title: "You have a new order to fulfill",
    intro: `A customer has completed payment for an order from ${params.storeName}. Please package the item(s) and dispatch via GIG Logistics.`,
    bodyHtml,
    ctaLabel: "View & Dispatch Order",
    ctaUrl: params.orderUrl,
  });

  const itemLines = params.items
    .map((i) => {
      const opts = formatItemOptionsText(i);
      return `- ${i.quantity}x ${i.title}${opts ? ` [${opts}]` : ""} (${formatNaira(i.price * i.quantity)})`;
    })
    .join("\n");

  const text = `New Paid Order #${params.shortRef} for ${params.storeName}\nCustomer: ${params.buyerName}\nDestination: ${params.destination}\nEarnings (Escrow): ${formatNaira(params.subtotal)}\n\nItems:\n${itemLines}\n\nManage order: ${params.orderUrl}`;
  return { subject, html, text };
}

export function adminNewOrderEmail(params: {
  checkoutRef: string;
  paystackReference: string;
  buyerName: string;
  buyerEmail: string;
  totalAmount: number;
  hasBeembaiOrImport: boolean;
  storeSummaries: Array<{
    storeName: string;
    isBeembaiOfficial: boolean;
    isImportOrder: boolean;
    subtotal: number;
    itemCount: number;
  }>;
  actionUrl: string;
}): EmailTemplate {
  const subject = params.hasBeembaiOrImport
    ? `[Action Required] New Beembai/Import Paid Order #${params.checkoutRef}`
    : `New Paid Order #${params.checkoutRef} (${formatNaira(params.totalAmount)})`;

  const storeRows = params.storeSummaries
    .map((s) => {
      const tag = s.isImportOrder
        ? " [FOREIGN IMPORT]"
        : s.isBeembaiOfficial
          ? " [BEEMBAI OFFICIAL]"
          : "";
      return {
        label: `${s.storeName}${tag} (${s.itemCount} item${s.itemCount === 1 ? "" : "s"})`,
        value: formatNaira(s.subtotal),
      };
    });

  const summary = renderKeyValueRows([
    { label: "Checkout Reference", value: `#${params.checkoutRef}` },
    { label: "Paystack Reference", value: params.paystackReference },
    { label: "Customer", value: `${params.buyerName} (${params.buyerEmail})` },
    ...storeRows,
    { label: "Total Checkout Value", value: formatNaira(params.totalAmount), bold: true },
  ]);

  const flagCallout = params.hasBeembaiOrImport
    ? renderCallout(
        "Beembai / Import Fulfilment Required",
        "This checkout includes Foreign Import and/or Beembai Official store items that require admin sourcing and fulfilment.",
        "warning",
      )
    : "";

  const html = renderEmailLayout({
    preheader: `Paid checkout #${params.checkoutRef} totalling ${formatNaira(params.totalAmount)}.`,
    badge: params.hasBeembaiOrImport ? "Beembai / Import Order" : "New Marketplace Order",
    badgeTone: params.hasBeembaiOrImport ? "warning" : "palm",
    title: params.hasBeembaiOrImport
      ? "New Beembai / Import order paid"
      : "New paid order on Beembai",
    intro: `Customer ${params.buyerName} just completed payment for checkout #${params.checkoutRef}.`,
    bodyHtml: `${flagCallout}${summary}`,
    ctaLabel: params.hasBeembaiOrImport ? "Open Beembai Order" : "Inspect Order in Admin",
    ctaUrl: params.actionUrl,
  });

  const text = `${subject}\nCustomer: ${params.buyerName} (${params.buyerEmail})\nPaystack Ref: ${params.paystackReference}\nTotal: ${formatNaira(params.totalAmount)}\n\nStores:\n${params.storeSummaries.map((s) => `- ${s.storeName}: ${formatNaira(s.subtotal)}`).join("\n")}\n\nOpen: ${params.actionUrl}`;
  return { subject, html, text };
}

export function customerPaymentFailedEmail(params: {
  customerName: string;
  reference: string;
  amount: number;
  ordersUrl: string;
}): EmailTemplate {
  const subject = `Payment Unsuccessful for Order #${params.reference} — Beembai`;
  const summary = renderKeyValueRows([
    { label: "Order Reference", value: `#${params.reference}` },
    { label: "Attempted Amount", value: formatNaira(params.amount), bold: true },
    { label: "Payment Status", value: "Failed" },
  ]);

  const html = renderEmailLayout({
    preheader: `Your payment attempt for #${params.reference} did not go through.`,
    badge: "Payment Failed",
    badgeTone: "error",
    title: "Your payment could not be processed",
    intro: `Hi ${params.customerName}, we couldn't authorize the charge for your Beembai order. No funds were captured for this failed attempt.`,
    bodyHtml: `${summary}${renderCallout(
      "What you can do",
      "Please verify your card details, available balance, or try an alternate payment method from your orders page.",
      "error",
    )}`,
    ctaLabel: "View Your Orders",
    ctaUrl: params.ordersUrl,
  });

  const text = `Payment Failed for Order #${params.reference}\n\nHi ${params.customerName},\nYour payment attempt of ${formatNaira(params.amount)} did not succeed. Please check your card details or try again from ${params.ordersUrl}.`;
  return { subject, html, text };
}

export function orderStatusUpdatedCustomerEmail(params: {
  customerName: string;
  storeName: string;
  shortRef: string;
  status: string;
  message: string;
  waybillNumber?: string;
  ordersUrl: string;
}): EmailTemplate {
  const labelMap: Record<string, string> = {
    placed: "Order Placed",
    processing: "Order Processing",
    shipped: "Order Shipped",
    delivered: "Order Delivered",
    cancelled: "Order Cancelled",
  };
  const toneMap: Record<string, BadgeTone> = {
    placed: "palm",
    processing: "palm",
    shipped: "palm",
    delivered: "success",
    cancelled: "error",
  };

  const statusLabel = labelMap[params.status] ?? params.status;
  const badgeTone = toneMap[params.status] ?? "palm";
  const subject = `${statusLabel}: Order #${params.shortRef} — Beembai`;

  const rows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: "Order Reference", value: `#${params.shortRef}` },
    { label: "Store", value: params.storeName },
    { label: "Current Status", value: statusLabel, bold: true },
  ];
  if (params.waybillNumber) {
    rows.push({ label: "GIGL Waybill", value: params.waybillNumber, bold: true });
  }

  const deliveredNote =
    params.status === "delivered"
      ? renderCallout(
          "Enjoying your purchase?",
          "Your feedback helps other shoppers on Beembai. Visit the product page anytime to leave a verified review!",
          "success",
        )
      : "";

  const html = renderEmailLayout({
    preheader: `Order #${params.shortRef} from ${params.storeName} is now ${statusLabel.toLowerCase()}.`,
    badge: statusLabel,
    badgeTone,
    title: `${statusLabel} — #${params.shortRef}`,
    intro: `Hi ${params.customerName}, there's an update on your package from ${params.storeName}.`,
    bodyHtml: `${renderKeyValueRows(rows)}${renderCallout("Status Details", params.message, badgeTone)}${deliveredNote}`,
    ctaLabel: "View Order Tracking",
    ctaUrl: params.ordersUrl,
  });

  const text = `${statusLabel} — Order #${params.shortRef}\nStore: ${params.storeName}\nUpdate: ${params.message}${params.waybillNumber ? `\nGIGL Waybill: ${params.waybillNumber}` : ""}\n\nTrack order: ${params.ordersUrl}`;
  return { subject, html, text };
}

export function orderStatusUpdatedSellerEmail(params: {
  storeName: string;
  shortRef: string;
  status: string;
  message: string;
  orderUrl: string;
}): EmailTemplate {
  const subject = `Admin Updated Order #${params.shortRef} (${params.status}) — ${params.storeName}`;
  const isCancelled = params.status === "cancelled";

  const html = renderEmailLayout({
    preheader: `An admin updated order #${params.shortRef} to ${params.status}.`,
    badge: `Order ${params.status}`,
    badgeTone: isCancelled ? "error" : "warning",
    title: `Order #${params.shortRef} status updated by Admin`,
    intro: `An administrator updated the status of an order for ${params.storeName}.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Store", value: params.storeName },
      { label: "Order Reference", value: `#${params.shortRef}` },
      { label: "New Status", value: params.status, bold: true },
    ])}${renderCallout("Admin Note", params.message, isCancelled ? "error" : "warning")}`,
    ctaLabel: "View Seller Order",
    ctaUrl: params.orderUrl,
  });

  const text = `${subject}\nStatus: ${params.status}\nNote: ${params.message}\n\nView order: ${params.orderUrl}`;
  return { subject, html, text };
}

export function adminSellerOrderCancelledEmail(params: {
  storeName: string;
  shortRef: string;
  buyerName: string;
  amount: number;
  message: string;
  orderUrl: string;
}): EmailTemplate {
  const subject = `[Refund Review] Seller Cancelled Paid Order #${params.shortRef}`;
  const html = renderEmailLayout({
    preheader: `${params.storeName} cancelled paid order #${params.shortRef}.`,
    badge: "Seller Cancellation",
    badgeTone: "error",
    title: "Paid order cancelled by seller",
    intro: `${params.storeName} cancelled a paid order. Please review buyer refund and wallet reconciliation.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Store", value: params.storeName },
      { label: "Order Reference", value: `#${params.shortRef}` },
      { label: "Customer", value: params.buyerName },
      { label: "Order Amount", value: formatNaira(params.amount), bold: true },
    ])}${renderCallout("Cancellation Message", params.message, "error")}`,
    ctaLabel: "Review Order in Admin",
    ctaUrl: params.orderUrl,
  });

  const text = `${subject}\nStore: ${params.storeName}\nCustomer: ${params.buyerName}\nAmount: ${formatNaira(params.amount)}\nReason: ${params.message}\n\nAdmin URL: ${params.orderUrl}`;
  return { subject, html, text };
}

export function waybillDispatchedCustomerEmail(params: {
  customerName: string;
  storeName: string;
  shortRef: string;
  waybillNumber: string;
  shippingMethod: string;
  ordersUrl: string;
}): EmailTemplate {
  const subject = `Your Order #${params.shortRef} Has Shipped (Waybill: ${params.waybillNumber})`;
  const bodyHtml = `
    <div style="background:${COLORS.sand};border:1px solid ${COLORS.border};border-radius:12px;padding:18px;text-align:center;margin:16px 0;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${COLORS.oliveGray};margin-bottom:6px;">GIG Logistics Waybill</div>
      <div style="font-size:24px;font-weight:800;letter-spacing:0.06em;color:${COLORS.papyrus};font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">
        ${escapeHtml(params.waybillNumber)}
      </div>
    </div>
    ${renderKeyValueRows([
      { label: "Order Reference", value: `#${params.shortRef}` },
      { label: "Store", value: params.storeName },
      { label: "Delivery Method", value: params.shippingMethod },
    ])}`;

  const html = renderEmailLayout({
    preheader: `Package from ${params.storeName} dispatched via GIG Logistics. Waybill: ${params.waybillNumber}`,
    badge: "Dispatched via GIGL",
    badgeTone: "success",
    title: "Your package is on its way!",
    intro: `Hi ${params.customerName}, ${params.storeName} has handed your package to GIG Logistics.`,
    bodyHtml,
    ctaLabel: "Track Live Delivery",
    ctaUrl: params.ordersUrl,
  });

  const text = `Your Order #${params.shortRef} Has Shipped\nStore: ${params.storeName}\nGIGL Waybill: ${params.waybillNumber}\nDelivery Method: ${params.shippingMethod}\n\nTrack delivery: ${params.ordersUrl}`;
  return { subject, html, text };
}

// ── 3. Seller Onboarding & KYC Verification ────────────────────

export function storeApplicationSubmittedSellerEmail(params: {
  ownerName: string;
  storeName: string;
  category: string;
  dashboardUrl: string;
}): EmailTemplate {
  const subject = `Store Application Received: ${params.storeName} — Beembai`;
  const html = renderEmailLayout({
    preheader: `We received your application for ${params.storeName}.`,
    badge: "Application Received",
    badgeTone: "palm",
    title: "Your seller application is under review",
    intro: `Hi ${params.ownerName}, thanks for applying to sell on Beembai! Our team is reviewing your store details.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Store Name", value: params.storeName, bold: true },
      { label: "Category", value: params.category },
      { label: "Status", value: "Pending Admin Approval" },
    ])}${renderCallout(
      "What happens next",
      "Once approved, you'll receive an email confirmation and can immediately start listing products and receiving payouts.",
      "palm",
    )}`,
    ctaLabel: "Open Seller Portal",
    ctaUrl: params.dashboardUrl,
  });

  const text = `Store Application Received: ${params.storeName}\nHi ${params.ownerName}, your application (${params.category}) is currently pending admin review.\nPortal: ${params.dashboardUrl}`;
  return { subject, html, text };
}

export function storeApplicationSubmittedAdminEmail(params: {
  storeName: string;
  ownerName: string;
  ownerEmail: string;
  storeEmail: string;
  category: string;
  location: string;
  reviewUrl: string;
}): EmailTemplate {
  const subject = `[New Store Application] ${params.storeName} needs review`;
  const html = renderEmailLayout({
    preheader: `${params.storeName} applied to join Beembai marketplace.`,
    badge: "Store Review Needed",
    badgeTone: "warning",
    title: "New seller store application",
    intro: "A seller submitted a new store application and is waiting for admin approval.",
    bodyHtml: renderKeyValueRows([
      { label: "Store Name", value: params.storeName, bold: true },
      { label: "Category", value: params.category },
      { label: "Owner", value: `${params.ownerName} (${params.ownerEmail})` },
      { label: "Store Email", value: params.storeEmail },
      { label: "Location", value: params.location },
    ]),
    ctaLabel: "Review Store Application",
    ctaUrl: params.reviewUrl,
  });

  const text = `New Store Application: ${params.storeName}\nOwner: ${params.ownerName} (${params.ownerEmail})\nStore Email: ${params.storeEmail}\nCategory: ${params.category}\nLocation: ${params.location}\n\nReview: ${params.reviewUrl}`;
  return { subject, html, text };
}

export function storeApprovedSellerEmail(params: {
  ownerName: string;
  storeName: string;
  storeSlug: string;
  dashboardUrl: string;
  storefrontUrl: string;
}): EmailTemplate {
  const subject = `Congratulations! ${params.storeName} is approved on Beembai`;
  const html = renderEmailLayout({
    preheader: `Your store ${params.storeName} has been approved and is ready for products.`,
    badge: "Store Approved",
    badgeTone: "success",
    title: "Your Beembai store is live!",
    intro: `Hi ${params.ownerName}, great news — ${params.storeName} has been approved by the Beembai team and your store wallet has been provisioned.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Store Name", value: params.storeName, bold: true },
      { label: "Store Handle", value: `/stores/${params.storeSlug}` },
      { label: "Status", value: "Approved & Verified" },
    ])}${renderCallout(
      "Start Selling",
      "Upload your first products, verify your payout bank details in Settings, and start receiving orders across Nigeria.",
      "success",
    )}`,
    ctaLabel: "Go to Seller Dashboard",
    ctaUrl: params.dashboardUrl,
    secondaryCtaLabel: "View Storefront",
    secondaryCtaUrl: params.storefrontUrl,
  });

  const text = `Congratulations! ${params.storeName} is approved on Beembai.\nHi ${params.ownerName}, your store is approved and your wallet is ready.\nSeller Dashboard: ${params.dashboardUrl}\nStorefront: ${params.storefrontUrl}`;
  return { subject, html, text };
}

export function storeRejectedSellerEmail(params: {
  ownerName: string;
  storeName: string;
  reason: string;
  settingsUrl: string;
}): EmailTemplate {
  const subject = `Update on your ${params.storeName} store application — Beembai`;
  const html = renderEmailLayout({
    preheader: `Your store application for ${params.storeName} was not approved.`,
    badge: "Action Needed",
    badgeTone: "error",
    title: "Your store application was not approved",
    intro: `Hi ${params.ownerName}, we reviewed your application for ${params.storeName} and couldn't approve it at this time.`,
    bodyHtml: `${renderCallout("Reviewer Feedback", params.reason, "error")}
    <p style="font-size:14px;line-height:1.6;color:${COLORS.oliveGray};margin:12px 0 0 0;">
      Please review the feedback above and update your store details or contact our support team if you need assistance.
    </p>`,
    ctaLabel: "Update Store Settings",
    ctaUrl: params.settingsUrl,
  });

  const text = `Update on ${params.storeName} store application\nHi ${params.ownerName}, your store application was not approved.\nReason: ${params.reason}\n\nUpdate details: ${params.settingsUrl}`;
  return { subject, html, text };
}

export function orderCancelledCustomerEmail(params: {
  customerName: string;
  storeName: string;
  shortRef: string;
  reason: string;
  refundOutcome: "none" | "processed" | "pending" | "failed";
  refundAmount: number;
  items: EmailOrderItem[];
  ordersUrl: string;
}): EmailTemplate {
  const subject =
    params.refundOutcome === "none"
      ? `Order #${params.shortRef} Cancelled — Beembai`
      : `Order #${params.shortRef} Cancelled & Refund Initiated — Beembai`;

  const refundCallout =
    params.refundOutcome === "processed"
      ? renderCallout(
          "Refund Processed",
          `A refund of ${formatNaira(params.refundAmount)} has been processed via Paystack. Depending on your bank, it may take 1–7 business days to reflect.`,
          "success",
        )
      : params.refundOutcome === "pending"
        ? renderCallout(
            "Refund Initiated",
            `A refund of ${formatNaira(params.refundAmount)} has been initiated via Paystack and is currently processing. It typically reflects within 1–7 business days.`,
            "palm",
          )
        : params.refundOutcome === "failed"
          ? renderCallout(
              "Refund Pending Support",
              `Your order has been cancelled. Our support team has been alerted to complete your ${formatNaira(params.refundAmount)} Paystack refund shortly.`,
              "warning",
            )
          : "";

  const html = renderEmailLayout({
    preheader: `Order #${params.shortRef} from ${params.storeName} was cancelled.`,
    badge: "Order Cancelled",
    badgeTone: "error",
    title: `Order #${params.shortRef} has been cancelled`,
    intro: `Hi ${params.customerName}, your order from ${params.storeName} has been cancelled.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Order Reference", value: `#${params.shortRef}`, bold: true },
      { label: "Store", value: params.storeName },
      { label: "Reason", value: params.reason },
      ...(params.refundAmount > 0
        ? [{ label: "Refund Amount", value: formatNaira(params.refundAmount), bold: true }]
        : []),
    ])}${refundCallout}
    <div style="font-size:13px;font-weight:700;color:${COLORS.papyrus};margin:16px 0 4px 0;">Cancelled Items</div>
    ${renderItemsTable(params.items)}`,
    ctaLabel: "View Your Orders",
    ctaUrl: params.ordersUrl,
  });

  const text = `Order #${params.shortRef} Cancelled\nHi ${params.customerName}, your order from ${params.storeName} was cancelled.\nReason: ${params.reason}${
    params.refundAmount > 0
      ? `\nRefund Amount: ${formatNaira(params.refundAmount)} (${params.refundOutcome})`
      : ""
  }\n\nView orders: ${params.ordersUrl}`;
  return { subject, html, text };
}

export function orderCancelledAdminAlertEmail(params: {
  storeName: string;
  shortRef: string;
  buyerName: string;
  cancelledBy: string;
  reason: string;
  refundOutcome: "none" | "processed" | "pending" | "failed";
  refundAmount: number;
  errorMessage?: string;
  orderUrl: string;
}): EmailTemplate {
  const isFailed = params.refundOutcome === "failed";
  const subject = isFailed
    ? `[URGENT] Refund Failed on Cancelled Order #${params.shortRef} — Beembai`
    : `Order #${params.shortRef} Cancelled & Refunded (${params.refundOutcome}) — Beembai`;

  const html = renderEmailLayout({
    preheader: `Order #${params.shortRef} cancelled by ${params.cancelledBy}.`,
    badge: isFailed ? "Refund Failed" : "Order Cancelled",
    badgeTone: isFailed ? "error" : "warning",
    title: isFailed
      ? `Paystack refund failed for #${params.shortRef}`
      : `Order #${params.shortRef} cancelled`,
    intro: `Order #${params.shortRef} (${params.storeName}) was cancelled by ${params.cancelledBy}.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Order Reference", value: `#${params.shortRef}`, bold: true },
      { label: "Store", value: params.storeName },
      { label: "Customer", value: params.buyerName },
      { label: "Reason", value: params.reason },
      { label: "Refund Status", value: params.refundOutcome.toUpperCase() },
      { label: "Refund Amount", value: formatNaira(params.refundAmount), bold: true },
    ])}${
      isFailed && params.errorMessage
        ? renderCallout("Paystack Error — Action Required", params.errorMessage, "error")
        : ""
    }`,
    ctaLabel: isFailed ? "Retry Refund in Dashboard" : "View Order",
    ctaUrl: params.orderUrl,
  });

  const text = `Order #${params.shortRef} cancelled by ${params.cancelledBy}.\nStore: ${params.storeName}\nReason: ${params.reason}\nRefund: ${formatNaira(params.refundAmount)} (${params.refundOutcome})${
    params.errorMessage ? `\nError: ${params.errorMessage}` : ""
  }\n\nManage order: ${params.orderUrl}`;
  return { subject, html, text };
}

export function storeVerificationSubmittedAdminEmail(params: {
  storeName: string;
  taxId: string;
  reviewUrl: string;
}): EmailTemplate {
  const subject = `[KYC Submitted] ${params.storeName} submitted verification documents`;
  const html = renderEmailLayout({
    preheader: `${params.storeName} submitted business registration and proof of address for verification.`,
    badge: "KYC Under Review",
    badgeTone: "warning",
    title: "Store verification documents submitted",
    intro: `${params.storeName} uploaded business registration, Tax ID, and proof of address documents for admin verification.`,
    bodyHtml: renderKeyValueRows([
      { label: "Store Name", value: params.storeName, bold: true },
      { label: "Tax ID", value: params.taxId },
      { label: "Verification Status", value: "Under Review" },
    ]),
    ctaLabel: "Review KYC Documents",
    ctaUrl: params.reviewUrl,
  });

  const text = `KYC Submitted for ${params.storeName}\nTax ID: ${params.taxId}\nReview: ${params.reviewUrl}`;
  return { subject, html, text };
}

export function storeVerificationDecisionSellerEmail(params: {
  ownerName: string;
  storeName: string;
  verificationStatus: "verified" | "unverified";
  settingsUrl: string;
}): EmailTemplate {
  const isVerified = params.verificationStatus === "verified";
  const subject = isVerified
    ? `${params.storeName} business verification approved — Beembai`
    : `Business verification requires attention for ${params.storeName}`;

  const html = renderEmailLayout({
    preheader: isVerified
      ? `${params.storeName} is now a verified business on Beembai.`
      : `Please re-submit verification documents for ${params.storeName}.`,
    badge: isVerified ? "Business Verified" : "Verification Incomplete",
    badgeTone: isVerified ? "success" : "warning",
    title: isVerified
      ? "Your store verification is complete"
      : "Your store verification needs resubmission",
    intro: isVerified
      ? `Hi ${params.ownerName}, your submitted business documents for ${params.storeName} have been verified.`
      : `Hi ${params.ownerName}, our verification team reset ${params.storeName}'s verification status to unverified because we could not confirm the submitted documents.`,
    bodyHtml: renderCallout(
      "Verification Status",
      isVerified
        ? "Your store now displays verified status to shoppers across Beembai."
        : "Please open your store settings and upload clear, valid business registration and proof-of-address documents.",
      isVerified ? "success" : "warning",
    ),
    ctaLabel: "View Store Settings",
    ctaUrl: params.settingsUrl,
  });

  const text = `${subject}\nHi ${params.ownerName},\n${
    isVerified
      ? `${params.storeName} has been verified.`
      : `Please re-submit clear verification documents for ${params.storeName}.`
  }\nSettings: ${params.settingsUrl}`;
  return { subject, html, text };
}

// ── 4. Product Moderation ──────────────────────────────────────

export function productSubmittedAdminEmail(params: {
  storeName: string;
  productTitle: string;
  categoryName: string;
  price: number;
  reviewUrl: string;
}): EmailTemplate {
  const subject = `[New Product Pending] ${params.productTitle} — ${params.storeName}`;
  const html = renderEmailLayout({
    preheader: `${params.storeName} submitted "${params.productTitle}" for moderation.`,
    badge: "Product Moderation",
    badgeTone: "warning",
    title: "New seller product awaiting approval",
    intro: `A seller submitted a new product listing that needs admin review before appearing on the storefront.`,
    bodyHtml: renderKeyValueRows([
      { label: "Product Title", value: params.productTitle, bold: true },
      { label: "Store", value: params.storeName },
      { label: "Category", value: params.categoryName },
      { label: "Price", value: formatNaira(params.price) },
    ]),
    ctaLabel: "Review Product",
    ctaUrl: params.reviewUrl,
  });

  const text = `New Product Pending Approval\nTitle: ${params.productTitle}\nStore: ${params.storeName}\nCategory: ${params.categoryName}\nPrice: ${formatNaira(params.price)}\n\nReview: ${params.reviewUrl}`;
  return { subject, html, text };
}

export function productApprovedSellerEmail(params: {
  ownerName: string;
  storeName: string;
  productTitle: string;
  productUrl: string;
  sellerProductsUrl: string;
}): EmailTemplate {
  const subject = `Product Approved: "${params.productTitle}" is live on Beembai`;
  const html = renderEmailLayout({
    preheader: `Your product "${params.productTitle}" has been approved and is now visible to shoppers.`,
    badge: "Product Approved",
    badgeTone: "success",
    title: "Your product listing is live!",
    intro: `Hi ${params.ownerName}, "${params.productTitle}" from ${params.storeName} passed moderation and is now live on Beembai.`,
    bodyHtml: renderKeyValueRows([
      { label: "Product", value: params.productTitle, bold: true },
      { label: "Store", value: params.storeName },
      { label: "Status", value: "Approved & Live" },
    ]),
    ctaLabel: "View Live Product",
    ctaUrl: params.productUrl,
    secondaryCtaLabel: "Manage Products",
    secondaryCtaUrl: params.sellerProductsUrl,
  });

  const text = `Product Approved: "${params.productTitle}"\nStore: ${params.storeName}\nView live product: ${params.productUrl}\nManage products: ${params.sellerProductsUrl}`;
  return { subject, html, text };
}

export function productRejectedSellerEmail(params: {
  ownerName: string;
  storeName: string;
  productTitle: string;
  reason: string;
  editUrl: string;
}): EmailTemplate {
  const subject = `Product Not Approved: "${params.productTitle}" — Beembai`;
  const html = renderEmailLayout({
    preheader: `"${params.productTitle}" requires changes before it can go live.`,
    badge: "Product Rejected",
    badgeTone: "error",
    title: "Product listing requires updates",
    intro: `Hi ${params.ownerName}, your listing "${params.productTitle}" for ${params.storeName} was not approved.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Product", value: params.productTitle, bold: true },
      { label: "Store", value: params.storeName },
    ])}${renderCallout("Rejection Reason", params.reason, "error")}`,
    ctaLabel: "Edit Product Listing",
    ctaUrl: params.editUrl,
  });

  const text = `Product Not Approved: "${params.productTitle}"\nStore: ${params.storeName}\nReason: ${params.reason}\n\nEdit product: ${params.editUrl}`;
  return { subject, html, text };
}

// ── 5. Wallet & Payouts ────────────────────────────────────────

export function escrowReleasedSellerEmail(params: {
  ownerName: string;
  storeName: string;
  amount: number;
  shortRef: string;
  availableBalance: number;
  walletUrl: string;
}): EmailTemplate {
  const subject = `${formatNaira(params.amount)} Cleared to Your Wallet — ${params.storeName}`;
  const html = renderEmailLayout({
    preheader: `Escrow funds of ${formatNaira(params.amount)} for order #${params.shortRef} are now ready for withdrawal.`,
    badge: "Funds Cleared",
    badgeTone: "success",
    title: "Order earnings are now available",
    intro: `Hi ${params.ownerName}, order #${params.shortRef} for ${params.storeName} has been delivered and its escrow balance is now cleared for payout.`,
    bodyHtml: renderKeyValueRows([
      { label: "Store", value: params.storeName },
      { label: "Order Reference", value: `#${params.shortRef}` },
      { label: "Cleared Amount", value: formatNaira(params.amount), bold: true },
      { label: "Available Balance", value: formatNaira(params.availableBalance), bold: true },
    ]),
    ctaLabel: "Open Store Wallet",
    ctaUrl: params.walletUrl,
  });

  const text = `Funds Cleared: ${formatNaira(params.amount)}\nStore: ${params.storeName}\nOrder: #${params.shortRef}\nAvailable Balance: ${formatNaira(params.availableBalance)}\n\nWallet: ${params.walletUrl}`;
  return { subject, html, text };
}

export function withdrawalCompletedSellerEmail(params: {
  ownerName: string;
  storeName: string;
  amount: number;
  bankName: string;
  maskedAccount: string;
  transferCode: string;
  paystackReference: string;
  walletUrl: string;
}): EmailTemplate {
  const subject = `Payout Initiated: ${formatNaira(params.amount)} sent to ${params.bankName}`;
  const html = renderEmailLayout({
    preheader: `Your withdrawal of ${formatNaira(params.amount)} from ${params.storeName} has been processed.`,
    badge: "Payout Processed",
    badgeTone: "success",
    title: "Your payout is on the way",
    intro: `Hi ${params.ownerName}, your withdrawal from ${params.storeName} has been processed via Paystack.`,
    bodyHtml: renderKeyValueRows([
      { label: "Store", value: params.storeName },
      { label: "Payout Amount", value: formatNaira(params.amount), bold: true },
      { label: "Destination Bank", value: `${params.bankName} (${params.maskedAccount})` },
      { label: "Transfer Code", value: params.transferCode },
      { label: "Reference", value: params.paystackReference },
    ]),
    ctaLabel: "View Wallet History",
    ctaUrl: params.walletUrl,
  });

  const text = `Payout Processed: ${formatNaira(params.amount)}\nStore: ${params.storeName}\nBank: ${params.bankName} (${params.maskedAccount})\nTransfer Code: ${params.transferCode}\nReference: ${params.paystackReference}\n\nWallet: ${params.walletUrl}`;
  return { subject, html, text };
}

export function withdrawalFailedSellerEmail(params: {
  ownerName: string;
  storeName: string;
  amount: number;
  reason: string;
  availableBalance: number;
  settingsUrl: string;
}): EmailTemplate {
  const subject = `Payout Failed (${formatNaira(params.amount)}) — Funds Restored`;
  const html = renderEmailLayout({
    preheader: `Your payout of ${formatNaira(params.amount)} failed and was restored to your available wallet balance.`,
    badge: "Payout Failed",
    badgeTone: "error",
    title: "Withdrawal failed — funds restored to wallet",
    intro: `Hi ${params.ownerName}, your payout request of ${formatNaira(params.amount)} for ${params.storeName} could not be completed. Your full amount has been returned to your available balance.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Store", value: params.storeName },
      { label: "Restored Amount", value: formatNaira(params.amount), bold: true },
      { label: "Available Balance", value: formatNaira(params.availableBalance), bold: true },
    ])}${renderCallout("Failure Reason", params.reason, "error")}`,
    ctaLabel: "Check Bank Settings",
    ctaUrl: params.settingsUrl,
  });

  const text = `Withdrawal Failed — Funds Restored\nStore: ${params.storeName}\nAmount Restored: ${formatNaira(params.amount)}\nAvailable Balance: ${formatNaira(params.availableBalance)}\nReason: ${params.reason}\n\nSettings: ${params.settingsUrl}`;
  return { subject, html, text };
}

export function withdrawalFailedAdminEmail(params: {
  storeName: string;
  amount: number;
  reason: string;
  transactionId: string;
  adminStoresUrl: string;
}): EmailTemplate {
  const subject = `[Payout Alert] Withdrawal failed for ${params.storeName} (${formatNaira(params.amount)})`;
  const html = renderEmailLayout({
    preheader: `Paystack transfer failed for ${params.storeName}: ${params.reason}`,
    badge: "Payout Failure Alert",
    badgeTone: "error",
    title: "Seller Paystack withdrawal failed",
    intro: `A payout transfer for ${params.storeName} failed and was automatically reverted to the seller's wallet.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Store", value: params.storeName, bold: true },
      { label: "Amount", value: formatNaira(params.amount), bold: true },
      { label: "Transaction ID", value: params.transactionId },
    ])}${renderCallout("Paystack / System Error", params.reason, "error")}`,
    ctaLabel: "Open Admin Stores",
    ctaUrl: params.adminStoresUrl,
  });

  const text = `${subject}\nTransaction ID: ${params.transactionId}\nReason: ${params.reason}\n\nAdmin: ${params.adminStoresUrl}`;
  return { subject, html, text };
}

// ── 6. Reviews & Account Security ──────────────────────────────

export function newReviewSellerEmail(params: {
  ownerName: string;
  storeName: string;
  productTitle: string;
  reviewerName: string;
  rating: number;
  comment: string;
  productUrl: string;
}): EmailTemplate {
  const stars = "★".repeat(Math.max(1, Math.min(5, Math.round(params.rating)))) +
    "☆".repeat(Math.max(0, 5 - Math.round(params.rating)));
  const subject = `New ${params.rating}-Star Review on "${params.productTitle}"`;
  const html = renderEmailLayout({
    preheader: `${params.reviewerName} left a ${params.rating}/5 review on ${params.productTitle}.`,
    badge: "New Customer Review",
    badgeTone: "palm",
    title: `New ${params.rating}-star review received`,
    intro: `Hi ${params.ownerName}, a verified customer reviewed "${params.productTitle}" in ${params.storeName}.`,
    bodyHtml: `${renderKeyValueRows([
      { label: "Product", value: params.productTitle, bold: true },
      { label: "Reviewer", value: params.reviewerName },
      { label: "Rating", value: `${stars} (${params.rating}/5)`, bold: true },
    ])}${renderCallout("Customer Comment", params.comment || "(No written comment)", "papyrus")}`,
    ctaLabel: "View Product Page",
    ctaUrl: params.productUrl,
  });

  const text = `New ${params.rating}-Star Review on "${params.productTitle}"\nStore: ${params.storeName}\nReviewer: ${params.reviewerName}\nComment: ${params.comment}\n\nView product: ${params.productUrl}`;
  return { subject, html, text };
}

export function accountStatusUserEmail(params: {
  userName: string;
  isBanned: boolean;
  supportEmail: string;
  siteUrl: string;
}): EmailTemplate {
  const subject = params.isBanned
    ? "Important: Your Beembai account has been suspended"
    : "Your Beembai account has been reinstated";

  const html = renderEmailLayout({
    preheader: params.isBanned
      ? "Your Beembai account access has been suspended by an administrator."
      : "Your Beembai account access has been restored.",
    badge: params.isBanned ? "Account Suspended" : "Account Reinstated",
    badgeTone: params.isBanned ? "error" : "success",
    title: params.isBanned
      ? "Your Beembai account has been suspended"
      : "Your Beembai account is active again",
    intro: params.isBanned
      ? `Hi ${params.userName}, your Beembai account has been suspended by a site administrator.`
      : `Hi ${params.userName}, your Beembai account has been reinstated and you may now sign in again.`,
    bodyHtml: renderCallout(
      params.isBanned ? "Need Help?" : "Welcome Back",
      params.isBanned
        ? `If you believe this suspension was made in error, please contact our support team at ${params.supportEmail}.`
        : "You now have full access to your Beembai orders, saved items, and store features.",
      params.isBanned ? "error" : "success",
    ),
    ctaLabel: params.isBanned ? undefined : "Visit Beembai",
    ctaUrl: params.isBanned ? undefined : params.siteUrl,
  });

  const text = `${subject}\nHi ${params.userName},\n${
    params.isBanned
      ? `Your Beembai account has been suspended. Contact ${params.supportEmail} if you believe this was in error.`
      : `Your Beembai account has been reinstated. Visit ${params.siteUrl}`
  }`;
  return { subject, html, text };
}
