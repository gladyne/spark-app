"use client";
import { useState, useEffect, useMemo } from "react";
import type { AffiliatedKonstruksiEntry } from "../../lib/computePoleData";

interface Props {
  poleTitle?: string;
  entries: AffiliatedKonstruksiEntry[];
  onSave: (valuesByKey: Record<string, string | undefined>) => void;
  onClose: () => void;
}

function getBaseOptions(jenisJaringan: string): { value: string; label: string }[] {
  if (jenisJaringan.includes("SUTM")) {
    return [
      { value: "A1", label: "A1 – Tiang Lurus" },
      { value: "A2", label: "A2 – Tiang Belok Ringan (10–30°)" },
      { value: "A3", label: "A3 – Tiang Tarik / Ujung" },
      { value: "A3 Pole", label: "A3 Pole – Tiang Ujung" },
      { value: "A3 Branch", label: "A3 Branch – Tiang Cabang" },
      { value: "B3", label: "B3 – Gawang Panjang (≥70m)" },
      { value: "2xA3", label: "2xA3 – Tiang Belok Berat (>30°)" },
    ];
  }
  if (jenisJaringan.includes("SKUTR") || jenisJaringan.includes("Underbuild")) {
    return [
      { value: "FDE", label: "FDE – Fix Dead End (Tiang Awal)" },
      { value: "S", label: "S – Suspension Assembly" },
      { value: "LA", label: "LA – Large Angle Assembly" },
      { value: "BDL+DE", label: "BDL+DE – Bundle End + Dead End (Tiang Akhir)" },
      { value: "S+FDE", label: "S+FDE – Suspension + Fix Dead End" },
      { value: "LA+FDE", label: "LA+FDE – Large Angle + Fix Dead End" },
      { value: "FDE+FDE", label: "FDE+FDE – Double Fix Dead End" },
    ];
  }
  if (jenisJaringan === "SKUTM") {
    return [
      { value: "Trm", label: "Trm – Terminasi" },
      { value: "2xTrm", label: "2xTrm – Double Terminasi (500m / 1000m)" },
      { value: "LA", label: "LA – Large Angle (5–75°)" },
      { value: "S", label: "S – Suspension" },
    ];
  }
  if (jenisJaringan === "SKTM" || jenisJaringan === "SKTR") {
    return [
      { value: "TRM", label: "TRM – Terminasi (Ujung Kabel)" },
      { value: "JNT", label: "JNT – Jointing (Sambungan Tengah)" },
    ];
  }
  return [];
}

function getOptionsForEntry(entry: AffiliatedKonstruksiEntry): { value: string; label: string }[] {
  const opts =
    entry.role === "gardu-pole2"
      ? [
          ...getBaseOptions("SUTM"),
          ...getBaseOptions("SKUTR").filter((o) => o.value !== "LA"),
        ]
      : [...getBaseOptions(entry.jenisJaringan)];
  const extras = [entry.computedShort, entry.overrideValue].filter((v): v is string => Boolean(v));
  extras.forEach((v) => {
    if (!opts.some((o) => o.value === v)) {
      opts.unshift({ value: v, label: v });
    }
  });
  return opts;
}

function getBadgeStyle(entry: AffiliatedKonstruksiEntry): string {
  if (entry.role === "gardu-pole2") {
    return "bg-purple-50 text-purple-800 border-purple-200";
  }
  if (entry.badge.includes("Underbuild")) {
    return "bg-emerald-50 text-emerald-700 border-emerald-200";
  }
  if (entry.badge.includes("Cabang") || entry.badge.includes("Induk")) {
    return "bg-purple-50 text-purple-700 border-purple-200";
  }
  if (entry.role === "tm" || entry.jenisJaringan.includes("SUTM") || entry.jenisJaringan === "SKUTM") {
    return "bg-blue-50 text-blue-700 border-blue-200";
  }
  return "bg-orange-50 text-orange-700 border-orange-200";
}

export default function KonstruksiModal({ poleTitle, entries, onSave, onClose }: Props) {
  const initialMap = useMemo(() => {
    const rec: Record<string, string> = {};
    entries.forEach((e) => {
      rec[e.key] = e.overrideValue ?? e.computedShort;
    });
    return rec;
  }, [entries]);

  const [draftValues, setDraftValues] = useState<Record<string, string>>(initialMap);

  useEffect(() => {
    setDraftValues(initialMap);
  }, [initialMap]);

  if (entries.length === 0) return null;

  const anyOverridden = entries.some((e) => e.overrideValue !== undefined);
  const hasAnyChange = entries.some((e) => (draftValues[e.key] ?? e.computedShort) !== (e.overrideValue ?? e.computedShort));

  const handleSave = () => {
    const out: Record<string, string | undefined> = {};
    entries.forEach((e) => {
      const chosen = draftValues[e.key] ?? e.computedShort;
      out[e.key] = chosen === e.computedShort ? undefined : chosen;
    });
    onSave(out);
  };

  const handleResetAll = () => {
    const out: Record<string, string | undefined> = {};
    entries.forEach((e) => {
      out[e.key] = undefined;
    });
    onSave(out);
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-md rounded-2xl border border-orange-200 bg-white p-5 shadow-2xl">
        <div className="mb-3 flex items-start justify-between border-b pb-2">
          <div>
            <h3 className="text-base font-extrabold text-orange-800">⚙️ Edit Konstruksi Tiang</h3>
            <p className="text-[11px] text-gray-500">
              {poleTitle || `${entries.length} jaringan terafiliasi pada titik ini`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-0.5 text-sm font-bold text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            title="Tutup"
          >
            ✕
          </button>
        </div>

        <div className="mb-4 flex max-h-[58vh] flex-col gap-3 overflow-y-auto pr-1">
          {entries.map((entry) => {
            const options = getOptionsForEntry(entry);
            const currentVal = draftValues[entry.key] ?? entry.computedShort;
            const isOverridden = entry.overrideValue !== undefined;
            const isModified = currentVal !== (entry.overrideValue ?? entry.computedShort);

            return (
              <div
                key={entry.key}
                className="rounded-xl border border-gray-200 bg-gray-50/80 p-3"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${getBadgeStyle(entry)}`}>
                    {entry.badge}
                  </span>
                  {(isOverridden || currentVal !== entry.computedShort || isModified) && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraftValues((prev) => ({ ...prev, [entry.key]: entry.computedShort }))
                      }
                      className="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-gray-600 hover:bg-gray-100"
                      title="Kembalikan ke otomatis"
                    >
                      ↩ Auto
                    </button>
                  )}
                </div>

                {entries.length > 1 && (
                  <p className="mb-1.5 truncate text-[11px] font-semibold text-gray-600" title={entry.layerLabel}>
                    {entry.layerLabel}
                  </p>
                )}

                <div className="mb-2 flex items-center justify-between rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs">
                  <span className="text-[10px] font-bold uppercase text-gray-400">Otomatis</span>
                  <span className="font-bold text-gray-700">
                    {entry.computedShort}
                    {entry.computedLong && entry.computedLong !== entry.computedShort && (
                      <span className="ml-1 text-[11px] font-normal text-gray-400">
                        – {entry.computedLong.replace(/\s*\(.*?\)\s*/g, "").trim()}
                      </span>
                    )}
                  </span>
                </div>

                {isOverridden && (
                  <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-1 text-[11px] font-semibold text-orange-700">
                    <span>✏️</span>
                    <span>Override aktif: <strong>{entry.overrideValue}</strong></span>
                  </div>
                )}

                <select
                  className="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm text-gray-800 outline-none focus:ring-2 focus:ring-orange-400"
                  value={currentVal}
                  onChange={(e) =>
                    setDraftValues((prev) => ({ ...prev, [entry.key]: e.target.value }))
                  }
                >
                  {options.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={!hasAnyChange}
            className={`flex-1 rounded-lg py-2 text-sm font-bold shadow-sm transition-all ${
              hasAnyChange
                ? "bg-orange-600 text-white hover:bg-orange-700"
                : "cursor-not-allowed bg-gray-200 text-gray-400"
            }`}
          >
            Simpan{entries.length > 1 ? " Semua" : ""}
          </button>
          {anyOverridden && (
            <button
              type="button"
              onClick={handleResetAll}
              className="flex-1 rounded-lg bg-gray-100 py-2 text-sm font-bold text-gray-700 shadow-sm hover:bg-gray-200"
            >
              ↩ Reset{entries.length > 1 ? " Semua" : ""}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-lg bg-red-50 py-2 text-sm font-bold text-red-600 shadow-sm hover:bg-red-100"
          >
            Batal
          </button>
        </div>
      </div>
    </div>
  );
}
