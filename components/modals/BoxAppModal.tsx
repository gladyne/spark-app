"use client";

import type { BoxAppConfig, BoxAppJenisPengukuran } from "../../types/spark";
import {
  BOX_APP_JENIS_OPTIONS,
  buildBoxAppRabEntries,
  getDefaultKvaForBoxAppJenis,
  inferBoxAppJenisFromKva,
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
  const isPd = activeStatus === "Perubahan Daya";
  const activeOldJenis: BoxAppJenisPengukuran =
    tempBoxApp.oldJenisPengukuran || inferBoxAppJenisFromKva(tempBoxApp.oldKva || "23");
  const oldJenisSpec =
    BOX_APP_JENIS_OPTIONS.find((opt) => opt.value === activeOldJenis) || BOX_APP_JENIS_OPTIONS[0];
  const activeOldKva = tempBoxApp.oldKva || oldJenisSpec.defaultKva;
  const activeOldDudukan = allowTembokOnly
    ? tempBoxApp.oldDudukan === "Tanpa Rangka"
      ? "Tanpa Rangka"
      : "Tembok"
    : tempBoxApp.oldDudukan || activeDudukan;

  const effectiveCfg: BoxAppConfig = {
    ...tempBoxApp,
    jenisPengukuran: activeJenis,
    kva: tempBoxApp.kva || jenisSpec.defaultKva,
    dudukan: activeDudukan,
    status: activeStatus,
    ...(isPd
      ? {
          oldJenisPengukuran: activeOldJenis,
          oldKva: activeOldKva,
          oldDudukan: activeOldDudukan,
          bongkarRangkaLama: tempBoxApp.bongkarRangkaLama !== false,
          pasangRangkaBaru: tempBoxApp.pasangRangkaBaru !== false,
        }
      : {}),
  };

  const previewEntries = buildBoxAppRabEntries(effectiveCfg, {
    material: poleMaterial,
    tinggi: poleTinggi,
    kekuatan: poleKekuatan,
  });
  const entryCost = (sheet: "pasang" | "bongkar" | "perbaikan", row: number, qty: number) => {
    const c = RAB_CATALOG_BY_ROW.get(row);
    if (!c) return 0;
    const rate =
      sheet === "bongkar"
        ? (c.harga_satuan_upah || 0) * 0.6
        : sheet === "perbaikan"
        ? (c.harga_satuan_upah || 0) * 0.4
        : (c.harga_satuan_bahan || 0) + (c.harga_satuan_upah || 0);
    return rate * qty;
  };
  const estTotal = previewEntries.reduce((sum, e) => sum + entryCost(e.sheet, e.row, e.qty), 0);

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
            <div className="grid grid-cols-3 gap-1.5">
              {(["Baru", "Perubahan Daya", "Existing"] as const).map((st) => {
                const selected = activeStatus === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      if (st === "Perubahan Daya") {
                        setTempBoxApp({
                          ...effectiveCfg,
                          status: st,
                          oldJenisPengukuran: effectiveCfg.oldJenisPengukuran || BOX_APP_JENIS_OPTIONS[0].value,
                          oldKva: effectiveCfg.oldKva || BOX_APP_JENIS_OPTIONS[0].defaultKva,
                          oldDudukan: effectiveCfg.oldDudukan || activeDudukan,
                          bongkarRangkaLama: effectiveCfg.bongkarRangkaLama !== false,
                          pasangRangkaBaru: effectiveCfg.pasangRangkaBaru !== false,
                        });
                      } else {
                        setTempBoxApp({ ...effectiveCfg, status: st });
                      }
                    }}
                    className={`py-2 px-2 rounded-xl border-2 text-[11px] font-bold transition cursor-pointer ${
                      selected
                        ? st === "Baru"
                          ? "border-blue-600 bg-blue-50 text-blue-800"
                          : st === "Perubahan Daya"
                          ? "border-sky-600 bg-sky-50 text-sky-900"
                          : "border-slate-700 bg-slate-100 text-slate-900"
                        : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                    }`}
                  >
                    {st === "Baru"
                      ? "📦 Pasang Baru"
                      : st === "Perubahan Daya"
                      ? "🔄 PD / Ubah Daya"
                      : "⬛ Eksisting"}
                  </button>
                );
              })}
            </div>
          </div>

          {isPd && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/75 p-3 space-y-2">
              <div className="text-[10.5px] font-extrabold text-amber-900 uppercase tracking-wide">
                Box APP Lama (Bongkar - RAB Bongkar 60%)
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                  Jenis Pengukuran Lama
                </label>
                <select
                  value={activeOldJenis}
                  onChange={(e) => {
                    const nextOld = e.target.value as BoxAppJenisPengukuran;
                    setTempBoxApp({
                      ...effectiveCfg,
                      oldJenisPengukuran: nextOld,
                      oldKva: getDefaultKvaForBoxAppJenis(nextOld),
                    });
                  }}
                  className="w-full rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-amber-500"
                >
                  {BOX_APP_JENIS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                    Daya Lama (kVA)
                  </label>
                  <select
                    value={activeOldKva}
                    onChange={(e) => setTempBoxApp({ ...effectiveCfg, oldKva: e.target.value })}
                    className="w-full rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-amber-500"
                  >
                    {oldJenisSpec.kvaOptions.map((k) => (
                      <option key={k} value={k}>
                        {k} kVA
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                    Dudukan Lama
                  </label>
                  <select
                    value={activeOldDudukan}
                    onChange={(e) =>
                      setTempBoxApp({
                        ...effectiveCfg,
                        oldDudukan: e.target.value as BoxAppConfig["dudukan"],
                      })
                    }
                    className="w-full rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-amber-500"
                  >
                    {!allowTembokOnly && <option value="Tiang">Di Tiang</option>}
                    <option value="Tembok">Di Tembok</option>
                    <option value="Tanpa Rangka">Tanpa Rangka</option>
                  </select>
                </div>
              </div>
              {activeOldDudukan !== "Tanpa Rangka" && (
                <label className="flex items-center gap-2 text-[11px] font-semibold text-amber-900 cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={effectiveCfg.bongkarRangkaLama !== false}
                    onChange={(e) =>
                      setTempBoxApp({ ...effectiveCfg, bongkarRangkaLama: e.target.checked })
                    }
                    className="accent-amber-600"
                  />
                  <span>Hitung Bongkar Rangka Dudukan APP Lama (60% upah)</span>
                </label>
              )}
            </div>
          )}

          {/* Jenis Pengukuran KHS */}
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
              {isPd ? "Jenis Pengukuran Baru (Pasang KHS 2026)" : "Jenis Pengukuran (KHS 2026)"}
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

          {isPd && activeDudukan !== "Tanpa Rangka" && (
            <label className="flex items-center gap-2 text-[11px] font-semibold text-blue-800 cursor-pointer">
              <input
                type="checkbox"
                checked={effectiveCfg.pasangRangkaBaru !== false}
                onChange={(e) =>
                  setTempBoxApp({ ...effectiveCfg, pasangRangkaBaru: e.target.checked })
                }
                className="accent-blue-600"
              />
              <span>Pasang Rangka Dudukan APP Baru (RAB Pasang)</span>
            </label>
          )}

          {/* Label Opsional */}
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
              Label / Nama Pelanggan (Opsional)
            </label>
            <input
              type="text"
              value={tempBoxApp.label || ""}
              onChange={(e) => setTempBoxApp({ ...effectiveCfg, label: e.target.value })}
              placeholder={
                isPd
                  ? `Contoh: PD APP ${activeOldKva} -> ${effectiveCfg.kva} kVA`
                  : `Contoh: APP ${effectiveCfg.kva} kVA / Pelanggan ...`
              }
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
              <ul className="text-[11px] text-slate-700 space-y-1">
                {previewEntries.map((ent, idx) => {
                  const cat = RAB_CATALOG_BY_ROW.get(ent.row);
                  const cost = entryCost(ent.sheet, ent.row, ent.qty);
                  return (
                    <li key={`${ent.sheet}-${ent.row}-${idx}`} className="flex items-start justify-between gap-2">
                      <span>
                        •{" "}
                        {ent.sheet === "bongkar" && (
                          <span className="inline-block mr-1 px-1 py-0.5 rounded bg-rose-100 text-rose-800 text-[9px] font-extrabold uppercase">
                            Bongkar 60%
                          </span>
                        )}
                        {ent.sheet === "pasang" && isPd && (
                          <span className="inline-block mr-1 px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-extrabold uppercase">
                            Pasang Baru
                          </span>
                        )}
                        {ent.qty} set <b>{cat?.description || `Row ${ent.row}`}</b>
                      </span>
                      <span className="font-mono font-bold shrink-0">{formatRp(cost)}</span>
                    </li>
                  );
                })}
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
