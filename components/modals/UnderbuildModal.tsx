"use client";

import { useMemo, useState } from "react";
import { sliceHostSpanGeometry } from "../../lib/underbuildUtils";

export interface UnderbuildModalSubmit {
  startPoleIdx: number;
  endPoleIdx: number;
  statusJaringan: "Perluasan" | "Existing";
  kondukturUkuran: number;
  circuits: 1 | 2;
  offsetSide: number;
  label: string;
}

interface UnderbuildModalProps {
  mode: "create" | "edit";
  hostLabel: string;
  hostJenisJaringan: string;
  hostStatusJaringan: string;
  hostPoles: [number, number][];
  hostLine: [number, number][];
  initialStartIdx: number;
  initialEndIdx: number;
  initialStatus?: "Perluasan" | "Existing";
  initialUkuran?: number;
  initialCircuits?: 1 | 2;
  initialOffsetSide?: number;
  initialLabel?: string;
  onConfirm: (data: UnderbuildModalSubmit) => void;
  onCancel: () => void;
}

const KABEL_SIZES = [35, 50, 70, 95];

export default function UnderbuildModal({
  mode,
  hostLabel,
  hostJenisJaringan,
  hostStatusJaringan,
  hostPoles,
  hostLine,
  initialStartIdx,
  initialEndIdx,
  initialStatus = "Perluasan",
  initialUkuran = 70,
  initialCircuits = 1,
  initialOffsetSide = 4,
  initialLabel = "",
  onConfirm,
  onCancel,
}: UnderbuildModalProps) {
  const [startIdx, setStartIdx] = useState<number>(initialStartIdx);
  const [endIdx, setEndIdx] = useState<number>(initialEndIdx);
  const [statusJaringan, setStatusJaringan] = useState<"Perluasan" | "Existing">(initialStatus);
  const [kondukturUkuran, setKondukturUkuran] = useState<number>(initialUkuran);
  const [circuits, setCircuits] = useState<1 | 2>(initialCircuits);
  const [offsetSide, setOffsetSide] = useState<number>(initialOffsetSide >= 0 ? 4 : -4);
  const [customLabel, setCustomLabel] = useState<string>(initialLabel);

  const validSpan = startIdx !== endIdx && hostPoles.length >= 2;
  const geom = useMemo(
    () => sliceHostSpanGeometry(hostPoles, hostLine, startIdx, endIdx),
    [hostPoles, hostLine, startIdx, endIdx]
  );

  const poleCount = geom.poles.length;
  const lenMeters = Math.round(geom.lengthM);
  const effectiveDefaultLabel = `Underbuild SKUTR (${hostLabel} T${startIdx + 1}–T${endIdx + 1})`;

  const handleSwapDirection = () => {
    setStartIdx(endIdx);
    setEndIdx(startIdx);
  };

  return (
    <div className="fixed inset-0 z-[3000] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-700 to-teal-700 px-5 py-3.5 text-white flex items-center justify-between">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-2">
              <span>🔌</span>
              <span>{mode === "edit" ? "Edit Jaringan Underbuild" : "Sisipkan Jaringan Underbuild"}</span>
            </h3>
            <p className="text-[11px] text-emerald-100 mt-0.5 truncate max-w-[300px]">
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

        <div className="p-4 space-y-3.5 max-h-[75vh] overflow-y-auto">
          {/* Rentang Tiang Host */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">
                Rentang Tiang Mengikuti Host ({hostPoles.length} tiang)
              </span>
              <button
                type="button"
                onClick={handleSwapDirection}
                className="text-[10px] font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-100/80 hover:bg-emerald-100 px-2 py-0.5 rounded-md cursor-pointer"
                title="Tukar titik awal FDE & akhir BDL+DE"
              >
                ⇄ Balik Arah
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] font-semibold text-slate-500 block mb-1">
                  Tiang Awal (FDE)
                </label>
                <select
                  value={startIdx}
                  onChange={(e) => setStartIdx(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500"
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
                  Tiang Akhir (BDL+DE)
                </label>
                <select
                  value={endIdx}
                  onChange={(e) => setEndIdx(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500"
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
                <span className="font-bold text-emerald-700">📏 ±{lenMeters} m</span>
              </div>
            )}
          </div>

          {/* Status Underbuild: Baru (Perluasan) vs Eksisting */}
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1.5">
              Status Jaringan Underbuild
            </label>
            <div className="grid grid-cols-2 gap-2">
              {([
                { val: "Perluasan", title: "Baru (Perluasan)", sub: "Masuk RAB & List Material" },
                { val: "Existing", title: "Existing (Eksisting)", sub: "Hanya visual, 0 material" },
              ] as const).map((opt) => {
                const active = statusJaringan === opt.val;
                return (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setStatusJaringan(opt.val)}
                    className={`rounded-xl border p-2.5 text-left transition cursor-pointer ${
                      active
                        ? opt.val === "Perluasan"
                          ? "border-emerald-600 bg-emerald-50 ring-1 ring-emerald-500/30"
                          : "border-slate-700 bg-slate-100 ring-1 ring-slate-600/30"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className={`text-xs font-bold ${active ? "text-slate-900" : "text-slate-700"}`}>
                      {opt.title}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{opt.sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Konfigurasi Sirkuit & Ukuran Kabel */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">
                Jumlah Jaringan (SKUTR)
              </label>
              <select
                value={circuits}
                onChange={(e) => setCircuits(Number(e.target.value) as 1 | 2)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500"
              >
                <option value={1}>1 Sirkuit (LVTC 1x)</option>
                <option value={2}>2 Sirkuit (Double 2x)</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">
                Kabel NFA2X-T (mm²)
              </label>
              <select
                value={kondukturUkuran}
                onChange={(e) => setKondukturUkuran(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500"
              >
                {KABEL_SIZES.map((sz) => (
                  <option key={sz} value={sz}>
                    3x{sz} + {sz} mm²
                  </option>
                ))}
              </select>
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
                        ? "border-emerald-600 bg-emerald-50 text-emerald-800"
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
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-500 placeholder:text-slate-300"
              />
            </div>
          </div>

          {/* Ringkasan Material */}
          <div
            className={`rounded-xl border p-3 text-[11px] space-y-1 ${
              statusJaringan === "Perluasan"
                ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
                : "bg-slate-50 border-slate-200 text-slate-700"
            }`}
          >
            <div className="font-bold flex items-center justify-between">
              <span>Estimasi Material Underbuild</span>
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-white border border-current/20">
                0 Tiang Baru
              </span>
            </div>
            {statusJaringan === "Perluasan" ? (
              <ul className="list-disc pl-4 space-y-0.5 text-[10.5px]">
                <li>
                  Kabel SKUTR NFA2X-T 3x{kondukturUkuran}+{kondukturUkuran}mm²:{" "}
                  <b>{lenMeters * circuits} m</b>
                </li>
                <li>
                  FDE ({circuits} set) di Tiang #{startIdx + 1}, BDL+DE ({circuits} set) di Tiang #
                  {endIdx + 1}
                  {poleCount > 2 ? `, S/LA (${(poleCount - 2) * circuits} set) tengah` : ""}
                </li>
                <li>
                  Sistim Kumisan ({poleCount * circuits} set) + Arde JTR ({poleCount > 0 ? 1 : 0}+ set)
                </li>
                <li>Tidak menambah Tiang Beton/Baja (menumpang tiang {hostLabel})</li>
              </ul>
            ) : (
              <p className="text-[10.5px] text-slate-600">
                Status <b>Existing</b>: tampil sebagai garis dashed paralel di peta &amp; skematik PDF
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
            disabled={!validSpan}
            onClick={() =>
              onConfirm({
                startPoleIdx: startIdx,
                endPoleIdx: endIdx,
                statusJaringan,
                kondukturUkuran,
                circuits,
                offsetSide,
                label: customLabel.trim() || effectiveDefaultLabel,
              })
            }
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-bold shadow-sm cursor-pointer disabled:cursor-not-allowed"
          >
            {mode === "edit" ? "Simpan Perubahan" : "Pasang Underbuild"}
          </button>
        </div>
      </div>
    </div>
  );
}
