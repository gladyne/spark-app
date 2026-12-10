"use client";

import { useState } from "react";
import type {
  MapNoteColor,
  MapNoteWorkType,
  OutletBaruRabConfig,
  RehabInletRabConfig,
  RehabPhbtrRabConfig,
  SpecialWorkType,
} from "../../types/spark";
import { getMapNoteWorkMeta, MAP_NOTE_COLOR_LIST, SPECIAL_WORK_ICON } from "../../lib/mapNoteStyles";
import {
  buildOutletBaruRabEntries,
  buildRehabInletRabEntries,
  buildRehabPhbtrRabEntries,
  createDefaultOutletBaruConfig,
  createDefaultRehabInletConfig,
  createDefaultRehabPhbtrConfig,
  getRehabPhbtrDefaultText,
  REHAB_PHBTR_ALASAN_OPTIONS,
  OUTLET_JOINT_ALCU_PER_JURUSAN,
  OUTLET_NYY_M_PER_JURUSAN,
  getOutletJointAlCuQty,
  sanitizeNoteTargetLabel,
} from "../../lib/rab/specialWorkRab";
import { RAB_CATALOG_BY_ROW } from "../../lib/rab/rabCatalogData";

export interface NoteDraftState {
  id?: string;
  lat: number;
  lng: number;
  rawClickLatLng?: [number, number];
  targetLabel?: string;
  text: string;
  color: MapNoteColor;
  workType?: MapNoteWorkType;
  works?: SpecialWorkType[];
  outletBaru?: OutletBaruRabConfig;
  rehabInlet?: RehabInletRabConfig;
  rehabPhbtr?: RehabPhbtrRabConfig;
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
    workType: MapNoteWorkType;
    works: SpecialWorkType[];
    outletBaru?: OutletBaruRabConfig;
    rehabInlet?: RehabInletRabConfig;
    rehabPhbtr?: RehabPhbtrRabConfig;
    offsetX: number;
    offsetY: number;
  }) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}

const NYY_SIZES: (50 | 70 | 95 | 120 | 150)[] = [50, 70, 95, 120, 150];

/** Keterangan label otomatis untuk gabungan usulan pekerjaan, mis. "Penambahan 1 Outlet / Jurusan Baru + Rehab PHB TR (Keropos)". */
function buildAutoWorksText(
  works: SpecialWorkType[],
  outletBaru: OutletBaruRabConfig,
  rehabPhbtr: RehabPhbtrRabConfig
): string {
  return works
    .map((w) =>
      w === "outlet-baru"
        ? `Penambahan ${outletBaru.jumlahJurusan || 1} Outlet / Jurusan Baru`
        : w === "rehab-inlet"
        ? "Rehab Inlet Gardu"
        : getRehabPhbtrDefaultText(rehabPhbtr)
    )
    .join(" + ");
}

/** True bila teks masih kosong / hasil otomatis (belum diketik manual oleh pengguna). */
function isAutoWorksText(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  return t
    .split(" + ")
    .every((part) => /^Penambahan .*Outlet/.test(part) || /^Rehab Inlet/.test(part) || /^Rehab PHB TR/.test(part));
}
const formatRp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;

export default function NoteModal({ draft, onSave, onDelete, onClose }: Props) {
  // Satu titik bisa memuat beberapa usulan pekerjaan sekaligus (mis. Outlet Baru + Rehab PHB TR)
  const initialWorks: SpecialWorkType[] =
    draft.works && draft.works.length > 0
      ? draft.works
      : draft.workType && draft.workType !== "note"
      ? [draft.workType]
      : [];
  const [works, setWorks] = useState<SpecialWorkType[]>(initialWorks);
  const workType: MapNoteWorkType = works.length > 0 ? works[0] : "note";
  const [text, setText] = useState(() => {
    if (draft.text) return draft.text;
    return buildAutoWorksText(
      initialWorks,
      draft.outletBaru || createDefaultOutletBaruConfig(),
      draft.rehabPhbtr || createDefaultRehabPhbtrConfig()
    );
  });
  const [color, setColor] = useState<MapNoteColor>(
    draft.color || getMapNoteWorkMeta(initialWorks[0] || "note").defaultColor
  );
  const [outletBaru, setOutletBaru] = useState<OutletBaruRabConfig>(
    () => draft.outletBaru || createDefaultOutletBaruConfig()
  );
  const [rehabInlet, setRehabInlet] = useState<RehabInletRabConfig>(
    () => draft.rehabInlet || createDefaultRehabInletConfig()
  );
  const [rehabPhbtr, setRehabPhbtr] = useState<RehabPhbtrRabConfig>(
    () => draft.rehabPhbtr || createDefaultRehabPhbtrConfig()
  );
  const [useSnapped, setUseSnapped] = useState(true);

  // Ubah konfigurasi Rehab PHB TR; label otomatis ikut alasan selama belum diketik manual
  const updateRehabPhbtr = (next: RehabPhbtrRabConfig) => {
    if (isAutoWorksText(text)) {
      setText(buildAutoWorksText(works, outletBaru, next));
    }
    setRehabPhbtr(next);
  };

  const activeLat =
    !useSnapped && draft.rawClickLatLng ? draft.rawClickLatLng[0] : draft.lat;
  const activeLng =
    !useSnapped && draft.rawClickLatLng ? draft.rawClickLatLng[1] : draft.lng;
  const activeTargetLabel =
    !useSnapped && draft.rawClickLatLng
      ? undefined
      : sanitizeNoteTargetLabel(draft.targetLabel);

  // "Catatan Biasa" menghapus semua pekerjaan; pekerjaan lain bisa dicentang lebih dari satu
  const handleSelectWorkType = (next: MapNoteWorkType) => {
    const nextWorks: SpecialWorkType[] =
      next === "note"
        ? []
        : works.includes(next)
        ? works.filter((w) => w !== next)
        : [...works, next];
    setWorks(nextWorks);
    setColor(getMapNoteWorkMeta(nextWorks[0] || "note").defaultColor);
    if (isAutoWorksText(text)) {
      setText(buildAutoWorksText(nextWorks, outletBaru, rehabPhbtr));
    }
  };

  const previewEntries = [
    ...(works.includes("outlet-baru") ? buildOutletBaruRabEntries(outletBaru) : []),
    ...(works.includes("rehab-inlet") ? buildRehabInletRabEntries(rehabInlet) : []),
    ...(works.includes("rehab-phbtr") ? buildRehabPhbtrRabEntries(rehabPhbtr) : []),
  ];

  const previewTotal = previewEntries.reduce((acc, ent) => {
    const cat = RAB_CATALOG_BY_ROW.get(ent.row);
    if (!cat) return acc;
    const rate =
      ent.sheet === "bongkar"
        ? (cat.harga_satuan_upah || 0) * 0.6
        : ent.sheet === "perbaikan"
        ? (cat.harga_satuan_upah || 0) * 0.4
        : (cat.harga_satuan_bahan || 0) + (cat.harga_satuan_upah || 0);
    return acc + ent.qty * rate;
  }, 0);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const fallbackText = buildAutoWorksText(works, outletBaru, rehabPhbtr);
    const trimmed = (text.trim() || fallbackText).trim();
    if (!trimmed) return;
    onSave({
      id: draft.id,
      lat: activeLat,
      lng: activeLng,
      targetLabel: activeTargetLabel,
      text: trimmed,
      color,
      workType,
      works,
      outletBaru: works.includes("outlet-baru") ? outletBaru : undefined,
      rehabInlet: works.includes("rehab-inlet") ? rehabInlet : undefined,
      rehabPhbtr: works.includes("rehab-phbtr") ? rehabPhbtr : undefined,
      offsetX: draft.offsetX,
      offsetY: draft.offsetY,
    });
  };

  const headerTheme =
    workType === "outlet-baru"
      ? "from-emerald-600 to-teal-700"
      : workType === "rehab-inlet"
      ? "from-sky-600 to-blue-700"
      : workType === "rehab-phbtr"
      ? "from-rose-600 to-red-700"
      : "from-amber-500 to-orange-500";

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className={`bg-gradient-to-r ${headerTheme} px-5 py-3.5 flex items-center justify-between text-white shrink-0`}>
          <div className="flex items-center gap-2">
            <span className="text-lg">
              {works.length > 0 ? works.map((w) => SPECIAL_WORK_ICON[w]).join("") : "📝"}
            </span>
            <div>
              <h3 className="font-extrabold text-sm tracking-wide">
                {works.length > 1
                  ? `Usulan ${works.length} Pekerjaan + RAB`
                  : workType === "outlet-baru"
                  ? "Tambah Outlet / Jurusan Baru + RAB"
                  : workType === "rehab-inlet"
                  ? "Rehab Inlet Gardu + RAB"
                  : workType === "rehab-phbtr"
                  ? "Rehab PHB TR + RAB (Bongkar Pasang)"
                  : draft.id
                  ? "Edit Catatan Gambar"
                  : "Tambah Box Catatan / Pekerjaan Titik"}
              </h3>
              <p className="text-[11px] text-white/85">
                Simbol &amp; callout note di peta, sekaligus masuk kalkulasi RAB KHS 2026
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

        <div className="p-4 flex flex-col gap-3.5 overflow-y-auto">
          <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1.5">
              Jenis Penanda Titik <span className="normal-case tracking-normal font-semibold text-slate-400">(pekerjaan bisa dipilih lebih dari satu)</span>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(
                [
                  { id: "note", label: "📝 Catatan Biasa", cls: "border-amber-500 bg-amber-50 text-amber-800" },
                  { id: "outlet-baru", label: "⚡ +Outlet Baru", cls: "border-emerald-600 bg-emerald-50 text-emerald-800" },
                  { id: "rehab-inlet", label: "🔧 Rehab Inlet", cls: "border-sky-600 bg-sky-50 text-sky-800" },
                  { id: "rehab-phbtr", label: "🔩 Rehab PHBTR", cls: "border-rose-600 bg-rose-50 text-rose-800" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectWorkType(tab.id)}
                  className={`px-2 py-2 rounded-xl border-2 text-[11px] font-bold cursor-pointer transition ${
                    (tab.id === "note" ? works.length === 0 : works.includes(tab.id))
                      ? tab.cls
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 truncate">
                📍 {activeTargetLabel || "Lokasi Catatan"}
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
                  ? "Tertaut ke tiang/gardu terdekat • Klik untuk pakai titik klik bebas"
                  : "Memakai titik klik bebas • Klik untuk tautkan ke tiang terdekat"}
              </button>
            )}
          </div>

          {works.includes("outlet-baru") && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold text-emerald-900">
                  Konfigurasi RAB Penambahan Outlet / Jurusan Baru
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const j = outletBaru.jumlahJurusan || 1;
                    setOutletBaru({
                      ...outletBaru,
                      panjangKabelM: j * OUTLET_NYY_M_PER_JURUSAN,
                      sepatuKabelCuQty: j * 4,
                      sistimKumisanQty: j,
                      fixedDeadEndQty: j,
                      jointAlCuQty: j * OUTLET_JOINT_ALCU_PER_JURUSAN,
                    });
                  }}
                  className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                >
                  Reset Standar Jurusan
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Jml Jurusan</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={outletBaru.jumlahJurusan}
                    onChange={(e) => {
                      const j = Math.max(1, parseInt(e.target.value, 10) || 1);
                      setOutletBaru({
                        ...outletBaru,
                        jumlahJurusan: j,
                        panjangKabelM: j * OUTLET_NYY_M_PER_JURUSAN,
                        sepatuKabelCuQty: j * 4,
                        sistimKumisanQty: j,
                        fixedDeadEndQty: j,
                        jointAlCuQty: j * OUTLET_JOINT_ALCU_PER_JURUSAN,
                      });
                    }}
                    className="w-full rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Kabel NYY</label>
                  <select
                    value={outletBaru.kabelUkuranMm}
                    onChange={(e) =>
                      setOutletBaru({
                        ...outletBaru,
                        kabelUkuranMm: Number(e.target.value) as OutletBaruRabConfig["kabelUkuranMm"],
                      })
                    }
                    className="w-full rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-bold"
                  >
                    {NYY_SIZES.map((s) => (
                      <option key={s} value={s}>{s} mm²</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Panjang NYY (m)</label>
                  <input
                    type="number"
                    min={1}
                    value={outletBaru.panjangKabelM}
                    onChange={(e) =>
                      setOutletBaru({ ...outletBaru, panjangKabelM: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Skun CU (bh)</label>
                  <input
                    type="number"
                    min={0}
                    value={outletBaru.sepatuKabelCuQty}
                    onChange={(e) =>
                      setOutletBaru({ ...outletBaru, sepatuKabelCuQty: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Kumisan (set)</label>
                  <input
                    type="number"
                    min={0}
                    value={outletBaru.sistimKumisanQty}
                    onChange={(e) =>
                      setOutletBaru({ ...outletBaru, sistimKumisanQty: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Fixed DE (set)</label>
                  <input
                    type="number"
                    min={0}
                    value={outletBaru.fixedDeadEndQty}
                    onChange={(e) =>
                      setOutletBaru({ ...outletBaru, fixedDeadEndQty: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5" title="Joint bimetal Al-Cu + heat shrink (NYY ↔ SKUTR)">
                    Joint Al-CU
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={getOutletJointAlCuQty(outletBaru)}
                    onChange={(e) =>
                      setOutletBaru({ ...outletBaru, jointAlCuQty: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-bold"
                  />
                </div>
              </div>

              <div className="pt-1 border-t border-emerald-200/70 space-y-1.5">
                <label className="flex items-center gap-2 text-[11px] font-bold text-emerald-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(outletBaru.tambahPipaOutlet)}
                    onChange={(e) => setOutletBaru({ ...outletBaru, tambahPipaOutlet: e.target.checked })}
                    className="accent-emerald-600"
                  />
                  <span>Tambahkan Pipa Outlet ke RAB</span>
                </label>
                {outletBaru.tambahPipaOutlet && (
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={outletBaru.pipaUkuran || '2.5"'}
                      onChange={(e) => setOutletBaru({ ...outletBaru, pipaUkuran: e.target.value as '2.5"' | '3"' })}
                      className="rounded-lg border border-emerald-200 bg-white px-2 py-1 text-[11px] font-semibold"
                    >
                      <option value='2.5"'>Pipa 2.5&quot;</option>
                      <option value='3"'>Pipa 3&quot;</option>
                    </select>
                    <select
                      value={outletBaru.pipaPosisi || "Samping"}
                      onChange={(e) => setOutletBaru({ ...outletBaru, pipaPosisi: e.target.value as "Bawah" | "Samping" })}
                      className="rounded-lg border border-emerald-200 bg-white px-2 py-1 text-[11px] font-semibold"
                    >
                      <option value="Samping">Lubang Samping</option>
                      <option value="Bawah">Lubang Bawah</option>
                    </select>
                    <select
                      value={outletBaru.pipaMaterial || "Beton"}
                      onChange={(e) => setOutletBaru({ ...outletBaru, pipaMaterial: e.target.value as "Beton" | "Baja" })}
                      className="rounded-lg border border-emerald-200 bg-white px-2 py-1 text-[11px] font-semibold"
                    >
                      <option value="Beton">Tiang Beton</option>
                      <option value="Baja">Tiang Baja</option>
                    </select>
                  </div>
                )}
              </div>
            </div>
          )}

          {works.includes("rehab-inlet") && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 space-y-2.5">
              <div className="text-[11px] font-extrabold text-sky-900">
                Konfigurasi RAB Rehab Inlet Gardu
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Pola Pekerjaan KHS</label>
                <select
                  value={rehabInlet.modeKerja}
                  onChange={(e) =>
                    setRehabInlet({
                      ...rehabInlet,
                      modeKerja: e.target.value as RehabInletRabConfig["modeKerja"],
                    })
                  }
                  className="w-full rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 text-xs font-bold text-sky-950"
                >
                  <option value="rehab-pipa-dan-kabel">Perbaikan Pipa (RAB Perbaikan 40%) + Ganti Kabel NYY (RAB Pasang)</option>
                  <option value="perbaikan-pipa-saja">Perbaikan Pipa In/Outlet Saja (RAB Perbaikan 40%)</option>
                  <option value="ganti-baru-pipa-dan-kabel">Bongkar Pipa Lama (60%) + Pasang Pipa &amp; Kabel NYY Baru</option>
                </select>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Qty Pipa</label>
                  <input
                    type="number"
                    min={1}
                    value={rehabInlet.pipaQty}
                    onChange={(e) =>
                      setRehabInlet({ ...rehabInlet, pipaQty: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-full rounded-lg border border-sky-200 bg-white px-2 py-1 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Konstruksi</label>
                  <select
                    value={rehabInlet.pipaTiangType || "1 Tiang 2 Jur"}
                    onChange={(e) =>
                      setRehabInlet({
                        ...rehabInlet,
                        pipaTiangType: e.target.value as "1 Tiang 2 Jur" | "2 Tiang 4 Jur",
                      })
                    }
                    className="w-full rounded-lg border border-sky-200 bg-white px-1.5 py-1 text-[11px] font-bold"
                  >
                    <option value="1 Tiang 2 Jur">1T 2 Jur</option>
                    <option value="2 Tiang 4 Jur">2T 4 Jur</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Diameter</label>
                  <select
                    value={rehabInlet.pipaUkuran || '3"'}
                    onChange={(e) => setRehabInlet({ ...rehabInlet, pipaUkuran: e.target.value as '2.5"' | '3"' })}
                    className="w-full rounded-lg border border-sky-200 bg-white px-1.5 py-1 text-xs font-bold"
                  >
                    <option value='2.5"'>2.5&quot;</option>
                    <option value='3"'>3&quot;</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Tiang</label>
                  <select
                    value={rehabInlet.pipaMaterial || "Beton"}
                    onChange={(e) => setRehabInlet({ ...rehabInlet, pipaMaterial: e.target.value as "Beton" | "Baja" })}
                    className="rounded-lg border border-sky-200 bg-white px-1.5 py-1 text-xs font-bold w-full"
                  >
                    <option value="Beton">Beton</option>
                    <option value="Baja">Baja</option>
                  </select>
                </div>
              </div>

              {rehabInlet.modeKerja !== "perbaikan-pipa-saja" && (
                <div className="grid grid-cols-4 gap-2 pt-1 border-t border-sky-200/70">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Kabel NYY</label>
                    <select
                      value={rehabInlet.kabelUkuranMm}
                      onChange={(e) =>
                        setRehabInlet({
                          ...rehabInlet,
                          kabelUkuranMm: Number(e.target.value) as RehabInletRabConfig["kabelUkuranMm"],
                        })
                      }
                      className="w-full rounded-lg border border-sky-200 bg-white px-1.5 py-1 text-xs font-bold"
                    >
                      {NYY_SIZES.map((s) => (
                        <option key={s} value={s}>{s}mm²</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Panjang (m)</label>
                    <input
                      type="number"
                      min={0}
                      value={rehabInlet.panjangKabelM}
                      onChange={(e) =>
                        setRehabInlet({ ...rehabInlet, panjangKabelM: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full rounded-lg border border-sky-200 bg-white px-2 py-1 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Skun CU</label>
                    <input
                      type="number"
                      min={0}
                      value={rehabInlet.sepatuKabelCuQty}
                      onChange={(e) =>
                        setRehabInlet({ ...rehabInlet, sepatuKabelCuQty: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full rounded-lg border border-sky-200 bg-white px-2 py-1 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Skun AL-CU</label>
                    <input
                      type="number"
                      min={0}
                      value={rehabInlet.sepatuKabelAlCuQty}
                      onChange={(e) =>
                        setRehabInlet({ ...rehabInlet, sepatuKabelAlCuQty: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full rounded-lg border border-sky-200 bg-white px-2 py-1 text-xs font-bold"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {works.includes("rehab-phbtr") && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3 space-y-2.5">
              <span className="text-[11px] font-extrabold text-rose-900 block">
                Konfigurasi RAB Rehab PHB TR (Bongkar PHB Lama + Pasang PHB Baru)
              </span>
              <div>
                <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Alasan Rehab</label>
                <select
                  value={rehabPhbtr.alasan}
                  onChange={(e) => {
                    const alasan = e.target.value as RehabPhbtrRabConfig["alasan"];
                    updateRehabPhbtr({
                      ...rehabPhbtr,
                      alasan,
                      // Uprating untuk tambah jurusan → PHB baru otomatis 4 Jurusan
                      phbBaru: alasan === "uprating-jurusan" ? "4 Jurusan" : rehabPhbtr.phbBaru,
                    });
                  }}
                  className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-bold text-rose-950"
                >
                  {REHAB_PHBTR_ALASAN_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                {rehabPhbtr.alasan === "lainnya" && (
                  <input
                    type="text"
                    value={rehabPhbtr.alasanLainnya || ""}
                    onChange={(e) => updateRehabPhbtr({ ...rehabPhbtr, alasanLainnya: e.target.value })}
                    placeholder="Tulis alasan, mis. terbakar, pintu rusak..."
                    className="mt-1.5 w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  />
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">PHB Lama (Bongkar)</label>
                  <select
                    value={rehabPhbtr.phbLama}
                    onChange={(e) => updateRehabPhbtr({ ...rehabPhbtr, phbLama: e.target.value as RehabPhbtrRabConfig["phbLama"] })}
                    className="w-full rounded-lg border border-rose-200 bg-white px-1.5 py-1 text-xs font-bold"
                  >
                    <option value="2 Jurusan">2 Jurusan</option>
                    <option value="4 Jurusan">4 Jurusan</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">PHB Baru (Pasang)</label>
                  <select
                    value={rehabPhbtr.phbBaru}
                    onChange={(e) => updateRehabPhbtr({ ...rehabPhbtr, phbBaru: e.target.value as RehabPhbtrRabConfig["phbBaru"] })}
                    className="w-full rounded-lg border border-rose-200 bg-white px-1.5 py-1 text-xs font-bold"
                  >
                    <option value="2 Jurusan">2 Jurusan</option>
                    <option value="4 Jurusan">4 Jurusan</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">Jumlah (bh)</label>
                  <input
                    type="number"
                    min={1}
                    value={rehabPhbtr.qty}
                    onChange={(e) => updateRehabPhbtr({ ...rehabPhbtr, qty: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                    className="w-full rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-bold"
                  />
                </div>
              </div>
              {rehabPhbtr.alasan === "uprating-jurusan" && rehabPhbtr.phbBaru === rehabPhbtr.phbLama && (
                <p className="text-[10.5px] font-semibold text-amber-700">
                  ⚠️ Uprating tambah jurusan biasanya PHB baru lebih besar dari PHB lama.
                </p>
              )}
            </div>
          )}

          {workType !== "note" && previewEntries.length > 0 && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[10.5px] font-extrabold text-slate-700">
                <span>PRE-VIEW RAB ({previewEntries.length} item KHS 2026)</span>
                <span className="text-emerald-700">{formatRp(previewTotal)}</span>
              </div>
              <div className="max-h-24 overflow-y-auto space-y-0.5 text-[10.5px] text-slate-600">
                {previewEntries.map((ent, idx) => {
                  const cat = RAB_CATALOG_BY_ROW.get(ent.row);
                  return (
                    <div key={`${ent.sheet}-${ent.row}-${idx}`} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        <span className="font-bold uppercase text-[9px] px-1 py-0.5 rounded bg-slate-200 text-slate-700 mr-1">
                          {ent.sheet}
                        </span>
                        {cat?.description || `Row ${ent.row}`}
                      </span>
                      <span className="font-mono font-bold shrink-0">
                        {ent.qty} {cat?.satuan || ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {workType === "note" && (
            <div>
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1.5">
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
                      className={`px-3 py-1.5 rounded-xl border-2 text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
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
          )}

          <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">
              {workType === "note" ? "Isi Catatan / Arahan Titik" : "Keterangan Label Callout di Peta / PDF"}
            </label>
            <textarea
              autoFocus={workType === "note"}
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={
                workType === "outlet-baru"
                  ? "Contoh: Tambah 1 Outlet Jurusan baru arah utara pada GD. KOLHUA"
                  : workType === "rehab-inlet"
                  ? "Contoh: Rehab pipa & kabel inlet NYY 70mm² GD. KPG-012"
                  : workType === "rehab-phbtr"
                  ? "Contoh: Rehab PHB TR (Keropos) GD. KPG-012"
                  : "Contoh: Ganti tiang eksisting 9m ke 12m, pasang schoor arah utara..."
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400 resize-y min-h-[68px]"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={!text.trim() && workType === "note"}
              className={`flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r ${headerTheme} text-white font-bold text-xs shadow-md disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-all`}
            >
              {workType === "note" ? "💾 Simpan Catatan" : "💾 Simpan Simbol & Masukkan RAB"}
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
