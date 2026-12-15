"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { useQuery, useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import styles from "../admin.module.css";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

type StatusFilter = "all" | "pending" | "approved" | "rejected";

function RejectModal({
  productTitle,
  onConfirm,
  onClose,
}: {
  productTitle: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modal}>
        <div className={styles.modalHeader}>
          <h3 className={styles.modalTitle}>Reject Product</h3>
          <button className={styles.modalClose} onClick={onClose}>
            ×
          </button>
        </div>
        <div className={styles.modalBody}>
          <p style={{ fontSize: 14, color: "#6b6540", marginBottom: 16 }}>
            Rejecting{" "}
            <strong style={{ color: "#282600" }}>{productTitle}</strong>.
            Provide a reason for the seller.
          </p>
          <div className={styles.formGroup}>
            <label className={styles.formLabel}>Rejection Reason</label>
            <textarea
              className={styles.formTextarea}
              placeholder="e.g. Images are too low quality, misleading description..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
            />
          </div>
        </div>
        <div className={styles.modalFooter}>
          <button
            className={`${styles.btn} ${styles.btnGhost}`}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className={`${styles.btn} ${styles.btnDanger}`}
            onClick={() => reason.trim() && onConfirm(reason.trim())}
            disabled={!reason.trim()}
            id="confirm-reject-product"
          >
            Reject Product
          </button>
        </div>
      </div>
    </div>
  );
}

const ProductRow = React.memo(
  ({
    product,
    isSelected,
    onToggleSelect,
    actionLoading,
    handleToggle,
    handleApprove,
    setRejectTarget,
  }: {
    product: any;
    isSelected: boolean;
    onToggleSelect: (productId: Id<"products">) => void;
    actionLoading: string | null;
    handleToggle: (
      productId: Id<"products">,
      field: "featured" | "sponsored" | "newArrival",
      current: boolean,
    ) => void;
    handleApprove: (productId: Id<"products">) => void;
    setRejectTarget: (target: { id: Id<"products">; title: string }) => void;
  }) => {
    return (
      <tr
        style={
          isSelected
            ? { backgroundColor: "rgba(99, 109, 33, 0.08)" }
            : undefined
        }
      >
        <td style={{ width: 40, textAlign: "center" }}>
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(product._id)}
            aria-label={`Select ${product.title}`}
            style={{ width: 16, height: 16, cursor: "pointer", accentColor: "#636d21" }}
          />
        </td>
        <td>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <img src={product.image} alt="" className={styles.productThumb} />
            <div>
              <Link
                href={`/admin/products/${product._id}`}
                style={{
                  fontWeight: 600,
                  color: "#282600",
                  fontSize: 13,
                  display: "block",
                  maxWidth: 180,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {product.title}
              </Link>
              {product.brand && (
                <div style={{ fontSize: 11, color: "#9e9970" }}>
                  {product.brand}
                </div>
              )}
            </div>
          </div>
        </td>
        <td>
          <span className={styles.textMuted} style={{ fontSize: 13 }}>
            {product.storeName}
          </span>
        </td>
        <td>
          <span className={styles.textMuted} style={{ fontSize: 13 }}>
            {product.categoryName}
          </span>
        </td>
        <td style={{ fontWeight: 700, fontSize: 13 }}>
          ₦{product.price.toLocaleString()}
        </td>
        <td>
          <span
            className={`${styles.badge} ${styles[product.status ?? "approved"]}`}
          >
            {product.status ?? "active"}
          </span>
        </td>
        <td>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={!!product.isFeatured}
              onChange={() =>
                handleToggle(product._id, "featured", !!product.isFeatured)
              }
              disabled={actionLoading === `featured-${product._id}`}
              id={`featured-toggle-${product._id}`}
            />
            <span className={styles.toggleSlider} />
          </label>
        </td>
        <td>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={!!product.isNewArrival}
              onChange={() =>
                handleToggle(product._id, "newArrival", !!product.isNewArrival)
              }
              disabled={actionLoading === `newArrival-${product._id}`}
              id={`new-arrival-toggle-${product._id}`}
            />
            <span className={styles.toggleSlider} />
          </label>
        </td>
        <td>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={!!product.isSponsored}
              onChange={() =>
                handleToggle(product._id, "sponsored", !!product.isSponsored)
              }
              disabled={actionLoading === `sponsored-${product._id}`}
              id={`sponsored-toggle-${product._id}`}
            />
            <span className={styles.toggleSlider} />
          </label>
        </td>
        <td>
          <div className={styles.flexRow}>
            <Link
              href={`/admin/products/${product._id}`}
              className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
            >
              View
            </Link>
            {product.status === "pending" && (
              <>
                <button
                  className={`${styles.btn} ${styles.btnSuccess} ${styles.btnSm}`}
                  onClick={() => handleApprove(product._id)}
                  disabled={actionLoading === product._id}
                  id={`approve-product-${product._id}`}
                >
                  {actionLoading === product._id ? "…" : "Approve"}
                </button>
                <button
                  className={`${styles.btn} ${styles.btnDanger} ${styles.btnSm}`}
                  onClick={() =>
                    setRejectTarget({ id: product._id, title: product.title })
                  }
                  id={`reject-product-${product._id}`}
                >
                  Reject
                </button>
              </>
            )}
            {product.status === "rejected" && (
              <button
                className={`${styles.btn} ${styles.btnSuccess} ${styles.btnSm}`}
                onClick={() => handleApprove(product._id)}
                disabled={actionLoading === product._id}
              >
                Re-approve
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  },
);

ProductRow.displayName = "ProductRow";

export default function AdminProductsPage() {
  const searchParams = useSearchParams();
  const initialTab = (searchParams.get("tab") as StatusFilter) ?? "all";
  const [activeTab, setActiveTab] = useState<StatusFilter>(initialTab);
  const [search, setSearch] = useState("");
  const [rejectTarget, setRejectTarget] = useState<{
    id: Id<"products">;
    title: string;
  } | null>(null);
  const [showResetNewArrivalsModal, setShowResetNewArrivalsModal] =
    useState(false);
  const [isResettingNewArrivals, setIsResettingNewArrivals] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<Id<"products">>>(
    () => new Set(),
  );
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const {
    results: products,
    status,
    loadMore,
  } = usePaginatedQuery(
    api.admin.getAllProducts,
    { status: activeTab },
    { initialNumItems: 10 },
  );

  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== "CanLoadMore") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          loadMore(10);
        }
      },
      { threshold: 0.1 },
    );
    const currentRef = loadMoreRef.current;
    if (currentRef) {
      observer.observe(currentRef);
    }
    return () => {
      if (currentRef) {
        observer.unobserve(currentRef);
      }
    };
  }, [status, loadMore]);

  const counts = useQuery(api.admin.getDashboardStats);
  const approveProduct = useMutation(api.admin.approveProduct);
  const rejectProduct = useMutation(api.admin.rejectProduct);
  const setFeatured = useMutation(api.admin.setProductFeatured);
  const setNewArrival = useMutation(api.admin.setProductNewArrival);
  const setSponsored = useMutation(api.admin.setProductSponsored);
  const resetAllNewArrivals = useMutation(api.admin.adminResetAllNewArrivals);
  const deleteProducts = useMutation(api.admin.deleteProducts);

  const filtered = useMemo(() => {
    const term = search.toLowerCase().trim();
    const base = (products ?? []).filter(
      (p) => p.categorySlug !== "foreign-import" && p.tag !== "import",
    );
    if (!term) return base;
    return base.filter(
      (p) =>
        p.title.toLowerCase().includes(term) ||
        p.storeName.toLowerCase().includes(term) ||
        p.categoryName.toLowerCase().includes(term),
    );
  }, [products, search]);

  const visibleSelectedIds = useMemo(() => {
    const visibleSet = new Set(filtered.map((p) => p._id));
    return Array.from(selectedIds).filter((id) => visibleSet.has(id));
  }, [filtered, selectedIds]);

  const allVisibleSelected =
    filtered.length > 0 && visibleSelectedIds.length === filtered.length;
  const someVisibleSelected =
    visibleSelectedIds.length > 0 && !allVisibleSelected;

  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const handleToggleSelect = useCallback((productId: Id<"products">) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const p of filtered) next.delete(p._id);
      } else {
        for (const p of filtered) next.add(p._id);
      }
      return next;
    });
  }, [allVisibleSelected, filtered]);

  const handleBulkDelete = useCallback(async () => {
    if (visibleSelectedIds.length === 0) return;
    setIsBulkDeleting(true);
    try {
      await deleteProducts({ productIds: visibleSelectedIds });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of visibleSelectedIds) next.delete(id);
        return next;
      });
      setShowBulkDeleteModal(false);
    } catch (err) {
      console.error("Failed to bulk delete products:", err);
      alert("Failed to delete selected products. Please try again.");
    } finally {
      setIsBulkDeleting(false);
    }
  }, [visibleSelectedIds, deleteProducts]);

  const tabs = [
    { label: "All", value: "all" as StatusFilter },
    { label: "Pending", value: "pending" as StatusFilter },
    { label: "Approved", value: "approved" as StatusFilter },
    { label: "Rejected", value: "rejected" as StatusFilter },
  ];

  const handleApprove = useCallback(
    async (productId: Id<"products">) => {
      setActionLoading(productId);
      await approveProduct({ productId });
      setActionLoading(null);
    },
    [approveProduct],
  );

  const handleReject = useCallback(
    async (reason: string) => {
      if (!rejectTarget) return;
      setActionLoading(rejectTarget.id);
      await rejectProduct({ productId: rejectTarget.id, reason });
      setRejectTarget(null);
      setActionLoading(null);
    },
    [rejectTarget, rejectProduct],
  );

  const handleToggle = useCallback(
    async (
      productId: Id<"products">,
      field: "featured" | "sponsored" | "newArrival",
      current: boolean,
    ) => {
      setActionLoading(`${field}-${productId}`);
      if (field === "featured")
        await setFeatured({ productId, isFeatured: !current });
      else if (field === "newArrival")
        await setNewArrival({ productId, isNewArrival: !current });
      else await setSponsored({ productId, isSponsored: !current });
      setActionLoading(null);
    },
    [setFeatured, setNewArrival, setSponsored],
  );

  const handleResetAllNewArrivals = useCallback(async () => {
    setIsResettingNewArrivals(true);
    try {
      await resetAllNewArrivals({});
      setShowResetNewArrivalsModal(false);
    } finally {
      setIsResettingNewArrivals(false);
    }
  }, [resetAllNewArrivals]);

  return (
    <div className={styles.adminContent}>
      {rejectTarget && (
        <RejectModal
          productTitle={rejectTarget.title}
          onConfirm={handleReject}
          onClose={() => setRejectTarget(null)}
        />
      )}

      {showBulkDeleteModal && (
        <div
          className={styles.modalOverlay}
          onClick={() => !isBulkDeleting && setShowBulkDeleteModal(false)}
        >
          <div
            className={styles.modal}
            style={{ maxWidth: 440, padding: 24 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ textAlign: "center", marginBottom: 20 }}>
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: "50%",
                  background: "#fef2f2",
                  border: "1px solid #fee2e2",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  margin: "0 auto 16px",
                  color: "#dc2626",
                }}
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18" />
                  <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                  <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                  <line x1="10" y1="11" x2="10" y2="17" />
                  <line x1="14" y1="11" x2="14" y2="17" />
                </svg>
              </div>
              <h3 style={{ fontSize: 18, fontWeight: 700, color: "#1a1900", margin: "0 0 8px" }}>
                Delete {visibleSelectedIds.length} Selected Product{visibleSelectedIds.length === 1 ? "" : "s"}?
              </h3>
              <p style={{ fontSize: 13, color: "#6b6540", margin: 0, lineHeight: 1.5 }}>
                This will permanently remove{" "}
                <strong>{visibleSelectedIds.length}</strong> product
                {visibleSelectedIds.length === 1 ? "" : "s"} from the marketplace.
                This action cannot be undone.
              </p>
            </div>
            <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnGhost}`}
                onClick={() => setShowBulkDeleteModal(false)}
                disabled={isBulkDeleting}
                style={{ flex: 1 }}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnDanger}`}
                onClick={handleBulkDelete}
                disabled={isBulkDeleting}
                id="confirm-bulk-delete-admin-products"
                style={{ flex: 1, backgroundColor: "#dc2626", color: "#ffffff", borderColor: "#dc2626" }}
              >
                {isBulkDeleting
                  ? "Deleting..."
                  : `Delete ${visibleSelectedIds.length}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {showResetNewArrivalsModal && (
        <div
          className={styles.modalOverlay}
          onClick={() =>
            !isResettingNewArrivals && setShowResetNewArrivalsModal(false)
          }
        >
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>Reset All New Arrivals</h3>
              <button
                className={styles.modalClose}
                onClick={() => setShowResetNewArrivalsModal(false)}
                disabled={isResettingNewArrivals}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <p style={{ fontSize: 14, color: "#6b6540", margin: 0 }}>
                This will unmark{" "}
                <strong style={{ color: "#282600" }}>
                  {counts?.newArrivalProducts ?? "all"}
                </strong>{" "}
                product(s) as New Arrival and remove them from the homepage New
                Arrivals section. You can re-enable any product individually
                afterward.
              </p>
            </div>
            <div className={styles.modalFooter}>
              <button
                className={`${styles.btn} ${styles.btnGhost}`}
                onClick={() => setShowResetNewArrivalsModal(false)}
                disabled={isResettingNewArrivals}
              >
                Cancel
              </button>
              <button
                className={`${styles.btn} ${styles.btnDanger}`}
                onClick={handleResetAllNewArrivals}
                disabled={isResettingNewArrivals}
                id="confirm-reset-new-arrivals"
              >
                {isResettingNewArrivals
                  ? "Resetting…"
                  : "Reset All New Arrivals"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>Products</h1>
          <p className={styles.pageSubtitle}>
            Review, approve, and manage product listings
          </p>
        </div>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnDanger}`}
          onClick={() => setShowResetNewArrivalsModal(true)}
          disabled={
            isResettingNewArrivals || counts?.newArrivalProducts === 0
          }
          id="reset-new-arrivals-btn"
        >
          Reset New Arrivals
          {counts?.newArrivalProducts !== undefined &&
            counts.newArrivalProducts > 0 &&
            ` (${counts.newArrivalProducts})`}
        </button>
      </div>

      <div className={styles.adminCard}>
        <div className={styles.adminCardHeader}>
          <div className={styles.tabBar}>
            {tabs.map((tab) => {
              const count =
                tab.value === "pending" && counts
                  ? counts.pendingProducts
                  : null;
              return (
                <button
                  key={tab.value}
                  className={`${styles.tabBtn} ${activeTab === tab.value ? styles.activeTab : ""}`}
                  onClick={() => setActiveTab(tab.value)}
                  id={`tab-products-${tab.value}`}
                >
                  {tab.label}
                  {count !== null && count !== undefined && count > 0 && (
                    <span className={`${styles.tabCount} ${styles.pending}`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className={styles.searchBox} style={{ maxWidth: 280 }}>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
            >
              <path
                fillRule="evenodd"
                d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                clipRule="evenodd"
              />
            </svg>
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Search products..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              id="products-search"
            />
          </div>
        </div>

        {visibleSelectedIds.length > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 12,
              padding: "12px 20px",
              backgroundColor: "rgba(99, 109, 33, 0.08)",
              borderBottom: "1px solid #e8e2d0",
            }}
          >
            <span style={{ fontSize: 13.5, fontWeight: 700, color: "#282600" }}>
              {visibleSelectedIds.length} product
              {visibleSelectedIds.length === 1 ? "" : "s"} selected
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
                onClick={() => setSelectedIds(new Set())}
                disabled={isBulkDeleting}
              >
                Clear Selection
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnDanger} ${styles.btnSm}`}
                onClick={() => setShowBulkDeleteModal(true)}
                disabled={isBulkDeleting}
                id="bulk-delete-admin-products-btn"
                style={{ backgroundColor: "#dc2626", color: "#ffffff", borderColor: "#dc2626" }}
              >
                Delete Selected ({visibleSelectedIds.length})
              </button>
            </div>
          </div>
        )}

        <div className={styles.tableWrapper}>
          {status === "LoadingFirstPage" ? (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 16,
                padding: "20px 24px",
              }}
            >
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  style={{ display: "flex", gap: 16, alignItems: "center" }}
                >
                  <div
                    className={styles.skeleton}
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 8,
                      flexShrink: 0,
                    }}
                  />
                  <div
                    style={{
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div
                      className={styles.skeleton}
                      style={{ width: "35%", height: 14 }}
                    />
                    <div
                      className={styles.skeleton}
                      style={{ width: "15%", height: 10 }}
                    />
                  </div>
                  <div
                    className={styles.skeleton}
                    style={{ width: 100, height: 14 }}
                  />
                  <div
                    className={styles.skeleton}
                    style={{ width: 80, height: 14 }}
                  />
                  <div
                    className={styles.skeleton}
                    style={{ width: 60, height: 14 }}
                  />
                  <div
                    className={styles.skeleton}
                    style={{ width: 60, height: 20, borderRadius: 100 }}
                  />
                  <div
                    className={styles.skeleton}
                    style={{ width: 60, height: 20, borderRadius: 100 }}
                  />
                  <div
                    className={styles.skeleton}
                    style={{ width: 60, height: 20, borderRadius: 100 }}
                  />
                  <div
                    className={styles.skeleton}
                    style={{ width: 120, height: 32, borderRadius: 8 }}
                  />
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyStateIcon}>📦</div>
              <h3 className={styles.emptyStateTitle}>No products found</h3>
              <p className={styles.emptyStateText}>
                {search
                  ? "Try a different search term"
                  : "No products in this category yet"}
              </p>
            </div>
          ) : (
            <table className={styles.adminTable}>
              <thead>
                <tr>
                  <th style={{ width: 40, textAlign: "center" }}>
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={handleToggleSelectAll}
                      aria-label="Select all products"
                      style={{ width: 16, height: 16, cursor: "pointer", accentColor: "#636d21" }}
                    />
                  </th>
                  <th>Product</th>
                  <th>Store</th>
                  <th>Category</th>
                  <th>Price</th>
                  <th>Status</th>
                  <th>Featured</th>
                  <th>New Arrival</th>
                  <th>Sponsored</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((product) => (
                  <ProductRow
                    key={product._id}
                    product={product}
                    isSelected={selectedIds.has(product._id)}
                    onToggleSelect={handleToggleSelect}
                    actionLoading={actionLoading}
                    handleToggle={handleToggle}
                    handleApprove={handleApprove}
                    setRejectTarget={setRejectTarget}
                  />
                ))}
              </tbody>
            </table>
          )}
          {/* Infinite Scroll Trigger */}
          {status === "CanLoadMore" && (
            <div ref={loadMoreRef} style={{ height: 20, margin: "16px 0" }} />
          )}
          {status === "LoadingMore" && (
            <div
              style={{
                display: "flex",
                justifyContent: "center",
                padding: "16px",
                color: "#6b6540",
              }}
            >
              <div
                className={styles.skeleton}
                style={{ width: 120, height: 16, borderRadius: 4 }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
