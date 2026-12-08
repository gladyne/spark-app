"use client";

import { useState } from "react";
import type { MapNoteColor } from "../../types/spark";
import { MAP_NOTE_COLOR_LIST } from "../../lib/mapNoteStyles";

export interface NoteDraftState {
  id?: string;
  lat: number;
  lng: number;
  rawClickLatLng?: [number, number];
  targetLabel?: string;
  text: string;
  color: MapNoteColor;
  offsetX: number;
  offsetY: number;
}

interface Props {
  draft: NoteDraftState;
  onSave: (payload: {
    id?: string;
    lat: number;
    lng: number;
    targetLabel?: string;
    text: string;
    color: MapNoteColor;
    offsetX: number;
    offsetY: number;
  }) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}

export default function NoteModal({ draft, onSave, onDelete, onClose }: Props) {
  const [text, setText] = useState(draft.text);
  const [color, setColor] = useState<MapNoteColor>(draft.color);
  const [useSnapped, setUseSnapped] = useState(true);

  const activeLat =
    !useSnapped && draft.rawClickLatLng ? draft.rawClickLatLng[0] : draft.lat;
  const activeLng =
    !useSnapped && draft.rawClickLatLng ? draft.rawClickLatLng[1] : draft.lng;
  const activeTargetLabel =
    !useSnapped && draft.rawClickLatLng ? "Titik Peta" : draft.targetLabel;

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    onSave({
      id: draft.id,
      lat: activeLat,
      lng: activeLng,
      targetLabel: activeTargetLabel,
      text: trimmed,
      color,
      offsetX: draft.offsetX,
      offsetY: draft.offsetY,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-amber-200 overflow-hidden"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-amber-500 to-orange-500 px-5 py-3.5 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <span className="text-lg">📝</span>
            <div>
              <h3 className="font-extrabold text-sm tracking-wide">
                {draft.id ? "Edit Catatan Gambar" : "Tambah Box Catatan Titik"}
              </h3>
              <p className="text-[11px] text-amber-100">
                Catatan untuk pembaca gambar lain di titik ini
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4">
          {/* Info Titik */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 truncate">
                📍 {activeTargetLabel || "Titik Peta"}
              </span>
              <span className="text-[11px] font-mono text-slate-500 flex-shrink-0">
                {activeLat.toFixed(6)}, {activeLng.toFixed(6)}
              </span>
            </div>
            {draft.rawClickLatLng && (
              <button
                type="button"
                onClick={() => setUseSnapped((v) => !v)}
                className="self-start text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                {useSnapped
                  ? "Tertaut ke tiang terdekat • Klik untuk pakai titik klik bebas"
                  : "Memakai titik klik bebas • Klik untuk tautkan ke tiang terdekat"}
              </button>
            )}
          </div>

          {/* Kategori / Warna Box */}
          <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-2">
              Jenis / Warna Box
            </label>
            <div className="grid grid-cols-2 gap-2">
              {MAP_NOTE_COLOR_LIST.map((spec) => {
                const isSelected = color === spec.key;
                return (
                  <button
                    key={spec.key}
                    type="button"
                    onClick={() => setColor(spec.key)}
                    style={{
                      backgroundColor: isSelected ? spec.bgHex : "#f8fafc",
                      borderColor: isSelected ? spec.borderHex : "#e2e8f0",
                      color: isSelected ? spec.textHex : "#475569",
                    }}
                    className={`px-3 py-2 rounded-xl border-2 text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                      isSelected ? "shadow-sm" : "hover:bg-slate-100"
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                      style={{ backgroundColor: spec.badgeBgHex }}
                    />
                    <span className="truncate">{spec.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Isi Catatan */}
          <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1.5">
              Isi Catatan / Arahan Titik
            </label>
            <textarea
              autoFocus
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder="Contoh: Ganti tiang eksisting 9m ke 12m, pasang schoor arah utara, atau perhatikan jarak aman pohon..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400 resize-y min-h-[86px]"
            />
            <p className="text-[10px] text-slate-400 mt-1">
              Tip: Tekan <kbd className="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded">Ctrl</kbd> + <kbd className="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded">Enter</kbd> untuk menyimpan cepat. Box bisa di-drag di peta.
            </p>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={!text.trim()}
              className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-bold text-xs shadow-md disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-all"
            >
              💾 Simpan Catatan
            </button>
            {draft.id && onDelete && (
              <button
                type="button"
                onClick={() => onDelete(draft.id!)}
                className="py-2.5 px-3.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-600 font-bold text-xs cursor-pointer transition-all"
              >
                🗑️ Hapus
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs cursor-pointer transition-all"
            >
              Batal
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
