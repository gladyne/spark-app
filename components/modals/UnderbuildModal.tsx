"use client";

import { useMemo, useState } from "react";
import {
  computeUnderbuildCapacityForRange,
  isJtmNetworkType,
  isJtrNetworkType,
  sliceHostSpanGeometry,
} from "../../lib/underbuildUtils";
import type { NetworkLayer, SisipPoleConfig } from "../../types/spark";

export interface UnderbuildModalSubmit {
  startPoleIdx: number;
  endPoleIdx: number;
  jenisJaringan: string;
  statusJaringan: "Perluasan" | "Existing";
  kondukturJenis?: "AAAC" | "AAAC/S";
  kondukturUkuran: number;
  kabelTipe?: string;
  circuits: 1 | 2 | 3;
  offsetSide: number;
  label: string;
}

interface UnderbuildModalProps {
  mode: "create" | "edit";
  editLayerId?: number;
  hostLayerId: number;
  hostLabel: string;
  hostJenisJaringan: string;
  hostStatusJaringan: string;
  hostTinggiTiang?: number;
  hostKekuatanTiang?: number;
  hostSisipPoles?: Record<number, SisipPoleConfig>;
  hostPoles: [number, number][];
  hostLine: [number, number][];
  allSavedLayers: NetworkLayer[];
  initialStartIdx: number;
  initialEndIdx: number;
  initialJenisJaringan?: string;
  initialStatus?: "Perluasan" | "Existing";
  initialKonduktorJenis?: "AAAC" | "AAAC/S";
  initialUkuran?: number;
  initialKabelTipe?: string;
  initialCircuits?: 1 | 2 | 3;
  initialOffsetSide?: number;
  initialLabel?: string;
  onConfirm: (data: UnderbuildModalSubmit) => void;
  onCancel: () => void;
}

const UNDERBUILD_NETWORK_OPTIONS = [
  { value: "SKUTR", label: "SKUTR (LVTC Udara)" },
  { value: "SR", label: "SR (Sambungan Rumah)" },
  { value: "SUTM", label: "SUTM (Saluran Udara TM)" },
  { value: "SKUTM", label: "SKUTM (MVTIC TM)" },
  { value: "SUTM + SKUTR", label: "SUTM + SKUTR (TM + TR)" },
];

function getValidSizesForJenis(jenis: string): number[] {
  if (jenis === "SR") return [10, 16, 416];
  if (jenis === "SKUTM") return [70, 95, 150, 240];
  if (jenis.includes("SUTM") && !jenis.includes("SKUTR")) return [35, 50, 70, 95, 120, 150, 240];
  if (jenis.includes("SUTM")) return [50, 70, 95, 120, 150, 240];
  return [10, 16, 35, 50, 70, 95];
}

export default function UnderbuildModal({
  mode,
  editLayerId,
  hostLayerId,
  hostLabel,
  hostJenisJaringan,
  hostStatusJaringan,
  hostTinggiTiang,
  hostKekuatanTiang,
  hostSisipPoles,
  hostPoles,
  hostLine,
  allSavedLayers,
  initialStartIdx,
  initialEndIdx,
  initialJenisJaringan = "SKUTR",
  initialStatus = "Perluasan",
  initialKonduktorJenis = "AAAC/S",
  initialUkuran = 70,
  initialCircuits = 1,
  initialOffsetSide = 4,
  initialLabel = "",
  onConfirm,
  onCancel,
}: UnderbuildModalProps) {
  const [startIdx, setStartIdx] = useState<number>(initialStartIdx);
  const [endIdx, setEndIdx] = useState<number>(initialEndIdx);
  const [jenisJaringan, setJenisJaringan] = useState<string>(initialJenisJaringan);
  const [statusJaringan, setStatusJaringan] = useState<"Perluasan" | "Existing">(initialStatus);
  const [kondukturJenis, setKondukturJenis] = useState<"AAAC" | "AAAC/S">(initialKonduktorJenis);
  const [kondukturUkuran, setKondukturUkuran] = useState<number>(initialUkuran);
  const [circuits, setCircuits] = useState<1 | 2 | 3>(initialCircuits);
  const [offsetSide, setOffsetSide] = useState<number>(initialOffsetSide >= 0 ? 4 : -4);
  const [customLabel, setCustomLabel] = useState<string>(initialLabel);

  const isJtmSelected = isJtmNetworkType(jenisJaringan);
  const isJtrSelected = isJtrNetworkType(jenisJaringan);
  const validSizes = useMemo(() => getValidSizesForJenis(jenisJaringan), [jenisJaringan]);
  const effectiveUkuran = validSizes.includes(kondukturUkuran) ? kondukturUkuran : validSizes[0] ?? 70;

  const validSpan = startIdx !== endIdx && hostPoles.length >= 2;
  const geom = useMemo(
    () => sliceHostSpanGeometry(hostPoles, hostLine, startIdx, endIdx),
    [hostPoles, hostLine, startIdx, endIdx]
  );

  const capacity = useMemo(
    () =>
      computeUnderbuildCapacityForRange(
        {
          id: hostLayerId,
          jenisJaringan: hostJenisJaringan,
          poles: hostPoles,
          tinggiTiang: hostTinggiTiang || (isJtmNetworkType(hostJenisJaringan) ? 12 : 9),
          kekuatanTiang: hostKekuatanTiang,
          sisipPoles: hostSisipPoles,
        },
        allSavedLayers,
        startIdx,
        endIdx,
        jenisJaringan,
        editLayerId
      ),
    [
      hostLayerId,
      hostJenisJaringan,
      hostPoles,
      hostTinggiTiang,
      hostKekuatanTiang,
      hostSisipPoles,
      allSavedLayers,
      startIdx,
      endIdx,
      jenisJaringan,
      editLayerId,
    ]
  );

  const effectiveCircuits: 1 | 2 | 3 =
    capacity.remainingSlotsForSelected <= 0
      ? circuits
      : (Math.min(circuits, capacity.remainingSlotsForSelected) as 1 | 2 | 3);

  const exceedsCapacity =
    capacity.remainingSlotsForSelected <= 0 || effectiveCircuits > capacity.remainingSlotsForSelected;
  const canSubmit = validSpan && !exceedsCapacity;

  const poleCount = geom.poles.length;
  const lenMeters = Math.round(geom.lengthM);
  const effectiveDefaultLabel = `Underbuild ${jenisJaringan} (${hostLabel} T${startIdx + 1}–T${endIdx + 1})`;

  const handleSwapDirection = () => {
    setStartIdx(endIdx);
    setEndIdx(startIdx);
  };

  return (
    <div className="fixed inset-0 z-[3000] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div
          className={`px-5 py-3.5 text-white flex items-center justify-between ${
            statusJaringan === "Perluasan"
              ? "bg-gradient-to-r from-blue-600 to-indigo-700"
              : "bg-gradient-to-r from-slate-700 to-slate-800"
          }`}
        >
          <div>
            <h3 className="font-bold text-sm flex items-center gap-2">
              <span>🔌</span>
              <span>{mode === "edit" ? "Edit Jaringan Underbuild" : "Sisipkan Jaringan Underbuild"}</span>
            </h3>
            <p className="text-[11px] text-white/85 mt-0.5 truncate max-w-[300px]">
              Host: <b>{hostLabel}</b> ({hostJenisJaringan} · {hostStatusJaringan})
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-white/80 hover:text-white text-sm font-bold w-7 h-7 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-4 space-y-3.5 max-h-[76vh] overflow-y-auto">
          {/* Rentang Tiang Host */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">
                Rentang Tiang Mengikuti Host ({hostPoles.length} tiang)
              </span>
              <button
                type="button"
                onClick={handleSwapDirection}
                className="text-[10px] font-bold text-blue-700 hover:text-blue-800 bg-blue-100/80 hover:bg-blue-100 px-2 py-0.5 rounded-md cursor-pointer"
                title="Tukar titik awal & akhir tarikan"
              >
                ⇄ Balik Arah
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] font-semibold text-slate-500 block mb-1">
                  Tiang Awal ({isJtmSelected && !isJtrSelected ? "A3 Pole" : "FDE"})
                </label>
                <select
                  value={startIdx}
                  onChange={(e) => setStartIdx(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500"
                >
                  {hostPoles.map((_, i) => (
                    <option key={`start-${i}`} value={i}>
                      Tiang #{i + 1} {i === 0 ? "(Ujung 1)" : i === hostPoles.length - 1 ? "(Ujung 2)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-500 block mb-1">
                  Tiang Akhir ({isJtmSelected && !isJtrSelected ? "A3 Pole" : "BDL+DE"})
                </label>
                <select
                  value={endIdx}
                  onChange={(e) => setEndIdx(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500"
                >
                  {hostPoles.map((_, i) => (
                    <option key={`end-${i}`} value={i}>
                      Tiang #{i + 1} {i === 0 ? "(Ujung 1)" : i === hostPoles.length - 1 ? "(Ujung 2)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!validSpan ? (
              <p className="text-[11px] font-semibold text-red-600">
                Pilih Tiang Awal dan Tiang Akhir yang berbeda (minimal 2 tiang / 1 gawang).
              </p>
            ) : (
              <div className="flex items-center justify-between text-[11px] text-slate-600 bg-white rounded-lg px-2.5 py-1.5 border border-slate-200">
                <span>
                  Menumpang <b>{poleCount} tiang</b> ({poleCount - 1} gawang)
                </span>
                <span className="font-bold text-blue-700">📏 ±{lenMeters} m</span>
              </div>
            )}

            {/* Kapasitas Tiang Underbuild */}
            <div
              className={`rounded-lg border px-2.5 py-2 text-[10.5px] leading-snug ${
                capacity.remainingSlotsForSelected <= 0
                  ? "bg-red-50 border-red-200 text-red-800"
                  : "bg-blue-50/70 border-blue-200 text-slate-700"
              }`}
            >
              <div className="flex items-center justify-between font-bold">
                <span>Kapasitas Tiang #{capacity.bottleneckPoleIdx + 1} ({capacity.bottleneckSpecLabel})</span>
                <span className={capacity.remainingSlotsForSelected <= 0 ? "text-red-700" : "text-blue-700"}>
                  Sisa {capacity.remainingSlotsForSelected} {isJtmSelected && !isJtrSelected ? "TM" : "Jaringan"}
                </span>
              </div>
              <div className="mt-0.5 text-[10px]">
                {capacity.ruleSummary} · Terpasang:{" "}
                <b>
                  {capacity.maxTmAllowed > 0 ? `${capacity.maxExistingTm}/${capacity.maxTmAllowed} TM, ` : ""}
                  {capacity.maxExistingJtr}/{capacity.maxJtrAllowed} JTR
                </b>
              </div>
              {capacity.remainingSlotsForSelected <= 0 && (
                <div className="mt-1 font-bold text-red-700">
                  {isJtmSelected && capacity.maxTmAllowed === 0
                    ? "⚠️ Underbuild TM (SUTM/SKUTM) hanya boleh pada tiang min. 12 meter."
                    : "⚠️ Kapasitas underbuild pada tiang rentang ini sudah penuh."}
                </div>
              )}
            </div>
          </div>

          {/* Jenis Jaringan & Status Underbuild */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">
                Jenis Jaringan Underbuild
              </label>
              <select
                value={jenisJaringan}
                onChange={(e) => setJenisJaringan(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500"
              >
                {UNDERBUILD_NETWORK_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">
                Status Underbuild
              </label>
              <select
                value={statusJaringan}
                onChange={(e) => setStatusJaringan(e.target.value as "Perluasan" | "Existing")}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500"
              >
                <option value="Perluasan">Underbuild Baru (Biru / RAB)</option>
                <option value="Existing">Underbuild Existing (Hitam)</option>
              </select>
            </div>
          </div>

          {/* Jumlah Jaringan Underbuild (1/2/3 sesuai kapasitas) & Ukuran Konduktor */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">
                Jumlah Jaringan {isJtmSelected && !isJtrSelected ? "TM" : "JTR"}
              </label>
              <div className="grid grid-cols-3 gap-1">
                {([1, 2, 3] as const).map((cnt) => {
                  const disabled = cnt > capacity.remainingSlotsForSelected;
                  const active = !disabled && effectiveCircuits === cnt;
                  return (
                    <button
                      key={cnt}
                      type="button"
                      disabled={disabled}
                      onClick={() => setCircuits(cnt)}
                      className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                        disabled
                          ? "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                          : active
                          ? "border-blue-600 bg-blue-600 text-white cursor-pointer"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                      }`}
                    >
                      {cnt}x
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">
                {jenisJaringan.includes("SUTM") ? "Tipe & Ukuran Konduktor" : "Ukuran Kabel (mm²)"}
              </label>
              <div className="flex gap-1">
                {jenisJaringan.includes("SUTM") && (
                  <select
                    value={kondukturJenis}
                    onChange={(e) => setKondukturJenis(e.target.value as "AAAC" | "AAAC/S")}
                    className="w-1/2 rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500"
                  >
                    <option value="AAAC/S">AAAC/S</option>
                    <option value="AAAC">AAAC</option>
                  </select>
                )}
                <select
                  value={
                    jenisJaringan === "SKUTR" && (effectiveUkuran === 10 || effectiveUkuran === 16)
                      ? `NFA2X 4x${effectiveUkuran}`
                      : jenisJaringan === "SR"
                      ? `SR_${effectiveUkuran}`
                      : String(effectiveUkuran)
                  }
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "NFA2X 4x10") { setKondukturUkuran(10); return; }
                    if (v === "NFA2X 4x16") { setKondukturUkuran(16); return; }
                    if (v === "SR_10") { setKondukturUkuran(10); return; }
                    if (v === "SR_16") { setKondukturUkuran(16); return; }
                    if (v === "SR_416") { setKondukturUkuran(416); return; }
                    setKondukturUkuran(Number(v));
                  }}
                  className={`${jenisJaringan.includes("SUTM") ? "w-1/2" : "w-full"} rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500`}
                >
                  {jenisJaringan === "SR" ? (
                    <>
                      <option value="SR_10">SR NFA2X 2x10 mm²</option>
                      <option value="SR_16">SR NFA2X 2x16 mm²</option>
                      <option value="SR_416">SR NFA2X 4x16 mm²</option>
                    </>
                  ) : (
                    <>
                      {validSizes.filter((sz) => !(jenisJaringan === "SKUTR" && (sz === 10 || sz === 16))).map((sz) => (
                        <option key={sz} value={String(sz)}>
                          {jenisJaringan.includes("SUTM") || jenisJaringan === "SKUTM"
                            ? `${sz} mm²`
                            : `3x${sz} + ${sz} mm²`}
                        </option>
                      ))}
                      {jenisJaringan === "SKUTR" && (
                        <>
                          <option value="NFA2X 4x10">NFA2X 4x10 mm²</option>
                          <option value="NFA2X 4x16">NFA2X 4x16 mm²</option>
                        </>
                      )}
                    </>
                  )}
                </select>
              </div>
            </div>
          </div>

          {/* Sisi Garis Paralel & Nama Layer */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">
                Posisi Garis Paralel
              </label>
              <div className="grid grid-cols-2 gap-1">
                {[
                  { val: 4, label: "Kanan" },
                  { val: -4, label: "Kiri" },
                ].map((s) => (
                  <button
                    key={s.val}
                    type="button"
                    onClick={() => setOffsetSide(s.val)}
                    className={`rounded-lg border py-1.5 text-xs font-bold cursor-pointer ${
                      (offsetSide >= 0 ? 4 : -4) === s.val
                        ? "border-blue-600 bg-blue-50 text-blue-800"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">
                Nama Layer (Opsional)
              </label>
              <input
                type="text"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder={effectiveDefaultLabel}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 placeholder:text-slate-300"
              />
            </div>
          </div>

          {/* Ringkasan Material */}
          <div
            className={`rounded-xl border p-3 text-[11px] space-y-1 ${
              statusJaringan === "Perluasan"
                ? "bg-blue-50/70 border-blue-200 text-blue-950"
                : "bg-slate-50 border-slate-200 text-slate-700"
            }`}
          >
            <div className="font-bold flex items-center justify-between">
              <span>Estimasi Material Underbuild ({jenisJaringan})</span>
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-white border border-current/20">
                0 Tiang Baru
              </span>
            </div>
            {statusJaringan === "Perluasan" ? (
              <ul className="list-disc pl-4 space-y-0.5 text-[10.5px]">
                <li>
                  Panjang Konduktor / Kabel {effectiveUkuran}mm²:{" "}
                  <b>{lenMeters * effectiveCircuits} m</b> ({effectiveCircuits}x sirkuit)
                </li>
                <li>
                  Aksesoris konstruksi {poleCount} tiang ({effectiveCircuits}x) sesuai {jenisJaringan}
                </li>
                <li>Tidak menambah Tiang Beton/Baja (menumpang tiang {hostLabel})</li>
              </ul>
            ) : (
              <p className="text-[10.5px] text-slate-600">
                Status <b>Existing</b>: tampil sebagai garis hitam paralel di peta &amp; skematik PDF
                tanpa menghitung material baru di RAB / List Material.
              </p>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-600 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => {
              const resolvedKabelTipe =
                jenisJaringan === "SR"
                  ? effectiveUkuran === 416
                    ? "NFA2X 4x16"
                    : effectiveUkuran === 16
                    ? "NFA2X 2x16"
                    : "NFA2X 2x10"
                  : jenisJaringan === "SKUTR"
                  ? effectiveUkuran === 10
                    ? "NFA2X 4x10"
                    : effectiveUkuran === 16
                    ? "NFA2X 4x16"
                    : "NFA2X-T"
                  : undefined;
              onConfirm({
                startPoleIdx: startIdx,
                endPoleIdx: endIdx,
                jenisJaringan,
                statusJaringan,
                kondukturJenis: jenisJaringan.includes("SUTM") ? kondukturJenis : undefined,
                kondukturUkuran: effectiveUkuran,
                kabelTipe: resolvedKabelTipe,
                circuits: effectiveCircuits,
                offsetSide,
                label: customLabel.trim() || effectiveDefaultLabel,
              });
            }}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold shadow-sm cursor-pointer disabled:cursor-not-allowed"
          >
            {mode === "edit" ? "Simpan Perubahan" : "Pasang Underbuild"}
          </button>
        </div>
      </div>
    </div>
  );
}
