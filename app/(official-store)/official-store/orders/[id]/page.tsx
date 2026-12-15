"use client";

import React from "react";
import { Id } from "@/convex/_generated/dataModel";
import BeembaiOrderDetailView from "@/app/components/beembai-store/BeembaiOrderDetailView";

export default function OfficialStoreOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = React.use(params);
  return (
    <BeembaiOrderDetailView
      orderId={id as Id<"orders">}
      basePath="/official-store"
    />
  );
}
