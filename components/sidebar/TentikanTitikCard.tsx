"use client";

import { SnapInfo } from "../../types/spark";

interface Props {
  mode: "start" | "end" | null;
  hasStartPos?: boolean;
  startCoord?: [number, number] | null;
  hasEndPos?: boolean;
  endCoord?: [number, number] | null;
  snapStart: SnapInfo | null;
  snapEnd: SnapInfo | null;
  onSetStart: () => void;
  onSetEnd: () => void;
  onClearStart: () => void;
  onClearEnd: () => void;
  isUnderbuildSelected?: boolean;
  onPickUnderbuildSpan?: () => void;
}

export default function TentikanTitikCard({
  mode,
  hasStartPos,
  startCoord,
  hasEndPos,
  endCoord,
  snapStart,
  snapEnd,
  onSetStart,
  onSetEnd,
  onClearStart,
  onClearEnd,
  isUnderbuildSelected = false,
  onPickUnderbuildSpan,
}: Props) {
  const startReady = hasStartPos ?? Boolean(startCoord || snapStart);
  const endReady = hasEndPos ?? Boolean(endCoord || snapEnd);

  if (isUnderbuildSelected) {
    return (
      <div className="rounded-2xl overflow-hidden shadow-sm border border-blue-200">
        <div className="bg-gradient-to-r from-blue-700 to-indigo-700 px-4 py-3 flex items-center justify-between gap-2.5">
          <span className="text-white font-bold text-sm tracking-wide">🔌 Rentang Underbuild</span>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/20 text-white">
            Ikut Tiang
          </span>
        </div>
        <div className="bg-white p-4 space-y-2.5">
          <p className="text-[11px] text-slate-600 leading-snug">
            Silahkan pilih <b>rentang jaringan</b> yang akan underbuild dengan mengklik <b>Tiang Awal</b> dan <b>Tiang Akhir</b> pada peta.
          </p>
          {onPickUnderbuildSpan && (
            <button
              type="button"
              onClick={onPickUnderbuildSpan}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition cursor-pointer"
            >
              🔌 Pilih Rentang Tiang di Peta
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl overflow-hidden shadow-sm border border-slate-200/80">
      <div className="bg-gradient-to-r from-slate-700 to-slate-800 px-4 py-3 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-6 h-6 rounded-lg bg-white/15 flex items-center justify-center flex-shrink-0">
            <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </div>
          <span className="text-white font-bold text-sm tracking-wide">Tentukan Titik</span>
        </div>
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${startReady ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/30" : "bg-amber-400/20 text-amber-200 border border-amber-300/40"}`}>
          {startReady ? "Start Siap ✓" : "Wajib Start Dulu"}
        </span>
      </div>

      <div className="bg-white p-4 flex flex-col gap-2">
        {/* Titik Awal (Wajib sebelum Titik Akhir) */}
        <button
          type="button"
          onClick={onSetStart}
          className={`w-full py-2.5 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 ${
            mode === "start"
              ? "bg-gradient-to-r from-amber-400 to-yellow-400 text-amber-900 shadow-md shadow-amber-200/50 ring-2 ring-amber-300"
              : startReady
                ? "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-500/20 hover:shadow-emerald-500/35 hover:-translate-y-0.5 active:translate-y-0"
                : "bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/20 hover:shadow-blue-500/35 hover:-translate-y-0.5 active:translate-y-0"
          }`}
        >
          <span className="text-base">📍</span>
          {mode === "start"
            ? "Menunggu klik peta (Start)..."
            : startReady
              ? "1. Ubah Titik Awal (Start)"
              : "1. Set Titik Awal (Start — Wajib)"}
        </button>

        {!startReady && (
          <div className="px-3 py-2 rounded-xl text-[11px] font-semibold bg-amber-50 border border-amber-200 text-amber-800 leading-snug">
            ⚠️ Tentukan <b>Titik Awal (Start)</b> terlebih dahulu. Titik start ini akan otomatis diberi label <b>Titik Pengambilan</b> pada gambar skematik.
          </div>
        )}

        {snapStart ? (
          <div className={`flex items-center gap-2 px-3 py-2 rounded-xl text-[11px] font-semibold border ${snapStart.isMidLine ? "bg-teal-50 border-teal-200 text-teal-700" : "bg-emerald-50 border-emerald-200 text-emerald-700"}`}>
            <span>{snapStart.isMidLine ? "⑂" : "⚡"}</span>
            <div className="flex-1 min-w-0">
              <div className="truncate">{snapStart.isMidLine ? "Cabang dari" : "Snap Start ke"} <b>{snapStart.label}</b></div>
              {snapStart.sisipConfig && (
                <div className="text-[10px] font-bold text-indigo-700">
                  Sisip Tiang ({snapStart.sisipConfig.material} {snapStart.sisipConfig.tinggi}m / {snapStart.sisipConfig.kekuatan} daN)
                </div>
              )}
              <div className="text-[10px] opacity-80">Label skematik: Titik Pengambilan</div>
            </div>
            <button type="button" onClick={onClearStart} title="Hapus Titik Awal" className="w-4 h-4 rounded-full bg-slate-200 hover:bg-red-200 text-slate-500 hover:text-red-600 flex items-center justify-center text-[9px] font-black transition-colors flex-shrink-0">✕</button>
          </div>
        ) : startReady && startCoord ? (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl text-[11px] font-semibold border bg-emerald-50 border-emerald-200 text-emerald-800">
            <span>📍</span>
            <div className="flex-1 min-w-0">
              <div className="truncate font-mono text-[10px]">{startCoord[0].toFixed(5)}, {startCoord[1].toFixed(5)}</div>
              <div className="text-[10px] text-emerald-700 font-bold">Label skematik: Titik Pengambilan</div>
            </div>
            <button type="button" onClick={onClearStart} title="Hapus Titik Awal" className="w-4 h-4 rounded-full bg-slate-200 hover:bg-red-200 text-slate-500 hover:text-red-600 flex items-center justify-center text-[9px] font-black transition-colors flex-shrink-0">✕</button>
          </div>
        ) : null}

        {/* Titik Akhir (Terkunci sebelum Start diisi) */}
        <button
          type="button"
          onClick={onSetEnd}
          disabled={!startReady}
          title={!startReady ? "Tentukan Titik Awal (Start) terlebih dahulu" : "Klik untuk memilih titik akhir jaringan di peta"}
          className={`w-full py-2.5 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 ${
            !startReady
              ? "bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed"
              : mode === "end"
                ? "bg-gradient-to-r from-amber-400 to-yellow-400 text-amber-900 shadow-md shadow-amber-200/50 ring-2 ring-amber-300"
                : "bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/20 hover:shadow-blue-500/35 hover:-translate-y-0.5 active:translate-y-0"
          }`}
        >
          <span className="text-base">🏁</span>
          {!startReady
            ? "2. Set Titik Akhir (Set Start dulu)"
            : mode === "end"
              ? "Menunggu klik peta (Akhir)..."
              : endReady
                ? "2. Ubah Titik Akhir"
                : "2. Set Titik Akhir"}
        </button>

        {snapEnd ? (
          <div className={`flex items-center gap-2 px-3 py-2 rounded-xl text-[11px] font-semibold border ${snapEnd.isMidLine ? "bg-teal-50 border-teal-200 text-teal-700" : "bg-emerald-50 border-emerald-200 text-emerald-700"}`}>
            <span>{snapEnd.isMidLine ? "⑂" : "⚡"}</span>
            <div className="flex-1 min-w-0">
              <div className="truncate">{snapEnd.isMidLine ? "Cabang dari" : "Snap ke"} <b>{snapEnd.label}</b></div>
              {snapEnd.sisipConfig && (
                <div className="text-[10px] font-bold text-indigo-700">
                  Sisip Tiang ({snapEnd.sisipConfig.material} {snapEnd.sisipConfig.tinggi}m / {snapEnd.sisipConfig.kekuatan} daN)
                </div>
              )}
            </div>
            <button type="button" onClick={onClearEnd} title="Hapus Titik Akhir" className="w-4 h-4 rounded-full bg-slate-200 hover:bg-red-200 text-slate-500 hover:text-red-600 flex items-center justify-center text-[9px] font-black transition-colors flex-shrink-0">✕</button>
          </div>
        ) : endReady && endCoord ? (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl text-[11px] font-semibold border bg-slate-50 border-slate-200 text-slate-700">
            <span>🏁</span>
            <span className="flex-1 truncate font-mono text-[10px]">{endCoord[0].toFixed(5)}, {endCoord[1].toFixed(5)}</span>
            <button type="button" onClick={onClearEnd} title="Hapus Titik Akhir" className="w-4 h-4 rounded-full bg-slate-200 hover:bg-red-200 text-slate-500 hover:text-red-600 flex items-center justify-center text-[9px] font-black transition-colors flex-shrink-0">✕</button>
          </div>
        ) : null}

        <p className="text-[10px] text-slate-400 text-center pt-1">Klik dekat ujung atau tengah jaringan untuk sambung otomatis</p>
      </div>
    </div>
  );
}
