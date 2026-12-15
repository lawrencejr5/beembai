"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useAuthActions } from "@convex-dev/auth/react";
import styles from "@/app/(admin)/admin/admin.module.css";
import OfficialStoreGuard from "./OfficialStoreGuard";

const storeNavItems = [
  {
    section: "Official Store",
    links: [
      {
        href: "/official-store",
        label: "Overview",
        icon: "🏪",
        exact: true as const,
      },
      {
        href: "/official-store/orders",
        label: "Orders",
        icon: "🛒",
        exact: false as const,
      },
      {
        href: "/official-store/products",
        label: "Products",
        icon: "🛍️",
        exact: false as const,
      },
      {
        href: "/official-store/settings",
        label: "Store Settings",
        icon: "⚙️",
        exact: false as const,
      },
    ],
  },
];

function OfficialStoreShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const viewer = useQuery(api.users.viewer);
  const analytics = useQuery(api.beembaiStore.getBeembaiStoreAnalytics);
  const ensureStore = useMutation(api.beembaiStore.ensureBeembaiStore);
  const { signOut } = useAuthActions();

  const [isCollapsed, setIsCollapsed] = useState(
    () =>
      typeof window !== "undefined" &&
      localStorage.getItem("official-store-sidebar-collapsed") === "true",
  );
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && window.innerWidth <= 768,
  );

  useEffect(() => {
    void ensureStore();
  }, [ensureStore]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const toggleCollapse = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("official-store-sidebar-collapsed", String(next));
      return next;
    });
  };

  const isActive = (href: string, exact?: boolean) => {
    if (exact) return pathname === href;
    return pathname.startsWith(href);
  };

  const handleSignOut = async () => {
    await signOut();
    router.push("/login");
  };

  const getInitials = (name?: string | null) => {
    if (!name) return "M";
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  const newOrdersBadge =
    analytics && analytics.newBeembaiOrdersCount > 0
      ? analytics.newBeembaiOrdersCount
      : null;

  return (
    <div
      className={`${styles.adminRoot} ${isCollapsed ? styles.collapsed : ""} ${
        isMobileOpen ? styles.mobileOpen : ""
      }`}
    >
      {/* Mobile Top Bar */}
      <div className={styles.mobileTopBar}>
        <button
          className={styles.menuToggleBtn}
          onClick={() => setIsMobileOpen(true)}
          id="official-store-mobile-menu-toggle"
          title="Open Menu"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ width: 20, height: 20 }}
          >
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="6" x2="21" y2="6" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>
        <span className={styles.mobileBrand}>Beembai Official Store</span>
      </div>

      {/* Backdrop Overlay */}
      <div
        className={styles.backdrop}
        onClick={() => setIsMobileOpen(false)}
      />

      {/* Store Manager Sidebar */}
      <aside className={styles.sidebar}>
        <div className={styles.sidebarLogo}>
          <div className={styles.sidebarLogoMark}>B</div>
          <div className={styles.sidebarLogoText}>
            <span className={styles.sidebarBrand}>Beembai</span>
            <span className={styles.sidebarSubBrand}>Official Store</span>
          </div>
          <button
            onClick={isMobile ? () => setIsMobileOpen(false) : toggleCollapse}
            className={styles.collapseToggleBtn}
            title={
              isMobile
                ? "Close Menu"
                : isCollapsed
                  ? "Expand Sidebar"
                  : "Collapse Sidebar"
            }
          >
            {isMobile ? (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                  transform: isCollapsed ? "rotate(180deg)" : "none",
                  transition: "transform 0.3s ease",
                }}
              >
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <line x1="9" y1="3" x2="9" y2="21" />
                <path d="M16 15l-3-3 3-3" />
              </svg>
            )}
          </button>
        </div>

        <nav className={styles.sidebarNav}>
          {storeNavItems.map((group) => (
            <div key={group.section}>
              <div className={styles.sidebarSection}>{group.section}</div>
              {group.links.map((link) => {
                const badge =
                  link.href === "/official-store/orders"
                    ? newOrdersBadge
                    : null;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`${styles.sidebarLink} ${isActive(link.href, link.exact) ? styles.active : ""}`}
                    title={isCollapsed ? link.label : undefined}
                    onClick={() => {
                      if (isMobile) setIsMobileOpen(false);
                    }}
                  >
                    <span className={styles.sidebarLinkIcon}>{link.icon}</span>
                    <span className={styles.sidebarLinkText}>{link.label}</span>
                    {badge !== null && (
                      <span
                        className={`${styles.sidebarBadge} ${styles.pending}`}
                      >
                        {badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
          <div className={styles.sidebarDivider} />
          <Link
            href="/"
            className={styles.sidebarLink}
            title={isCollapsed ? "Back to Storefront" : undefined}
            onClick={() => {
              if (isMobile) setIsMobileOpen(false);
            }}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className={styles.sidebarLinkIcon}>🌍</span>
            <span className={styles.sidebarLinkText}>Back to Storefront</span>
          </Link>
        </nav>

        <div className={styles.sidebarFooter}>
          <div className={styles.sidebarUser}>
            <div className={styles.sidebarAvatar}>
              {viewer?.image ? (
                <img
                  src={viewer.image}
                  alt=""
                  style={{
                    width: "100%",
                    height: "100%",
                    borderRadius: "50%",
                    objectFit: "cover",
                  }}
                />
              ) : (
                getInitials(viewer?.name)
              )}
            </div>
            <div className={styles.sidebarUserInfo}>
              <span className={styles.sidebarUserName}>
                {viewer?.name ?? "Store Manager"}
              </span>
              <span className={styles.sidebarUserRole}>
                {viewer?.isAdmin ? "Administrator" : "Store Manager"}
              </span>
            </div>
          </div>
          <button
            className={styles.signOutBtn}
            onClick={handleSignOut}
            id="official-store-sign-out"
            title={isCollapsed ? "Sign out" : undefined}
          >
            <span>🚪</span>
            <span className={styles.signOutText}> Sign out</span>
          </button>
        </div>
      </aside>

      <div className={styles.adminMain}>{children}</div>
    </div>
  );
}

export default function OfficialStoreLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <OfficialStoreGuard>
      <OfficialStoreShell>{children}</OfficialStoreShell>
    </OfficialStoreGuard>
  );
}
