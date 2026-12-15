"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function OfficialStoreGuard({
  children,
}: {
  children: React.ReactNode;
}) {
  const viewer = useQuery(api.users.viewer);
  const router = useRouter();

  const hasAccess = Boolean(
    viewer && !viewer.isBanned && (viewer.isBeembaiManager || viewer.isAdmin),
  );

  useEffect(() => {
    if (viewer === null) {
      router.replace("/login?redirectTo=/official-store");
      return;
    }
    if (viewer !== undefined && !hasAccess) {
      router.replace("/");
    }
  }, [viewer, hasAccess, router]);

  if (viewer === undefined) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#1a1900",
        }}
      >
        <div style={{ display: "flex", gap: "8px" }}>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                background: "#c8b840",
                animation: "pulse 1.4s ease-in-out infinite",
                animationDelay: `${i * 0.2}s`,
              }}
            />
          ))}
        </div>
        <style>{`@keyframes pulse { 0%,80%,100%{opacity:.2;transform:scale(.85)}40%{opacity:1;transform:scale(1.15)} }`}</style>
      </div>
    );
  }

  if (!hasAccess) return null;

  return <>{children}</>;
}
