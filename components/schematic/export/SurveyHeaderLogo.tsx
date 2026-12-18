"use client";

import React from "react";
import { PLN_LOGO_DATA_URL } from "../../../lib/plnLogoDataUrl";

interface Props {
  customLogoUrl?: string;
  size?: number; // pixel size
}

/**
 * Logo resmi untuk kop atas Gambar Survei UP3 Kupang.
 * Menggunakan logo resmi PLN atau gambar custom upload pengguna.
 */
export default function SurveyHeaderLogo({ customLogoUrl, size = 110 }: Props) {
  return (
    <div
      style={{ width: size, height: size }}
      className="flex items-center justify-center bg-white p-1 overflow-hidden select-none"
    >
      <img
        src={customLogoUrl || PLN_LOGO_DATA_URL}
        alt={customLogoUrl ? "Custom Logo" : "Logo PLN"}
        className="w-full h-full object-contain"
        crossOrigin="anonymous"
      />
    </div>
  );
}
