"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  buildGisDataset,
  exportProjectGis,
  type GisExportFormat,
  type GisExportInput,
} from "../../lib/exportGis";

interface GisExportModalProps {
  open: boolean;
  onClose: () => void;
  projectTitle: string;
  hasActiveDraft: boolean;
  buildInput: (options: {
    includeActiveDraft: boolean;
    includeNotesAndAnnotations: boolean;
  }) => GisExportInput;
}

interface FormatOption {
  format: GisExportFormat;
  title: string;
  extension: string;
  badge: string;
  badgeTone: string;
  accentBg: string;
  accentBorder: string;
  description: string;
  icon: string;
}

const FORMAT_OPTIONS: readonly FormatOption[] = [
  {
    format: "kml",
    title: "KML",
    extension: ".kml",
    badge: "Google Earth & Maps",
    badgeTone: "bg-sky-100 text-sky-800 border-sky-200",
    accentBg: "hover:border-sky-400 hover:bg-sky-50/60",
    accentBorder: "border-slate-200",
    description: "File XML langsung buka di Google Earth, Google My Maps, atau QGIS dengan gaya warna PLN & tabel atribut.",
    icon: "🌏",
  },
  {
    format: "kmz",
    title: "KMZ",
    extension: ".kmz",
    badge: "Arsip Terkompresi",
    badgeTone: "bg-indigo-100 text-indigo-800 border-indigo-200",
    accentBg: "hover:border-indigo-400 hover:bg-indigo-50/60",
    accentBorder: "border-slate-200",
    description: "Versi terkompresi dari KML (doc.kml) berukuran lebih kecil dan praktis dibagikan lewat WhatsApp / email.",
    icon: "📦",
  },
  {
    format: "geojson",
    title: "GeoJSON",
    extension: ".geojson",
    badge: "Web GIS & QGIS",
    badgeTone: "bg-emerald-100 text-emerald-800 border-emerald-200",
    accentBg: "hover:border-emerald-400 hover:bg-emerald-50/60",
    accentBorder: "border-slate-200",
    description: "Standar terbuka RFC 7946 (WGS 84 / EPSG:4326) dengan seluruh properti teknik tiang, kabel, dan konstruksi.",
    icon: "🧭",
  },
  {
    format: "shapefile",
    title: "Shapefile GIS",
    extension: ".zip",
    badge: "ArcGIS & QGIS",
    badgeTone: "bg-amber-100 text-amber-800 border-amber-200",
    accentBg: "hover:border-amber-400 hover:bg-amber-50/60",
    accentBorder: "border-slate-200",
    description: "Paket ZIP berisi file .shp, .shx, .dbf, dan .prj (WGS 84) terpisah rapi per layer (Jalur, Tiang, Gardu, APP).",
    icon: "🗺️",
  },
];

export default function GisExportModal({
  open,
  onClose,
  projectTitle,
  hasActiveDraft,
  buildInput,
}: GisExportModalProps) {
  const [includeActiveDraft, setIncludeActiveDraft] = useState(true);
  const [includeNotesAndAnnotations, setIncludeNotesAndAnnotations] = useState(true);
  const [activeFormat, setActiveFormat] = useState<GisExportFormat | null>(null);
  const [lastExported, setLastExported] = useState<{
    format: GisExportFormat;
    totalFeatures: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !activeFormat) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, activeFormat, onClose]);

  const gisInput = useMemo(
    () =>
      open
        ? buildInput({
            includeActiveDraft: hasActiveDraft ? includeActiveDraft : false,
            includeNotesAndAnnotations,
          })
        : null,
    [open, buildInput, hasActiveDraft, includeActiveDraft, includeNotesAndAnnotations]
  );

  const dataset = useMemo(
    () => (gisInput ? buildGisDataset(gisInput) : null),
    [gisInput]
  );

  if (!open || typeof document === "undefined") {
    return null;
  }

  const lineCount = dataset?.lines.length ?? 0;
  const poleCount = dataset?.poles.length ?? 0;
  const garduCount = dataset?.gardus.length ?? 0;
  const boxAppCount = dataset?.boxApps.length ?? 0;
  const extraCount =
    (dataset?.notes.length ?? 0) +
    (dataset?.annotationLines.length ?? 0) +
    (dataset?.annotationPolygons.length ?? 0);
  const totalCount = lineCount + poleCount + garduCount + boxAppCount + extraCount;

  const statPills = [
    { label: "Jalur Kabel", count: lineCount, tone: "bg-sky-50 text-sky-800 border-sky-200" },
    { label: "Titik Tiang", count: poleCount, tone: "bg-slate-100 text-slate-800 border-slate-200" },
    { label: "Gardu", count: garduCount, tone: "bg-amber-50 text-amber-800 border-amber-200" },
    { label: "Box APP", count: boxAppCount, tone: "bg-emerald-50 text-emerald-800 border-emerald-200" },
    { label: "Catatan/Area", count: extraCount, tone: "bg-purple-50 text-purple-800 border-purple-200" },
  ];

  const handleExport = async (format: GisExportFormat) => {
    if (!gisInput || totalCount === 0 || activeFormat) return;
    setActiveFormat(format);
    setErrorMessage(null);
    try {
      const exported = await exportProjectGis(gisInput, format);
      const totalFeatures =
        exported.lines.length +
        exported.poles.length +
        exported.gardus.length +
        exported.boxApps.length +
        exported.notes.length +
        exported.annotationLines.length +
        exported.annotationPolygons.length;
      setLastExported({ format, totalFeatures });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Gagal mengekspor file GIS.");
    } finally {
      setActiveFormat(null);
    }
  };

  const handleBackdropClick = () => {
    if (!activeFormat) {
      onClose();
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby="gis-export-modal-title"
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0B2A4A] via-[#0F3D66] to-[#0E7490] px-6 py-4 text-white flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xl" aria-hidden="true">🌍</span>
              <h2 id="gis-export-modal-title" className="text-lg font-extrabold tracking-tight">
                Export Data GIS &amp; KML
              </h2>
            </div>
            <p className="text-xs text-sky-100/90 mt-1 truncate">
              Project: <span className="font-semibold text-white">{projectTitle}</span> • Sistem Koordinat WGS 84 (EPSG:4326)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(activeFormat)}
            className="rounded-lg p-1.5 text-white/80 hover:text-white hover:bg-white/15 transition-colors cursor-pointer disabled:opacity-40"
            aria-label="Tutup modal export GIS"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Asset Preview Counts */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Ringkasan Fitur Peta Siap Export
              </span>
              <span className="text-xs font-bold text-teal-700 bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-full">
                {totalCount} Fitur Geospasial
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {statPills.map((item) => (
                <div
                  key={item.label}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${item.tone}`}
                >
                  <span>{item.label}:</span>
                  <span className="font-extrabold">{item.count}</span>
                </div>
              ))}
            </div>

            {/* Filter Toggles */}
            <div className="pt-2 border-t border-slate-200/80 flex flex-wrap gap-x-5 gap-y-2">
              {hasActiveDraft && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeActiveDraft}
                    onChange={(e) => setIncludeActiveDraft(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span>Sertakan Draft Aktif di Peta</span>
                </label>
              )}
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeNotesAndAnnotations}
                  onChange={(e) => setIncludeNotesAndAnnotations(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span>Sertakan Catatan &amp; Simbol Anotasi Peta</span>
              </label>
            </div>
          </div>

          {totalCount === 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 font-medium">
              Belum ada fitur peta yang dipilih untuk diekspor. Aktifkan opsi di atas atau gambar jalur/aset pada mode peta terlebih dahulu.
            </div>
          )}

          {errorMessage && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 font-medium">
              {errorMessage}
            </div>
          )}

          {lastExported && !errorMessage && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 font-medium flex items-center justify-between gap-2">
              <span>
                Berhasil mengunduh file <span className="font-bold uppercase">{lastExported.format}</span> ({lastExported.totalFeatures} fitur).
              </span>
              <span className="text-emerald-700 font-bold">Siap dibuka</span>
            </div>
          )}

          {/* Format Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {FORMAT_OPTIONS.map((opt) => {
              const isBusy = activeFormat === opt.format;
              const disabled = totalCount === 0 || Boolean(activeFormat);
              return (
                <button
                  key={opt.format}
                  type="button"
                  onClick={() => handleExport(opt.format)}
                  disabled={disabled}
                  className={`text-left rounded-xl border p-3.5 transition-all flex flex-col justify-between gap-3 ${opt.accentBorder} ${
                    disabled
                      ? "bg-slate-50 opacity-60 cursor-not-allowed"
                      : `bg-white ${opt.accentBg} shadow-xs hover:shadow-sm cursor-pointer`
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xl leading-none" aria-hidden="true">
                          {opt.icon}
                        </span>
                        <div>
                          <div className="text-sm font-extrabold text-slate-900 leading-tight">
                            {opt.title}{" "}
                            <span className="text-xs font-semibold text-slate-500">
                              ({opt.extension})
                            </span>
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${opt.badgeTone}`}
                      >
                        {opt.badge}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {opt.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs font-bold text-teal-700">
                    <span>{isBusy ? "Menyiapkan file..." : `Unduh ${opt.extension}`}</span>
                    <span aria-hidden="true">{isBusy ? "⏳" : "⬇️"}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <p className="text-[11px] text-slate-500">
            Tip: File KML/KMZ dapat langsung dibuka di Google Earth atau diimpor kembali ke SPARK.
          </p>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(activeFormat)}
            className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
