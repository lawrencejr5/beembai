"use client";

import React, { useState } from "react";
import { useAction } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

const PRESET_REASONS = [
  "Item out of stock",
  "Damaged or defective item",
  "Unable to fulfill within timeframe",
  "Customer requested cancellation",
];

function formatNaira(amount: number) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 0,
  }).format(amount);
}

interface CancelOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderId: Id<"orders">;
  actorRole: "seller" | "admin" | "beembai_manager";
  orderRef: string;
  isPaid: boolean;
  totalAmount: number;
  itemsSubtotal: number;
  shippingFee: number;
  hasWaybill?: boolean;
  onSuccess?: (message: string) => void;
}

export default function CancelOrderModal({
  isOpen,
  onClose,
  orderId,
  actorRole,
  orderRef,
  isPaid,
  totalAmount,
  itemsSubtotal,
  shippingFee,
  hasWaybill = false,
  onSuccess,
}: CancelOrderModalProps) {
  const cancelAndRefund = useAction(api.refunds.cancelAndRefundOrder);

  const [reason, setReason] = useState("");
  const [includeShippingFee, setIncludeShippingFee] = useState(!hasWaybill);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const canChooseShipping = actorRole !== "seller" && isPaid && shippingFee > 0;
  const refundAmount =
    actorRole === "seller" || includeShippingFee ? totalAmount : itemsSubtotal;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) {
      setError("Please provide a cancellation reason.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await cancelAndRefund({
        orderId,
        actorRole,
        reason: trimmed,
        includeShippingFee: actorRole === "seller" ? true : includeShippingFee,
      });

      if (!res.success) {
        setError(res.message);
      } else {
        onSuccess?.(res.message);
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || "Failed to cancel and refund order.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-order-modal-title"
      onClick={() => !isSubmitting && onClose()}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1100,
        backgroundColor: "rgba(15, 23, 42, 0.6)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 480,
          backgroundColor: "#ffffff",
          borderRadius: 16,
          boxShadow: "0 24px 60px rgba(0, 0, 0, 0.25)",
          border: "1px solid #e2e8f0",
          overflow: "hidden",
          color: "#1e293b",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "18px 22px",
            borderBottom: "1px solid #f1f5f9",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            backgroundColor: "#fef2f2",
          }}
        >
          <div>
            <h3
              id="cancel-order-modal-title"
              style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#991b1b" }}
            >
              Cancel Order #{orderRef}
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "#b91c1c" }}>
              This action cannot be undone.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            style={{
              background: "none",
              border: "none",
              fontSize: 22,
              lineHeight: 1,
              cursor: "pointer",
              color: "#991b1b",
              padding: 4,
            }}
          >
            &times;
          </button>
        </div>

        <form onSubmit={handleConfirm} style={{ padding: "20px 22px" }}>
          {/* Refund summary box */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 10,
              backgroundColor: isPaid ? "#fffbeb" : "#f8fafc",
              border: isPaid ? "1px solid #fde68a" : "1px solid #e2e8f0",
              marginBottom: 16,
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            {isPaid ? (
              <>
                <div style={{ fontWeight: 700, color: "#92400e", marginBottom: 4 }}>
                  Paystack Refund: {formatNaira(refundAmount)}
                </div>
                <div style={{ color: "#78350f", fontSize: 12.5 }}>
                  Cancelling will immediately reverse the store&apos;s escrow credit
                  and trigger a Paystack refund of{" "}
                  <strong>{formatNaira(refundAmount)}</strong> to the buyer.
                </div>
              </>
            ) : (
              <div style={{ color: "#475569" }}>
                This order has not been paid online. Cancelling will mark it as{" "}
                <strong>cancelled</strong> with no Paystack refund needed.
              </div>
            )}
          </div>

          {/* Admin shipping fee option */}
          {canChooseShipping && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 13,
                marginBottom: 14,
                cursor: "pointer",
                color: "#334155",
              }}
            >
              <input
                type="checkbox"
                checked={includeShippingFee}
                onChange={(e) => setIncludeShippingFee(e.target.checked)}
                disabled={isSubmitting}
              />
              <span>
                Include shipping fee ({formatNaira(shippingFee)}) in refund
              </span>
            </label>
          )}

          {/* Quick-pick reasons */}
          <div style={{ marginBottom: 10 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: "#475569",
                marginBottom: 6,
              }}
            >
              Cancellation Reason *
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
              {PRESET_REASONS.map((preset) => (
                <button
                  type="button"
                  key={preset}
                  onClick={() => setReason(preset)}
                  disabled={isSubmitting}
                  style={{
                    fontSize: 11.5,
                    padding: "4px 10px",
                    borderRadius: 99,
                    border:
                      reason === preset
                        ? "1px solid #dc2626"
                        : "1px solid #cbd5e1",
                    backgroundColor: reason === preset ? "#fef2f2" : "#f8fafc",
                    color: reason === preset ? "#991b1b" : "#334155",
                    cursor: "pointer",
                    fontWeight: 600,
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why this order is being cancelled (shared with the buyer)..."
              disabled={isSubmitting}
              required
              style={{
                width: "100%",
                boxSizing: "border-box",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                padding: "9px 12px",
                fontSize: 13,
                fontFamily: "inherit",
                resize: "vertical",
              }}
            />
          </div>

          {error && (
            <div
              style={{
                backgroundColor: "#fef2f2",
                border: "1px solid #fca5a5",
                color: "#b91c1c",
                borderRadius: 8,
                padding: "9px 12px",
                fontSize: 12.5,
                marginBottom: 12,
              }}
            >
              ⚠️ {error}
            </div>
          )}

          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 10,
              marginTop: 14,
            }}
          >
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              style={{
                padding: "9px 16px",
                borderRadius: 8,
                border: "1px solid #cbd5e1",
                backgroundColor: "#ffffff",
                color: "#334155",
                fontSize: 13,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Keep Order
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !reason.trim()}
              style={{
                padding: "9px 18px",
                borderRadius: 8,
                border: "none",
                backgroundColor: "#dc2626",
                color: "#ffffff",
                fontSize: 13,
                fontWeight: 700,
                cursor: isSubmitting ? "wait" : "pointer",
                opacity: isSubmitting || !reason.trim() ? 0.65 : 1,
              }}
            >
              {isSubmitting
                ? "Processing..."
                : isPaid
                  ? `Cancel & Refund ${formatNaira(refundAmount)}`
                  : "Confirm Cancellation"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
