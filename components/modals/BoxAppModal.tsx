"use client";

import type { BoxAppConfig, BoxAppJenisPengukuran } from "../../types/spark";
import {
  BOX_APP_JENIS_OPTIONS,
  getDefaultKvaForBoxAppJenis,
  inferBoxAppJenisFromKva,
  resolveBoxAppRangkaRow,
  resolveBoxAppRow,
} from "../../lib/rab/specialWorkRab";
import { RAB_CATALOG_BY_ROW } from "../../lib/rab/rabCatalogData";

interface Props {
  title?: string;
  targetLabel?: string;
  poleMaterial?: string;
  poleTinggi?: number;
  poleKekuatan?: number;
  allowTembokOnly?: boolean;
  hasExisting?: boolean;
  tempBoxApp: BoxAppConfig;
  setTempBoxApp: (cfg: BoxAppConfig) => void;
  onSave: () => void;
  onRemove?: () => void;
  onClose: () => void;
}

const formatRp = (val: number) => `Rp ${Math.round(val).toLocaleString("id-ID")}`;

export default function BoxAppModal({
  title = "Setup Box APP (kWh Meter)",
  targetLabel,
  poleMaterial = "Beton",
  poleTinggi = 9,
  poleKekuatan = 200,
  allowTembokOnly = false,
  hasExisting = false,
  tempBoxApp,
  setTempBoxApp,
  onSave,
  onRemove,
  onClose,
}: Props) {
  const activeJenis: BoxAppJenisPengukuran =
    tempBoxApp.jenisPengukuran || inferBoxAppJenisFromKva(tempBoxApp.kva);
  const jenisSpec =
    BOX_APP_JENIS_OPTIONS.find((opt) => opt.value === activeJenis) || BOX_APP_JENIS_OPTIONS[1];
  const activeDudukan = allowTembokOnly ? "Tembok" : tempBoxApp.dudukan || "Tiang";
  const activeStatus = tempBoxApp.status || "Baru";

  const effectiveCfg: BoxAppConfig = {
    ...tempBoxApp,
    jenisPengukuran: activeJenis,
    kva: tempBoxApp.kva || jenisSpec.defaultKva,
    dudukan: activeDudukan,
    status: activeStatus,
  };

  const appRow = resolveBoxAppRow(effectiveCfg);
  const rangkaRow = resolveBoxAppRangkaRow(effectiveCfg, poleMaterial, poleTinggi, poleKekuatan);
  const appCat = RAB_CATALOG_BY_ROW.get(appRow);
  const rangkaCat = rangkaRow ? RAB_CATALOG_BY_ROW.get(rangkaRow) : undefined;
  const unitPrice = (c?: { harga_satuan_bahan?: number | null; harga_satuan_upah?: number | null }) =>
    c ? (c.harga_satuan_bahan || 0) + (c.harga_satuan_upah || 0) : 0;
  const estTotal = activeStatus === "Existing" ? 0 : unitPrice(appCat) + unitPrice(rangkaCat);

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-blue-200 overflow-hidden max-h-[92vh] overflow-y-auto"
      >
        <div className="bg-gradient-to-r from-blue-600 to-indigo-700 px-5 py-3.5 flex items-center justify-between text-white">
          <div>
            <h3 className="font-extrabold text-sm flex items-center gap-2">
              <span>📦</span>
              <span>{title}</span>
            </h3>
            {targetLabel && (
              <p className="text-[11px] text-blue-100 mt-0.5 truncate max-w-[290px]">
                📍 {targetLabel}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          {/* Status Box APP */}
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1.5">
              Status Pemasangan
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(["Baru", "Existing"] as const).map((st) => {
                const selected = activeStatus === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setTempBoxApp({ ...effectiveCfg, status: st })}
                    className={`py-2 px-3 rounded-xl border-2 text-xs font-bold transition cursor-pointer ${
                      selected
                        ? st === "Baru"
                          ? "border-blue-600 bg-blue-50 text-blue-800"
                          : "border-slate-700 bg-slate-100 text-slate-900"
                        : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                    }`}
                  >
                    {st === "Baru" ? "📦 Pasang Baru (RAB)" : "⬛ Box APP Eksisting"}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Jenis Pengukuran KHS */}
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
              Jenis Pengukuran (KHS 2026)
            </label>
            <select
              value={activeJenis}
              onChange={(e) => {
                const nextJenis = e.target.value as BoxAppJenisPengukuran;
                setTempBoxApp({
                  ...effectiveCfg,
                  jenisPengukuran: nextJenis,
                  kva: getDefaultKvaForBoxAppJenis(nextJenis),
                });
              }}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500"
            >
              {BOX_APP_JENIS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Kapasitas Daya & Dudukan */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                Daya / Rating (kVA)
              </label>
              <select
                value={effectiveCfg.kva}
                onChange={(e) => setTempBoxApp({ ...effectiveCfg, kva: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500"
              >
                {jenisSpec.kvaOptions.map((k) => (
                  <option key={k} value={k}>
                    {k} kVA
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                Dudukan APP
              </label>
              <select
                value={activeDudukan}
                disabled={allowTembokOnly}
                onChange={(e) =>
                  setTempBoxApp({
                    ...effectiveCfg,
                    dudukan: e.target.value as BoxAppConfig["dudukan"],
                  })
                }
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500 disabled:opacity-70"
              >
                {!allowTembokOnly && <option value="Tiang">Di Tiang ({poleMaterial} {poleTinggi}m)</option>}
                <option value="Tembok">Di Tembok / Dinding</option>
                <option value="Tanpa Rangka">Tanpa Rangka Dudukan</option>
              </select>
            </div>
          </div>

          {/* Label Opsional */}
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
              Label / Nama Pelanggan (Opsional)
            </label>
            <input
              type="text"
              value={tempBoxApp.label || ""}
              onChange={(e) => setTempBoxApp({ ...effectiveCfg, label: e.target.value })}
              placeholder={`Contoh: APP ${effectiveCfg.kva} kVA / Pelanggan ...`}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500"
            />
          </div>

          {/* Preview Item RAB KHS 2026 */}
          <div className="rounded-xl bg-blue-50/80 border border-blue-200 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[10.5px] font-extrabold text-blue-900 uppercase">
              <span>Rincian RAB KHS 2026</span>
              <span>{activeStatus === "Existing" ? "Eksisting (Rp 0)" : formatRp(estTotal)}</span>
            </div>
            {activeStatus === "Existing" ? (
              <p className="text-[11px] text-slate-600">
                Status <b>Eksisting</b>: Box APP digambar sebagai aset existing dan tidak masuk pengadaan RAB baru.
              </p>
            ) : (
              <ul className="text-[11px] text-slate-700 space-y-0.5">
                <li>
                  • 1 set <b>{appCat?.description || `Box APP (Row ${appRow})`}</b> ({formatRp(unitPrice(appCat))})
                </li>
                {rangkaCat && (
                  <li>
                    • 1 set <b>{rangkaCat.description}</b> ({formatRp(unitPrice(rangkaCat))})
                  </li>
                )}
              </ul>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onSave}
              className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm cursor-pointer transition"
            >
              Simpan Box APP
            </button>
            {hasExisting && onRemove && (
              <button
                type="button"
                onClick={onRemove}
                className="py-2.5 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-600 font-bold text-xs cursor-pointer transition"
              >
                Hapus
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer transition"
            >
              Batal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
