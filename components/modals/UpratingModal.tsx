"use client";

import { useMemo, useState } from "react";
import type { NetworkLayer, UpratingSpan } from "../../types/spark";
import { calculateRabVolumes, type LayerInputData } from "../../lib/rab/rabMapper";
import { isDualSutmSkutr } from "../../lib/computePoleData";
import { getValidKekuatanTiang, getValidTiangCombo, getValidTinggiTiang } from "../../lib/assetStyles";
import {
  describeUpratingKonduktorLama,
  getTrKabelUkuran,
  getUpratingKonduktorSizes,
  resolveUpratingSideJenis,
  type UpratingPathSegment,
} from "../../lib/uprating";

export interface UpratingModalSegment {
  host: NetworkLayer;
  startIdx: number;
  endIdx: number;
  /** Tiang titik sambung yang sama dengan ujung rentang sebelumnya */
  sharedIdx?: number;
}

interface Props {
  /** Rentang yang di-uprating: 1 layer, atau beberapa layer tersambung (jalur lintas layer) */
  segments: UpratingModalSegment[];
  /** Uprating yang sedang diedit (kosong = buat baru) */
  span?: UpratingSpan;
  onSave: (template: UpratingSpan, ranges: UpratingPathSegment[]) => void;
  onDelete?: (spanId: string) => void;
  onClose: () => void;
}

const formatRp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;

export default function UpratingModal({ segments, span, onSave, onDelete, onClose }: Props) {
  const host = segments[0].host;
  const multi = segments.length > 1;
  const n = host.poles.length;
  const dual = isDualSutmSkutr(host.jenisJaringan);
  const [startIdx, setStartIdx] = useState(Math.min(segments[0].startIdx, segments[0].endIdx));
  const [endIdx, setEndIdx] = useState(Math.max(segments[0].startIdx, segments[0].endIdx));
  // Rentang final per layer (1 layer: dari pilihan Tiang Awal/Akhir; lintas layer: hasil jalur tersambung)
  const ranges: UpratingPathSegment[] = multi
    ? segments.map((s) => ({ layerId: s.host.id, startIdx: s.startIdx, endIdx: s.endIdx, sharedIdx: s.sharedIdx }))
    : [{ layerId: host.id, startIdx, endIdx }];

  const [doKonduktor, setDoKonduktor] = useState<boolean>(span ? Boolean(span.konduktor) : true);
  const [side, setSide] = useState<"TM" | "TR">(span?.konduktor?.side || "TM");
  const sideJenis = resolveUpratingSideJenis(host.jenisJaringan, side);
  const sizes = getUpratingKonduktorSizes(sideJenis);
  const isSutmSide = sideJenis.includes("SUTM");
  const [konduktorJenis, setKonduktorJenis] = useState<"AAAC" | "AAAC/S">(
    span?.konduktor?.konduktorJenis || host.konduktorJenis || "AAAC/S"
  );
  const [ukuran, setUkuran] = useState<number>(() => {
    if (span?.konduktor?.kondukturUkuran) return span.konduktor.kondukturUkuran;
    const cur = dual && (span?.konduktor?.side || "TM") === "TR" ? getTrKabelUkuran(host) : host.kondukturUkuran || 70;
    const bigger = sizes.find((s) => s > cur);
    return bigger ?? sizes[sizes.length - 1] ?? cur;
  });

  const [doTiang, setDoTiang] = useState<boolean>(Boolean(span?.tiang));
  const [material, setMaterial] = useState<"Beton" | "Baja">(
    span?.tiang?.material || (String(host.materialTiang || "").toLowerCase().includes("baja") ? "Baja" : "Beton")
  );
  const [tinggi, setTinggi] = useState<number>(span?.tiang?.tinggi || host.tinggiTiang || 12);
  const [kekuatan, setKekuatan] = useState<number>(span?.tiang?.kekuatan || host.kekuatanTiang || 350);

  const tinggiOptions = getValidTinggiTiang(material);
  const kekuatanOptions = getValidKekuatanTiang(material, tinggi);

  // Jumlah tiang fisik (tiang titik sambung lintas layer dihitung sekali)
  const spanPoleCount = ranges.reduce((acc, r) => acc + (r.endIdx - r.startIdx + 1), 0) - ranges.filter((r) => r.sharedIdx !== undefined).length;
  const gawangCount = ranges.reduce((acc, r) => acc + (r.endIdx - r.startIdx), 0);
  const canKonduktor = gawangCount >= 1;

  // id & waktu final dibuat saat Simpan (event handler), bukan saat render
  const draftSpan: UpratingSpan = {
    id: span?.id || "draft",
    startPoleIdx: startIdx,
    endPoleIdx: endIdx,
    konduktor:
      doKonduktor && canKonduktor
        ? {
            side: dual ? side : undefined,
            konduktorJenis: isSutmSide ? konduktorJenis : undefined,
            kondukturUkuran: sizes.includes(ukuran) ? ukuran : sizes[0] ?? ukuran,
          }
        : undefined,
    tiang: doTiang ? { material, tinggi, kekuatan } : undefined,
    createdAt: span?.createdAt || 0,
    updatedAt: span?.updatedAt || 0,
  };

  // Pratinjau RAB khusus pekerjaan uprating ini (jaringan existing sendiri tidak menambah RAB)
  const draftKey = JSON.stringify({ draftSpan, ranges });
  const preview = useMemo(() => {
    const { draftSpan: sp, ranges: rs } = JSON.parse(draftKey) as { draftSpan: UpratingSpan; ranges: UpratingPathSegment[] };
    if (!sp.konduktor && !sp.tiang) return null;
    const layers = rs
      .map((r) => {
        const h = segments.find((s) => s.host.id === r.layerId)?.host;
        if (!h) return null;
        return {
          ...h,
          upratingSpans: [
            {
              ...sp,
              startPoleIdx: r.startIdx,
              endPoleIdx: r.endIdx,
              sharedPoleIdxs: r.sharedIdx !== undefined ? [r.sharedIdx] : undefined,
            },
          ],
        } as unknown as LayerInputData;
      })
      .filter((l): l is LayerInputData => l !== null);
    return calculateRabVolumes(layers, { includeCommissioning: false, includeTestingDocs: false });
  }, [segments, draftKey]);

  const canSave = Boolean(draftSpan.konduktor || draftSpan.tiang);

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="bg-gradient-to-r from-orange-500 to-amber-600 px-5 py-3.5 flex items-center justify-between text-white shrink-0">
          <div>
            <h3 className="font-extrabold text-sm tracking-wide">⬆ Uprating Jaringan Existing + RAB</h3>
            <p className="text-[11px] text-white/85 truncate">
              {multi ? `Jalur ${segments.length} layer tersambung` : host.label} · {host.jenisJaringan}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3 overflow-y-auto text-xs">
          {/* Rentang tiang */}
          {multi ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1">
              <p className="text-[10px] font-bold text-slate-600 uppercase tracking-wide">Jalur Uprating (lintas layer tersambung)</p>
              {segments.map((s, i) => (
                <div key={`${s.host.id}-${i}`} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-slate-700 truncate">{i + 1}. {s.host.label}</span>
                  <span className="font-mono font-bold text-orange-700 flex-shrink-0">
                    T{Math.min(s.startIdx, s.endIdx) + 1}–T{Math.max(s.startIdx, s.endIdx) + 1}
                  </span>
                </div>
              ))}
            </div>
          ) : (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Tiang Awal</label>
              <select
                value={startIdx}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setStartIdx(Math.min(v, endIdx));
                  if (v > endIdx) setEndIdx(v);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-bold"
              >
                {Array.from({ length: n }, (_, i) => (
                  <option key={i} value={i}>Tiang #{i + 1}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Tiang Akhir</label>
              <select
                value={endIdx}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setEndIdx(Math.max(v, startIdx));
                  if (v < startIdx) setStartIdx(v);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-bold"
              >
                {Array.from({ length: n }, (_, i) => (
                  <option key={i} value={i}>Tiang #{i + 1}</option>
                ))}
              </select>
            </div>
          </div>
          )}
          <p className="text-[10.5px] text-slate-500 -mt-1">
            {spanPoleCount} tiang · {gawangCount} gawang{multi ? "" : ` (T${startIdx + 1}–T${endIdx + 1})`}
          </p>

          {/* Uprating Konduktor */}
          <div className={`rounded-xl border p-3 space-y-2 ${doKonduktor ? "border-orange-300 bg-orange-50/60" : "border-slate-200 bg-slate-50"}`}>
            <label className="flex items-center gap-2 font-extrabold text-orange-900 cursor-pointer">
              <input
                type="checkbox"
                checked={doKonduktor && canKonduktor}
                disabled={!canKonduktor}
                onChange={(e) => setDoKonduktor(e.target.checked)}
                className="accent-orange-600"
              />
              Uprating Konduktor (bongkar lama + pasang baru)
            </label>
            {!canKonduktor && <p className="text-[10.5px] text-slate-500">Pilih minimal 2 tiang untuk uprating konduktor.</p>}
            {doKonduktor && canKonduktor && (
              <>
                {dual && (
                  <div className="flex gap-1.5">
                    {(["TM", "TR"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setSide(s);
                          // Ukuran baru default: satu tingkat di atas ukuran lama sisi tersebut
                          const cur = s === "TR" ? getTrKabelUkuran(host) : host.kondukturUkuran || 70;
                          const sz = getUpratingKonduktorSizes(resolveUpratingSideJenis(host.jenisJaringan, s));
                          setUkuran(sz.find((x) => x > cur) ?? sz[sz.length - 1] ?? cur);
                        }}
                        className={`flex-1 py-1 rounded-lg border font-bold cursor-pointer ${
                          side === s ? "bg-orange-600 text-white border-orange-600" : "bg-white text-orange-800 border-orange-200"
                        }`}
                      >
                        Sisi {s === "TM" ? "TM (SUTM)" : "TR (SKUTR)"}
                      </button>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-slate-600">
                  Konduktor lama: <b>{describeUpratingKonduktorLama(host, sideJenis)}</b>
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {isSutmSide && (
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Jenis Baru</label>
                      <select
                        value={konduktorJenis}
                        onChange={(e) => setKonduktorJenis(e.target.value as "AAAC" | "AAAC/S")}
                        className="w-full rounded-lg border border-orange-200 bg-white px-2 py-1 font-bold"
                      >
                        <option value="AAAC/S">AAAC/S</option>
                        <option value="AAAC">AAAC</option>
                      </select>
                    </div>
                  )}
                  <div className={isSutmSide ? "" : "col-span-2"}>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Ukuran Baru</label>
                    <select
                      value={sizes.includes(ukuran) ? ukuran : sizes[0]}
                      onChange={(e) => setUkuran(Number(e.target.value))}
                      className="w-full rounded-lg border border-orange-200 bg-white px-2 py-1 font-bold"
                    >
                      {sizes.map((sz) => (
                        <option key={sz} value={sz}>{sz} mm²</option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Uprating Tiang */}
          <div className={`rounded-xl border p-3 space-y-2 ${doTiang ? "border-amber-300 bg-amber-50/60" : "border-slate-200 bg-slate-50"}`}>
            <label className="flex items-center gap-2 font-extrabold text-amber-900 cursor-pointer">
              <input type="checkbox" checked={doTiang} onChange={(e) => setDoTiang(e.target.checked)} className="accent-amber-600" />
              Uprating Tiang (tiang &amp; konstruksi semuanya baru)
            </label>
            {doTiang && (
              <>
                <p className="text-[11px] text-slate-600">
                  Tiang lama: <b>{host.materialTiang || "Beton"} {host.tinggiTiang || "-"} m / {host.kekuatanTiang || "-"} daN</b> — dibongkar
                  beserta cross arm &amp; isolatornya, diganti tiang &amp; konstruksi baru.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={material}
                    onChange={(e) => {
                      const m = e.target.value as "Beton" | "Baja";
                      const combo = getValidTiangCombo(m, tinggi, kekuatan);
                      setMaterial(combo.material as "Beton" | "Baja");
                      setTinggi(combo.tinggi);
                      setKekuatan(combo.kekuatan);
                    }}
                    className="rounded-lg border border-amber-200 bg-white px-2 py-1 font-bold"
                  >
                    <option value="Beton">Beton</option>
                    <option value="Baja">Baja</option>
                  </select>
                  <select
                    value={tinggi}
                    onChange={(e) => {
                      const t = Number(e.target.value);
                      const combo = getValidTiangCombo(material, t, kekuatan);
                      setTinggi(combo.tinggi);
                      setKekuatan(combo.kekuatan);
                    }}
                    className="rounded-lg border border-amber-200 bg-white px-2 py-1 font-bold"
                  >
                    {tinggiOptions.map((t) => (
                      <option key={t} value={t}>{t} m</option>
                    ))}
                  </select>
                  <select
                    value={kekuatan}
                    onChange={(e) => setKekuatan(Number(e.target.value))}
                    className="rounded-lg border border-amber-200 bg-white px-2 py-1 font-bold"
                  >
                    {kekuatanOptions.map((k) => (
                      <option key={k} value={k}>{k} daN</option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </div>

          {/* Pratinjau RAB */}
          {preview && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[10.5px] font-extrabold text-slate-700">
                <span>PRE-VIEW RAB UPRATING</span>
                <span className="text-emerald-700">{formatRp(preview.grandTotalWithBongkarPerbaikan ?? preview.grandTotal)}</span>
              </div>
              <div className="max-h-32 overflow-y-auto space-y-0.5 text-[10.5px] text-slate-600">
                {[
                  ...(preview.bongkarItems || []).map((it) => ({ sheet: "bongkar", it })),
                  ...preview.items.map((it) => ({ sheet: "pasang", it })),
                ].map(({ sheet, it }) => (
                  <div key={`${sheet}-${it.row}`} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      <span className="font-bold uppercase text-[9px] px-1 py-0.5 rounded bg-slate-200 text-slate-700 mr-1">{sheet}</span>
                      {it.description}
                    </span>
                    <span className="font-mono font-bold shrink-0">
                      {it.totalVolume} {it.satuan}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={!canSave}
              onClick={() => {
                const now = Date.now();
                onSave(
                  {
                    ...draftSpan,
                    id: span?.id || `upr_${now}_${Math.random().toString(36).slice(2, 7)}`,
                    createdAt: span?.createdAt || now,
                    updatedAt: now,
                  },
                  ranges
                );
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-orange-500 to-amber-600 text-white font-bold text-xs shadow-md disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              💾 Simpan Uprating &amp; Masukkan RAB
            </button>
            {span && onDelete && (
              <button
                type="button"
                onClick={() => onDelete(span.id)}
                className="py-2.5 px-3.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-600 font-bold text-xs cursor-pointer"
              >
                🗑️ Hapus
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs cursor-pointer"
            >
              Batal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
