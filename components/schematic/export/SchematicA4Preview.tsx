"use client";

import React, { useMemo } from "react";
import type { SchematicData, SurveyFormData } from "../../../types/schematic";
import {
  buildSceneFromSchematicData,
  renderVectorSceneToSvgString,
  type VectorKopMeta,
} from "../../../lib/vectorSchematicPdf";

interface SchematicA4PreviewProps {
  schematic: SchematicData;
  surveyData?: SurveyFormData;
  kopOverrides?: Partial<VectorKopMeta>;
  className?: string;
}

/**
 * Preview Skematik Vektor A4 Landscape Standar PLN.
 * Menggambar Kop, Tabel Simbol/Uraian/Vol/Sat, jalur tiang & belokan, ukuran gawang,
 * serta kode konstruksi dengan layout identik 1:1 terhadap hasil export PDF/PNG.
 */
export default function SchematicA4Preview({
  schematic,
  surveyData,
  kopOverrides,
  className = "",
}: SchematicA4PreviewProps) {
  const svgDataUri = useMemo(() => {
    const scene = buildSceneFromSchematicData(schematic, surveyData, kopOverrides);
    const svgString = renderVectorSceneToSvgString(scene);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
  }, [schematic, surveyData, kopOverrides]);

  return (
    <div
      className={`w-full aspect-[297/210] bg-white rounded-sm shadow-2xl border border-slate-300 overflow-hidden select-none ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={svgDataUri}
        alt="Preview Skematik Vektor A4 Standar PLN"
        className="w-full h-full object-contain block"
      />
    </div>
  );
}
