"use client";

import React, { useMemo } from "react";

interface SchematicA4PreviewProps {
  /** String SVG satu halaman A4 (hasil buildSchematicA4PreviewPages). */
  svgString: string;
  pageLabel?: string;
  className?: string;
}

/**
 * Preview Skematik Vektor A4 Landscape Standar PLN.
 * Halaman 1 = gambar skematik + Kop; halaman 2 dst = lampiran List Material,
 * dirender dari kode vektor yang sama dengan hasil export PDF/PNG (identik 1:1).
 */
export default function SchematicA4Preview({ svgString, pageLabel, className = "" }: SchematicA4PreviewProps) {
  const svgDataUri = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`,
    [svgString]
  );

  return (
    <div
      className={`w-full aspect-[297/210] bg-white rounded-sm shadow-2xl border border-slate-300 overflow-hidden select-none ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={svgDataUri}
        alt={pageLabel ? `Preview Skematik A4 — ${pageLabel}` : "Preview Skematik Vektor A4 Standar PLN"}
        className="w-full h-full object-contain block"
      />
    </div>
  );
}
