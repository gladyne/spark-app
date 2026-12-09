"use client";

import { useState, useMemo, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import type { RabSummary } from "../../lib/rab/types";
import { exportRabToExcel, triggerExcelDownload } from "../../lib/rab/rabExcelExporter";
import { formatRupiah } from "../sidebar/RabSummaryPanel";

interface Props {
  open: boolean;
  onClose: () => void;
  rabSummary: RabSummary;
  projectName?: string;
}

export default function RabExportModal({
  open,
  onClose,
  rabSummary,
  projectName = "SPARK_RAB_KUPANG",
}: Props) {
  const [mounted, setMounted] = useState(false);
  const [selectedTab, setSelectedTab] = useState<"all" | "jtm" | "gardu" | "jtr" | "bongkar" | "perbaikan" | "warnings">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportSuccess, setExportSuccess] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const filteredItems = useMemo(() => {
    const sourceItems =
      selectedTab === "bongkar"
        ? rabSummary.bongkarItems || []
        : selectedTab === "perbaikan"
        ? rabSummary.perbaikanItems || []
        : rabSummary.items;

    return sourceItems.filter(item => {
      // Tab filter
      if (selectedTab === "jtm" && item.volJtm <= 0) return false;
      if (selectedTab === "gardu" && item.volGardu <= 0) return false;
      if (selectedTab === "jtr" && item.volJtr <= 0) return false;

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchDesc = item.description.toLowerCase().includes(q);
        const matchRow = item.row.toString().includes(q);
        const matchSub = item.subsection?.toLowerCase().includes(q);
        return matchDesc || matchRow || matchSub;
      }
      return true;
    });
  }, [rabSummary.items, rabSummary.bongkarItems, rabSummary.perbaikanItems, selectedTab, searchQuery]);

  if (!open || !mounted) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      console.log("[RabExportModal] File template dipilih:", file.name, file.size, "bytes");
      setUploadedFile(file);
      setExportError(null);
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    setExportError(null);
    setExportSuccess(false);

    try {
      const buffer = uploadedFile ? await uploadedFile.arrayBuffer() : null;
      console.log(
        "[RabExportModal] Memulai ekspor:",
        uploadedFile ? `custom template (${uploadedFile.name})` : "template bawaan KHS 2026 UP3 Kupang"
      );

      const timestamp = new Date().toISOString().slice(0, 10);
      const safeFilePart = (projectName.trim() || "SPARK_RAB_KUPANG")
        .replace(/[\\/:*?"<>|]+/g, "_")
        .replace(/\s+/g, "_");
      const filename = `RAB_PLN_UP3_Kupang_${safeFilePart}_${timestamp}.xlsx`;

      const excelBlob = await exportRabToExcel(buffer, rabSummary, projectName);
      triggerExcelDownload(excelBlob, filename);
      setExportSuccess(true);
      setTimeout(() => setExportSuccess(false), 5000);
    } catch (err: unknown) {
      console.error("[RabExportModal] Export error:", err);
      setExportError(err instanceof Error ? err.message : "Gagal melakukan ekspor Excel.");
    } finally {
      setIsExporting(false);
    }
  };

  const modalContent = (
    <div className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-4 md:p-6 overflow-hidden">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-md transition-opacity" onClick={onClose} />

      {/* Modal Container */}
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200/80 animate-in fade-in zoom-in-95 duration-200 z-10">

        {/* ─── Header ─── */}
        <div className="relative overflow-hidden bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 px-6 py-5 flex-shrink-0 text-white">
          <div className="absolute top-0 right-0 w-80 h-80 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
          <div className="relative flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shadow-inner">
                <span className="text-2xl">📊</span>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg sm:text-xl font-black tracking-tight text-white">
                    Ekspor RAB UP3 Kupang
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/25 text-emerald-300 border border-emerald-400/30 uppercase tracking-wide">
                    KHS 2026
                  </span>
                </div>
                <p className="text-xs text-emerald-200/80 font-medium mt-0.5 truncate max-w-2xl" title={projectName}>
                  Nama Pekerjaan: <strong className="text-white">{projectName}</strong> · KHS 2026 UP3 Kupang
                </p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors flex-shrink-0"
              title="Tutup"
            >
              ✕
            </button>
          </div>

          {/* Metric Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-5">
            <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-3 border border-white/10">
              <span className="text-[10px] uppercase tracking-wider text-emerald-200/90 font-bold block">
                Estimasi Total ({rabSummary.items.length} baris)
              </span>
              <div className="flex items-baseline gap-1.5 mt-1">
                <span className="text-base sm:text-lg font-black text-white truncate" title={formatRupiah(rabSummary.grandTotal)}>
                  {formatRupiah(rabSummary.grandTotal)}
                </span>
              </div>
            </div>

            <div className="bg-blue-500/15 backdrop-blur-sm rounded-2xl p-3 border border-blue-400/20">
              <span className="text-[10px] uppercase tracking-wider text-blue-200 font-bold block">
                JTM (Kolom F · {rabSummary.totalJtmItems} item)
              </span>
              <div className="flex items-baseline gap-1.5 mt-1">
                <span className="text-sm sm:text-base font-black text-blue-100 truncate" title={formatRupiah(rabSummary.subtotalJtm)}>
                  {formatRupiah(rabSummary.subtotalJtm)}
                </span>
              </div>
            </div>

            <div className="bg-purple-500/15 backdrop-blur-sm rounded-2xl p-3 border border-purple-400/20">
              <span className="text-[10px] uppercase tracking-wider text-purple-200 font-bold block">
                Gardu (Kolom G · {rabSummary.totalGarduItems} item)
              </span>
              <div className="flex items-baseline gap-1.5 mt-1">
                <span className="text-sm sm:text-base font-black text-purple-100 truncate" title={formatRupiah(rabSummary.subtotalGardu)}>
                  {formatRupiah(rabSummary.subtotalGardu)}
                </span>
              </div>
            </div>

            <div className="bg-amber-500/15 backdrop-blur-sm rounded-2xl p-3 border border-amber-400/20">
              <span className="text-[10px] uppercase tracking-wider text-amber-200 font-bold block">
                JTR (Kolom H · {rabSummary.totalJtrItems} item)
              </span>
              <div className="flex items-baseline gap-1.5 mt-1">
                <span className="text-sm sm:text-base font-black text-amber-100 truncate" title={formatRupiah(rabSummary.subtotalJtr)}>
                  {formatRupiah(rabSummary.subtotalJtr)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* ─── Transparency Notice Banner ─── */}
        <div className="bg-emerald-50/90 border-b border-emerald-200/80 px-6 py-2.5 flex items-center justify-between text-xs text-emerald-950 gap-3">
          <div className="flex items-center gap-2">
            <span className="text-base flex-shrink-0">✅</span>
            <span>
              <strong>Dasar KHS 2026 Terintegrasi:</strong> Volume <strong>F (JTM)</strong>, <strong>G (Gardu)</strong>, &amp; <strong>H (JTR)</strong> diekspor langsung ke template resmi 15 sheet UP3 Kupang; Section B/C/REKAP &amp; PPN 12% dihitung otomatis oleh rumus Excel.
            </span>
          </div>
          {rabSummary.warnings.length > 0 && (
            <button
              onClick={() => setSelectedTab("warnings")}
              className="text-[11px] font-bold text-amber-800 bg-amber-200/80 hover:bg-amber-300 px-2.5 py-1 rounded-lg transition whitespace-nowrap flex-shrink-0"
            >
              ⚠️ {rabSummary.warnings.length} Catatan Validasi
            </button>
          )}
        </div>

        {/* ─── Main Content / Preview Table Area ─── */}
        <div className="flex-1 overflow-hidden flex flex-col p-6 gap-4 min-h-0">

          {/* Search & Filter Tabs */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 flex-shrink-0">
            {/* Tabs */}
            <div className="flex items-center bg-slate-100 p-1 rounded-2xl border border-slate-200/80 text-xs font-bold text-slate-600">
              <button
                onClick={() => setSelectedTab("all")}
                className={`px-3 py-1.5 rounded-xl transition ${selectedTab === "all" ? "bg-white text-emerald-800 shadow-sm" : "hover:text-slate-900"}`}
              >
                Semua Terisi ({rabSummary.items.length})
              </button>
              <button
                onClick={() => setSelectedTab("jtm")}
                className={`px-3 py-1.5 rounded-xl transition ${selectedTab === "jtm" ? "bg-white text-blue-700 shadow-sm" : "hover:text-slate-900"}`}
              >
                JTM (F) ({rabSummary.totalJtmItems})
              </button>
              <button
                onClick={() => setSelectedTab("gardu")}
                className={`px-3 py-1.5 rounded-xl transition ${selectedTab === "gardu" ? "bg-white text-purple-700 shadow-sm" : "hover:text-slate-900"}`}
              >
                Gardu (G) ({rabSummary.totalGarduItems})
              </button>
              <button
                onClick={() => setSelectedTab("jtr")}
                className={`px-3 py-1.5 rounded-xl transition ${selectedTab === "jtr" ? "bg-white text-amber-700 shadow-sm" : "hover:text-slate-900"}`}
              >
                JTR (H) ({rabSummary.totalJtrItems})
              </button>
              {(rabSummary.bongkarItems?.length || 0) > 0 && (
                <button
                  onClick={() => setSelectedTab("bongkar")}
                  className={`px-3 py-1.5 rounded-xl transition ${selectedTab === "bongkar" ? "bg-white text-rose-700 shadow-sm" : "hover:text-rose-700"}`}
                >
                  Bongkar ({rabSummary.bongkarItems!.length})
                </button>
              )}
              {(rabSummary.perbaikanItems?.length || 0) > 0 && (
                <button
                  onClick={() => setSelectedTab("perbaikan")}
                  className={`px-3 py-1.5 rounded-xl transition ${selectedTab === "perbaikan" ? "bg-white text-sky-700 shadow-sm" : "hover:text-sky-700"}`}
                >
                  Perbaikan ({rabSummary.perbaikanItems!.length})
                </button>
              )}
              {rabSummary.warnings.length > 0 && (
                <button
                  onClick={() => setSelectedTab("warnings")}
                  className={`px-3 py-1.5 rounded-xl transition ${selectedTab === "warnings" ? "bg-red-50 text-red-700 shadow-sm" : "hover:text-red-700"}`}
                >
                  ⚠️ Validasi ({rabSummary.warnings.length})
                </button>
              )}
            </div>

            {/* Search Input */}
            <div className="relative flex-1 max-w-xs">
              <input
                type="text"
                placeholder="Cari uraian / baris Excel..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-emerald-400 focus:bg-white transition"
              />
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs">🔍</span>
            </div>
          </div>

          {/* Tab Content: Warnings List */}
          {selectedTab === "warnings" ? (
            <div className="flex-1 overflow-y-auto rounded-2xl border border-amber-200 bg-amber-50/50 p-4 space-y-2.5">
              <h3 className="text-xs font-black text-amber-900 uppercase tracking-wider">
                Catatan &amp; Peringatan Validasi Aset
              </h3>
              {rabSummary.warnings.map(w => (
                <div key={w.id} className="bg-white rounded-xl p-3 border border-amber-200/80 shadow-sm text-xs flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">
                      {w.assetType} {w.layerLabel ? `· ${w.layerLabel}` : ""}
                    </span>
                  </div>
                  <p className="text-slate-700 mt-1">{w.message}</p>
                  {w.recommendation && (
                    <p className="text-[11px] text-emerald-700 font-medium">💡 Saran: {w.recommendation}</p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            /* Table of Mapped Items */
            <div className="flex-1 overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-inner">
              {filteredItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-slate-400">
                  <span className="text-4xl mb-2">📋</span>
                  <p className="text-sm font-semibold">Tidak ada item yang sesuai filter</p>
                  <p className="text-xs mt-1">Pastikan sudah ada tiang atau konduktor yang digambar di peta</p>
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 z-10 text-[11px] font-black uppercase text-slate-500 tracking-wider">
                    <tr>
                      <th className="py-2.5 px-3 w-16 text-center">Row</th>
                      <th className="py-2.5 px-3">Uraian Material / Pekerjaan</th>
                      <th className="py-2.5 px-2 w-16 text-center">Satuan</th>
                      <th className="py-2.5 px-3 w-20 text-right text-blue-700 bg-blue-50/50">JTM (F)</th>
                      <th className="py-2.5 px-3 w-20 text-right text-purple-700 bg-purple-50/50">Gardu (G)</th>
                      <th className="py-2.5 px-3 w-20 text-right text-amber-700 bg-amber-50/50">JTR (H)</th>
                      <th className="py-2.5 px-3 w-32 text-right text-emerald-800 bg-emerald-50/50">Jumlah (Rp)</th>
                      <th className="py-2.5 px-3">Sumber Geometri</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredItems.map(item => (
                      <tr key={item.row} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2 px-3 text-center font-mono font-bold text-slate-500 bg-slate-50/40">
                          {item.row}
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-800">
                          <div>{item.description}</div>
                          {item.subsection && (
                            <span className="text-[10px] font-medium text-slate-400 block mt-0.5">
                              {item.subsection}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-center text-slate-500 font-medium">
                          {item.satuan}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-blue-700 bg-blue-50/30">
                          {item.volJtm > 0 ? item.volJtm.toLocaleString("id-ID") : "—"}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-purple-700 bg-purple-50/30">
                          {item.volGardu > 0 ? item.volGardu.toLocaleString("id-ID") : "—"}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-amber-700 bg-amber-50/30">
                          {item.volJtr > 0 ? item.volJtr.toLocaleString("id-ID") : "—"}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800 bg-emerald-50/30">
                          {item.jumlahHarga !== null ? formatRupiah(item.jumlahHarga) : "—"}
                        </td>
                        <td className="py-2 px-3 text-[11px] text-slate-500 max-w-xs truncate" title={item.details.join("; ")}>
                          {item.details.slice(0, 2).join(", ")}
                          {item.details.length > 2 ? ` (+${item.details.length - 2} lagi)` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

        </div>

        {/* ─── Footer: Template File & Export Action ─── */}
        <div className="bg-slate-50 border-t border-slate-200/80 px-6 py-4 flex flex-col gap-3.5 flex-shrink-0">

          {/* Dedicated Error Alert if any */}
          {exportError && (
            <div className="w-full bg-red-50 border border-red-200/80 rounded-2xl px-4 py-3 flex items-start justify-between gap-3 text-xs text-red-800 shadow-sm animate-in fade-in duration-150">
              <div className="flex items-start gap-2.5">
                <span className="text-base flex-shrink-0 mt-0.5">⚠️</span>
                <div className="leading-relaxed">
                  <span className="font-extrabold text-red-900 block mb-0.5">Gagal Memproses Ekspor:</span>
                  <span>{exportError}</span>
                </div>
              </div>
              <button
                onClick={() => setExportError(null)}
                className="text-red-400 hover:text-red-700 font-bold p-1 transition-colors flex-shrink-0"
                title="Tutup pesan error"
              >
                ✕
              </button>
            </div>
          )}

          {/* Success Banner if any */}
          {exportSuccess && (
            <div className="w-full bg-emerald-50 border border-emerald-300 rounded-2xl px-4 py-2.5 flex items-center gap-2.5 text-xs text-emerald-800 shadow-sm font-semibold animate-in fade-in duration-150">
              <span className="text-base flex-shrink-0">🎉</span>
              <span>File Excel berhasil diperbarui dan diunduh ke komputer Anda!</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
            {/* Template Selection (Opsional — Template KHS 2026 sudah terpasang otomatis) */}
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="file"
                ref={fileInputRef}
                onClick={(e) => { (e.target as HTMLInputElement).value = ''; }}
                onChange={handleFileChange}
                accept=".xlsx,.xls"
                className="hidden"
              />

              {uploadedFile ? (
                <>
                  <div className="flex items-center gap-1.5 text-xs text-emerald-800 font-semibold bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-300">
                    <span>✓</span>
                    <span className="truncate max-w-[200px] sm:max-w-[260px]" title={uploadedFile.name}>
                      Custom: {uploadedFile.name}
                    </span>
                    <span className="text-[10px] text-emerald-600">
                      ({Math.round(uploadedFile.size / 1024)} KB)
                    </span>
                    <button
                      onClick={() => { setUploadedFile(null); setExportError(null); }}
                      className="text-slate-400 hover:text-red-500 ml-1 font-bold"
                      title="Kembali ke template bawaan KHS 2026"
                    >
                      ✕
                    </button>
                  </div>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl text-[11px] font-bold border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                  >
                    Ganti File
                  </button>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1.5 text-xs text-emerald-800 font-bold bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-300">
                    <span>📊</span>
                    <span>Template KHS 2026 UP3 Kupang Siap (Tanpa Upload)</span>
                  </div>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl text-[11px] font-semibold border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                    title="Opsional: gunakan file template .xlsx khusus lainnya"
                  >
                    Pakai Template Custom...
                  </button>
                </>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2.5 flex-shrink-0">
              <button
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200 transition cursor-pointer"
              >
                Batal
              </button>

              <button
                onClick={handleExport}
                disabled={isExporting || rabSummary.items.length === 0}
                title={rabSummary.items.length === 0 ? "Belum ada item RAB untuk diekspor" : "Ekspor langsung ke Template RAB KHS 2026 UP3 Kupang"}
                className={`px-5 py-2.5 rounded-xl text-xs font-bold text-white flex items-center gap-2 transition shadow-lg ${
                  isExporting || rabSummary.items.length === 0
                    ? "bg-slate-300 cursor-not-allowed shadow-none"
                    : "bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 shadow-emerald-600/30 hover:shadow-emerald-600/50 hover:-translate-y-0.5 active:translate-y-0 cursor-pointer"
                }`}
              >
                {isExporting ? (
                  <>
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    <span>Menyusun Excel...</span>
                  </>
                ) : (
                  <>
                    <span>📥</span>
                    <span>Ekspor Excel RAB</span>
                  </>
                )}
              </button>
            </div>
          </div>

        </div>

      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
