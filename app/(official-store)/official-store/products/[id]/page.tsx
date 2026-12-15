"use client";

import React from "react";
import BeembaiProductDetailView from "@/app/components/beembai-store/BeembaiProductDetailView";

export default function OfficialStoreProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = React.use(params);
  return (
    <BeembaiProductDetailView productId={id} basePath="/official-store" />
  );
}
