import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { auth } from "./auth";

const http = httpRouter();
auth.addHttpRoutes(http);

async function verifyPaystackSignature(
  rawBody: string,
  signature: string | null,
  secretKey: string,
): Promise<boolean> {
  if (!signature) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const sigBytes = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(rawBody),
  );
  const computedHex = Array.from(new Uint8Array(sigBytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (computedHex.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < computedHex.length; i++) {
    diff |= computedHex.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  return diff === 0;
}

http.route({
  path: "/webhooks/paystack",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    if (!secretKey) {
      return new Response("PAYSTACK_SECRET_KEY not configured", { status: 500 });
    }

    const rawBody = await req.text();
    const signature = req.headers.get("x-paystack-signature");
    const isValid = await verifyPaystackSignature(rawBody, signature, secretKey);

    if (!isValid) {
      return new Response("Invalid signature", { status: 401 });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    if (
      typeof payload !== "object" ||
      payload === null ||
      typeof (payload as any).event !== "string"
    ) {
      return new Response("Invalid event payload", { status: 400 });
    }

    const event = (payload as any).event as string;
    const data = (payload as any).data as Record<string, any> | undefined;

    if (
      event === "refund.processed" ||
      event === "refund.failed" ||
      event === "refund.pending"
    ) {
      await ctx.runMutation(internal.refunds.handleRefundWebhookInternal, {
        event,
        paystackRefundId: data?.id ? String(data.id) : undefined,
        transactionReference:
          typeof data?.transaction_reference === "string"
            ? data.transaction_reference
            : typeof data?.transaction?.reference === "string"
              ? data.transaction.reference
              : undefined,
        amountKobo: typeof data?.amount === "number" ? data.amount : undefined,
        reason:
          typeof data?.reason === "string"
            ? data.reason
            : typeof data?.customer_note === "string"
              ? data.customer_note
              : undefined,
      });
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

export default http;
