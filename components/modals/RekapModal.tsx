"use client";
import { useState, useMemo, Fragment } from "react";
import type { PoleData, SchoorConfig, GarduConfig } from "../../types/spark";
import type { RabSummary } from "../../lib/rab/types";
import { formatRupiah } from "../sidebar/RabSummaryPanel";

export interface PoleSpecStat {
  material: string;
  tinggi: number;
  count: number;
  baseCount?: number;
  sisipCount?: number;
  druckCount?: number;
  kontramastCount?: number;
}

export interface PoleBreakdownStat {
  utama: number;
  sisip: number;
  druck: number;
  kontramast: number;
  existing?: number;
}

export interface LayerStat {
  id: number;
  label: string;
  jenisJaringan: string;
  statusJaringan: string;
  polesCount: number;
  lengthM: number;
  schoors: { treck: number; druck: number; kontramast: number; total: number };
  garduCount: number;
  konstruksiTypes: Record<string, { long: string; count: number }>;
  kondukturUkuran: number;
  tinggiTiang: number;
  materialTiang: string;
  isUnifiedGroup?: boolean;
  segmentCount?: number;
  segmentLabels?: string[];
  conductorSpecs?: Array<{ jenisJaringan: string; ukuran: number; lengthM: number; statusJaringan: string; kabelTipe?: string }>;
  poleSpecs?: PoleSpecStat[];
  poleBreakdown?: PoleBreakdownStat;
  gardusDetail?: Array<{ jenis: GarduConfig["jenis"]; trafo: string; status?: "Baru" | "Existing"; namaGardu?: string; uprating?: GarduConfig["uprating"] }>;
  boxAppCount?: number;
  arresterCount?: number;
  groundingCount?: number;
}

function formatPoleBreakdownParts(b: Partial<PoleBreakdownStat> & { baseCount?: number; sisipCount?: number; druckCount?: number; kontramastCount?: number }): string[] {
  const utama = b.utama ?? b.baseCount ?? 0;
  const sisip = b.sisip ?? b.sisipCount ?? 0;
  const druck = b.druck ?? b.druckCount ?? 0;
  const kontramast = b.kontramast ?? b.kontramastCount ?? 0;
  const parts: string[] = [];
  if (utama > 0) parts.push(`${utama} utama`);
  if (sisip > 0) parts.push(`${sisip} sisip`);
  if (druck > 0) parts.push(`${druck} Druck Schoor`);
  if (kontramast > 0) parts.push(`${kontramast} Kontramast`);
  return parts;
}

const CONDUCTOR_TIPE: Record<string, string> = {
  "SUTM": "AAACS", "SUTM + SKUTR": "AAACS + LVTC",
  "SUTM Underbuild (2 Jaringan)": "AAACS + LVTC", "SUTM Underbuild (3 Jaringan)": "AAACS + 2×LVTC",
  "SKUTM": "NFA2XSY-T", "SKTM": "NA2XSEYBY",
  "SKUTR": "NFA2X-T", "SR": "NFA2X SR", "SKTR": "NYFGbY",
};

interface Props {
  open: boolean;
  onClose: () => void;
  poles: [number, number][];
  poleData: PoleData[];
  effectiveSchoors: Record<number, SchoorConfig>;
  gardus: Record<number, GarduConfig>;
  jenisJaringan: string;
  statusJaringan: string;
  totalLengthM: number;
  tinggiTiang: number;
  materialTiang: string;
  jarakGawang: number;
  kondukturUkuran: number;
  activeBranchCount: number;
  activeBranchIdxs?: Set<number>;
  konstruksiOverrides?: Record<number, string>;
  savedLayerStats: LayerStat[];
  rabSummary?: RabSummary;
}

function getTypeFields(pd: PoleData, jenis: string): { short: string; long: string } {
  if (jenis.includes("SKUTR") || jenis.includes("Underbuild")) return { short: pd.jtrTypeShort, long: pd.jtrTypeLong };
  if (jenis === "SKUTM") return { short: pd.skutmTypeShort, long: pd.skutmTypeLong };
  if (jenis === "SKTM" || jenis === "SKTR") return { short: pd.kabelTypeShort, long: pd.kabelTypeLong };
  return { short: pd.jtmTypeShort, long: pd.jtmTypeLong };
}

function formatKm(m: number): string {
  return `${(m / 1000).toFixed(3)} kms`;
}

// Vibrant gradient pill per construction type
const TYPE_PILL: Record<string, string> = {
  A1:          "from-blue-500 to-blue-600",
  A2:          "from-amber-500 to-yellow-500",
  A3:          "from-orange-500 to-red-500",
  "A3 Pole":   "from-orange-500 to-red-500",
  "A3 Branch": "from-purple-500 to-violet-600",
  "2xA3":      "from-rose-600 to-red-700",
  B3:          "from-rose-500 to-pink-600",
  S:           "from-sky-500 to-cyan-600",
  FDE:         "from-emerald-500 to-green-600",
  "S+FDE":     "from-purple-500 to-violet-600",
  "LA+FDE":    "from-purple-500 to-violet-600",
  "FDE+FDE":   "from-purple-500 to-violet-600",
  LA:          "from-amber-400 to-yellow-500",
  "BDL+DE":   "from-teal-500 to-cyan-600",
  Trm:         "from-indigo-500 to-blue-600",
  "2xTrm":     "from-violet-500 to-purple-600",
  TRM:         "from-slate-500 to-gray-600",
  JNT:         "from-slate-400 to-slate-500",
  "—":         "from-gray-300 to-gray-400",
};

function TypePill({ type }: { type: string }) {
  const grad = TYPE_PILL[type] ?? "from-gray-400 to-gray-500";
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r ${grad} shadow-sm`}>
      {type}
    </span>
  );
}

function CardHeader({ children, gradient }: { children: React.ReactNode; gradient: string }) {
  return (
    <div className={`bg-gradient-to-r ${gradient} px-4 py-2.5 flex items-center gap-2`}>
      {children}
    </div>
  );
}

export default function RekapModal({
  open, onClose,
  poles, poleData, effectiveSchoors, gardus,
  jenisJaringan, statusJaringan, totalLengthM,
  tinggiTiang, materialTiang, jarakGawang, kondukturUkuran,
  activeBranchCount, activeBranchIdxs,
  savedLayerStats, rabSummary,
}: Props) {
  const [matSearch, setMatSearch] = useState("");
  const [matFilter, setMatFilter] = useState<"ALL" | "JTM" | "GARDU" | "JTR">("ALL");

  const materialItems = rabSummary?.items ?? [];
  const filteredMaterials = useMemo(() => {
    return materialItems.filter(item => {
      if (matFilter === "JTM" && item.volJtm <= 0) return false;
      if (matFilter === "GARDU" && item.volGardu <= 0) return false;
      if (matFilter === "JTR" && item.volJtr <= 0) return false;
      if (matSearch.trim()) {
        const q = matSearch.toLowerCase();
        return (
          item.description.toLowerCase().includes(q) ||
          (item.subsection || "").toLowerCase().includes(q) ||
          item.section.toLowerCase().includes(q) ||
          String(item.row).includes(q)
        );
      }
      return true;
    });
  }, [materialItems, matFilter, matSearch]);

  const groupedMaterials = useMemo(() => {
    const groups = new Map<string, typeof filteredMaterials>();
    for (const item of filteredMaterials) {
      const key = item.subsection || item.section || "LAINNYA";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(item);
    }
    return Array.from(groups.entries());
  }, [filteredMaterials]);

  if (!open) return null;

  const hasDraft = poles.length > 0;

  const draftKonstruksiTypes: Record<string, { long: string; count: number }> = {};
  let draftArresterCount = 0;
  let draftGroundingCount = 0;
  const draftIsArrester = jenisJaringan.includes("SUTM") || jenisJaringan === "SKUTM";

  poleData.forEach((pd, idx) => {
    if (activeBranchIdxs?.has(idx)) return;
    const { short, long } = getTypeFields(pd, jenisJaringan);
    const key = short || "—";
    if (!draftKonstruksiTypes[key]) draftKonstruksiTypes[key] = { long: long || "—", count: 0 };
    draftKonstruksiTypes[key].count++;
    if (pd.isGrounded) {
      if (draftIsArrester) draftArresterCount++;
      else draftGroundingCount++;
    }
  });

  const draftGardusDetail = Object.values(gardus).map(g => ({
    jenis: g.jenis,
    trafo: g.trafo,
    status: g.status,
    namaGardu: g.namaGardu,
    uprating: g.uprating,
  }));
  const draftPolesVisible = Math.max(0, poles.length - activeBranchCount);
  const isDraftKt = jenisJaringan === "SKTM" || jenisJaringan === "SKTR";
  const isDraftExist = Boolean(statusJaringan?.toLowerCase().includes("exist"));
  const activeDraftSchoors = Object.entries(effectiveSchoors)
    .filter(([idxStr]) => !activeBranchIdxs?.has(Number(idxStr)))
    .map(([, s]) => s);
  const draftTreckCount = activeDraftSchoors.filter(s => s.jenis === "Treck").length;
  const draftDruckCount = activeDraftSchoors.filter(s => s.jenis === "Druck").length;
  const draftKontramastCount = activeDraftSchoors.filter(s => s.jenis === "Kontramast").length;
  const draftBasePoles = !isDraftKt && !isDraftExist ? draftPolesVisible : 0;
  const draftDruckPoles = !isDraftKt && !isDraftExist ? draftDruckCount : 0;
  const draftKontramastPoles = !isDraftKt && !isDraftExist ? draftKontramastCount : 0;
  const draftTotalPolesWithSchoor = draftBasePoles + draftDruckPoles + draftKontramastPoles;

  const draftStat: LayerStat = {
    id: -1, label: "Draft Aktif",
    jenisJaringan, statusJaringan,
    polesCount: draftTotalPolesWithSchoor, lengthM: totalLengthM,
    schoors: {
      treck: draftTreckCount,
      druck: draftDruckCount,
      kontramast: draftKontramastCount,
      total: activeDraftSchoors.length,
    },
    garduCount: draftGardusDetail.length,
    kondukturUkuran, tinggiTiang, materialTiang,
    konstruksiTypes: draftKonstruksiTypes,
    conductorSpecs: totalLengthM > 0 ? [{ jenisJaringan, ukuran: kondukturUkuran, lengthM: totalLengthM, statusJaringan }] : [],
    poleSpecs: draftTotalPolesWithSchoor > 0
      ? [{
          material: materialTiang,
          tinggi: tinggiTiang,
          count: draftTotalPolesWithSchoor,
          baseCount: draftBasePoles,
          sisipCount: 0,
          druckCount: draftDruckPoles,
          kontramastCount: draftKontramastPoles,
        }]
      : [],
    poleBreakdown: {
      utama: draftBasePoles,
      sisip: 0,
      druck: draftDruckPoles,
      kontramast: draftKontramastPoles,
      existing: isDraftExist && !isDraftKt ? draftPolesVisible : 0,
    },
    gardusDetail: draftGardusDetail,
    arresterCount: draftArresterCount,
    groundingCount: draftGroundingCount,
  };

  const allStats: LayerStat[] = [...(hasDraft ? [draftStat] : []), ...savedLayerStats];
  const totalPoles  = allStats.reduce((s, l) => s + l.polesCount, 0);
  const totalLength = allStats.reduce((s, l) => s + l.lengthM,    0);
  const totalSchoor    = allStats.reduce((s, l) => s + l.schoors.total,     0);
  const totalTreck     = allStats.reduce((s, l) => s + l.schoors.treck,     0);
  const totalDruck     = allStats.reduce((s, l) => s + l.schoors.druck,     0);
  const totalKontramast= allStats.reduce((s, l) => s + l.schoors.kontramast,0);
  const totalBreakdown: PoleBreakdownStat = allStats.reduce(
    (acc, l) => {
      const b = l.poleBreakdown;
      if (b) {
        acc.utama += b.utama;
        acc.sisip += b.sisip;
        acc.druck += b.druck;
        acc.kontramast += b.kontramast;
        acc.existing = (acc.existing ?? 0) + (b.existing ?? 0);
      } else {
        acc.utama += l.polesCount;
      }
      return acc;
    },
    { utama: 0, sisip: 0, druck: 0, kontramast: 0, existing: 0 }
  );
  const totalBreakdownParts = formatPoleBreakdownParts(totalBreakdown);
  const totalGardu     = allStats.reduce((s, l) => s + l.garduCount,        0);
  const totalArrester  = allStats.reduce((s, l) => s + (l.arresterCount ?? 0), 0);
  const totalGrounding = allStats.reduce((s, l) => s + (l.groundingCount ?? 0), 0);

  // Rekap Gardu gabungan (Cantol/Portal + Trafo kVA) lintas draft + layer tersimpan
  const allGardusDetail = allStats.flatMap(l => l.gardusDetail ?? []);
  const garduBySpec = new Map<string, { jenis: string; trafo: string; status?: "Baru" | "Existing"; namaGardu?: string; uprating?: GarduConfig["uprating"]; count: number }>();
  for (const g of allGardusDetail) {
    const upKey = g.uprating?.enabled ? `UP_${g.uprating.trafoLama}_${g.uprating.trafoBaru}` : "STD";
    const key = `${g.jenis}__${g.trafo}__${g.status || "Baru"}__${upKey}__${g.namaGardu || ""}`;
    const prev = garduBySpec.get(key);
    if (prev) prev.count++;
    else garduBySpec.set(key, { ...g, count: 1 });
  }

  return (
    <div className="fixed inset-0 z-[3000] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      <div
        onWheel={e => e.stopPropagation()}
        className="relative bg-slate-50 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200/60"
      >

        {/* ── Modal Header ── */}
        <div className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-900 px-6 py-5 flex-shrink-0">
          <div className="absolute inset-0 opacity-[0.06]" style={{backgroundImage:"radial-gradient(circle, white 1px, transparent 1px)", backgroundSize:"20px 20px"}} />
          <div className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-blue-500/15 blur-3xl" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-400 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/30 flex-shrink-0">
                <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                </svg>
              </div>
              <div>
                <h2 className="text-white font-black text-lg tracking-tight leading-none">Rekap Material &amp; Konstruksi Gambar</h2>
                <p className="text-blue-300 text-[11px] font-medium mt-1">
                  {allStats.length} jaringan · {totalPoles} tiang
                  {totalBreakdownParts.length > 0 ? ` (${totalBreakdownParts.join(", ")})` : ""} · {formatKm(totalLength)}
                  {materialItems.length > 0 ? ` · ${materialItems.length} item material KHS` : ""}
                </p>
              </div>
            </div>
            <button onClick={onClose}
              className="flex-shrink-0 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white/70 hover:text-white flex items-center justify-center transition-all">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* ── Body ── */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-3.5">

          {/* ── Ringkasan Per Jaringan (Kesatuan Jaringan) ── */}
          <div className="shrink-0 rounded-xl overflow-hidden border border-slate-200/80 shadow-sm">
            <CardHeader gradient="from-slate-700 to-slate-800">
              <svg className="w-3.5 h-3.5 text-white/70 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
              </svg>
              <span className="text-white font-bold text-[11px] uppercase tracking-widest">Ringkasan Per Jaringan</span>
            </CardHeader>
            <div className="bg-white">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100">
                    <th className="px-4 py-2.5 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Nama Jaringan</th>
                    <th className="px-3 py-2.5 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Jenis</th>
                    <th className="px-3 py-2.5 text-right text-[10px] font-bold text-slate-400 uppercase tracking-wider">Tiang</th>
                    <th className="px-3 py-2.5 text-right text-[10px] font-bold text-slate-400 uppercase tracking-wider">Panjang</th>
                  </tr>
                </thead>
                <tbody>
                  {allStats.map((l, idx) => {
                    const rowPoleParts = l.poleBreakdown ? formatPoleBreakdownParts(l.poleBreakdown) : [];
                    return (
                    <tr key={`${l.id}-${idx}`} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-800">{l.label}</span>
                          {l.id === -1 && <span className="text-[9px] bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded-full font-bold">DRAFT</span>}
                          {l.isUnifiedGroup && (
                            <span className="text-[9px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded-full font-bold">
                              🔗 Kesatuan ({l.segmentCount} segmen)
                            </span>
                          )}
                        </div>
                        {l.isUnifiedGroup && l.segmentLabels && l.segmentLabels.length > 0 && (
                          <span className="text-[10px] text-slate-400 block mt-0.5">
                            {l.segmentLabels.join(" + ")}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-500">{l.jenisJaringan}</td>
                      <td className="px-3 py-2.5 text-right">
                        <span className="font-bold text-slate-800 block">{l.polesCount}</span>
                        {rowPoleParts.length > 0 && (
                          <span className="text-[10px] text-slate-400 font-medium block mt-0.5">
                            {rowPoleParts.join(" · ")}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-600">{formatKm(l.lengthM)}</td>
                    </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-gradient-to-r from-blue-50 to-indigo-50">
                    <td colSpan={2} className="px-4 py-2.5">
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Total · {allStats.length} Jaringan</span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <span className="font-black text-blue-700">{totalPoles}</span>
                      <span className="text-blue-500 font-bold"> tiang</span>
                      {totalBreakdownParts.length > 0 && (
                        <span className="text-[10px] text-blue-600/80 font-semibold block mt-0.5">
                          {totalBreakdownParts.join(" · ")}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-black text-blue-700">{formatKm(totalLength)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* ── Semua Material & Pekerjaan Konstruksi (KHS 2026) ── */}
          <div className="shrink-0 rounded-xl overflow-hidden border border-emerald-200/90 shadow-sm">
            <CardHeader gradient="from-emerald-800 via-teal-800 to-slate-800">
              <svg className="w-3.5 h-3.5 text-emerald-300 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
              <span className="text-white font-bold text-[11px] uppercase tracking-widest flex-1">
                Daftar Lengkap Material &amp; Pekerjaan (KHS 2026)
              </span>
              <span className="text-[10px] bg-emerald-500/25 text-emerald-100 border border-emerald-400/30 px-2 py-0.5 rounded-full font-bold">
                {materialItems.length} item
              </span>
            </CardHeader>

            <div className="bg-white p-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-[10px] font-bold">
                {(["ALL", "JTM", "GARDU", "JTR"] as const).map(tab => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setMatFilter(tab)}
                    className={`px-2.5 py-1 rounded-md transition ${
                      matFilter === tab ? "bg-white text-emerald-800 shadow-xs" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {tab === "ALL" ? `Semua (${materialItems.length})` : tab}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={matSearch}
                onChange={e => setMatSearch(e.target.value)}
                placeholder="Cari material (tiang, cross arm, isolator, kabel, schoor, arrester...)"
                className="flex-1 min-w-[200px] px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-emerald-500 focus:bg-white transition"
              />
            </div>

            <div className="bg-white overflow-x-auto">
              {groupedMaterials.length === 0 ? (
                <p className="px-4 py-6 text-xs text-slate-400 italic text-center">
                  {materialItems.length === 0
                    ? "Belum ada material yang dihitung."
                    : "Tidak ada material yang cocok dengan pencarian / filter."}
                </p>
              ) : (
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-3 py-2 text-center w-14">Row</th>
                      <th className="px-3 py-2 text-left">Uraian Material / Pekerjaan</th>
                      <th className="px-2 py-2 text-right w-20">Volume</th>
                      <th className="px-2 py-2 text-center w-16">Satuan</th>
                      <th className="px-3 py-2 text-right w-28">Estimasi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedMaterials.map(([subTitle, items]) => (
                      <Fragment key={subTitle}>
                        <tr className="bg-slate-100/80 border-y border-slate-200/70">
                          <td colSpan={5} className="px-3 py-1.5 text-[10px] font-extrabold text-slate-600 uppercase tracking-wider">
                            {subTitle} ({items.length})
                          </td>
                        </tr>
                        {items.map(item => (
                          <tr key={item.row} className="border-b border-slate-50 hover:bg-emerald-50/30 transition-colors">
                            <td className="px-3 py-2 text-center font-mono text-[10px] font-bold text-slate-400">
                              R{item.row}
                            </td>
                            <td className="px-3 py-2">
                              <span className="font-semibold text-slate-800 block leading-snug">{item.description}</span>
                              <div className="flex flex-wrap gap-1 mt-0.5">
                                {item.volJtm > 0 && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-blue-50 text-blue-700 font-bold border border-blue-200/60">
                                    JTM: {item.volJtm}
                                  </span>
                                )}
                                {item.volGardu > 0 && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-purple-50 text-purple-700 font-bold border border-purple-200/60">
                                    Gardu: {item.volGardu}
                                  </span>
                                )}
                                {item.volJtr > 0 && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-50 text-amber-700 font-bold border border-amber-200/60">
                                    JTR: {item.volJtr}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right font-mono font-black text-slate-900">
                              {item.totalVolume.toLocaleString("id-ID")}
                            </td>
                            <td className="px-2 py-2 text-center text-[11px] font-medium text-slate-500">
                              {item.satuan}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-[11px] font-bold text-emerald-800">
                              {item.jumlahHarga !== null ? formatRupiah(item.jumlahHarga) : "—"}
                            </td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {rabSummary && (rabSummary.items.length > 0 || (rabSummary.bongkarItems?.length || 0) > 0 || (rabSummary.perbaikanItems?.length || 0) > 0) && (
              <div className="bg-emerald-50/70 border-t border-emerald-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                  <span>Bahan: <strong className="text-slate-900">{formatRupiah(rabSummary.subtotalBahan)}</strong></span>
                  <span className="text-slate-300">|</span>
                  <span>Upah: <strong className="text-slate-900">{formatRupiah(rabSummary.subtotalUpah)}</strong></span>
                  {(rabSummary.subtotalBongkar || 0) > 0 && (
                    <>
                      <span className="text-slate-300">|</span>
                      <span className="text-sky-800">Bongkar (60%): <strong>{formatRupiah(rabSummary.subtotalBongkar || 0)}</strong></span>
                    </>
                  )}
                  {(rabSummary.subtotalPerbaikan || 0) > 0 && (
                    <>
                      <span className="text-slate-300">|</span>
                      <span className="text-amber-800">Perbaikan (40%): <strong>{formatRupiah(rabSummary.subtotalPerbaikan || 0)}</strong></span>
                    </>
                  )}
                </div>
                <span className="font-black text-emerald-900 text-sm">
                  Total: {formatRupiah(rabSummary.grandTotalWithBongkarPerbaikan ?? rabSummary.grandTotal)}
                </span>
              </div>
            )}
          </div>

          {/* ── Detail Konstruksi Per Jaringan ── */}
          {allStats.map((l, idx) => {
            const entries = Object.entries(l.konstruksiTypes);
            const poleSpecList = l.poleSpecs && l.poleSpecs.length > 0
              ? l.poleSpecs
              : (!(l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR") && l.polesCount > 0
                  ? [{ material: l.materialTiang, tinggi: l.tinggiTiang, count: l.polesCount }]
                  : []);
            const condSpecList = l.conductorSpecs && l.conductorSpecs.length > 0
              ? l.conductorSpecs
              : [{ jenisJaringan: l.jenisJaringan, ukuran: l.kondukturUkuran, lengthM: l.lengthM, statusJaringan: l.statusJaringan }];

            if (entries.length === 0 && poleSpecList.length === 0) return null;
            return (
              <div key={`${l.id}-${idx}`} className="shrink-0 rounded-xl overflow-hidden border border-slate-200/80 shadow-sm">
                <CardHeader gradient="from-indigo-700 to-blue-800">
                  <svg className="w-3.5 h-3.5 text-white/70 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                  <span className="text-white font-bold text-[11px] uppercase tracking-widest flex-1">
                    Konstruksi · {l.label}
                  </span>
                  {l.id === -1 && (
                    <span className="text-[9px] bg-white/20 text-white px-2 py-0.5 rounded-full font-bold">DRAFT</span>
                  )}
                  {l.isUnifiedGroup && (
                    <span className="text-[9px] bg-purple-400/30 text-white px-2 py-0.5 rounded-full font-bold">
                      {l.segmentCount} Segmen Tergabung
                    </span>
                  )}
                  <span className="text-blue-200 text-[10px] font-semibold">{l.jenisJaringan}</span>
                </CardHeader>
                <div className="bg-white">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-100">
                        <th className="px-4 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Tipe</th>
                        <th className="px-3 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Keterangan</th>
                        <th className="px-3 py-2 text-right text-[10px] font-bold text-slate-400 uppercase tracking-wider">Jumlah</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.map(([type, { long, count }]) => (
                        <tr key={type} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                          <td className="px-4 py-2.5"><TypePill type={type} /></td>
                          <td className="px-3 py-2.5 text-slate-500">{long}</td>
                          <td className="px-3 py-2.5 text-right font-black text-slate-800">{count}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      {poleSpecList.map((ps, pi) => {
                        const specParts = formatPoleBreakdownParts(ps);
                        return (
                          <tr key={`pole-${pi}`} className="border-t border-slate-200 bg-slate-50">
                            <td className="px-4 py-2.5 align-top">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r from-slate-500 to-slate-600 shadow-sm">Tiang</span>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="font-semibold text-slate-700 block">{ps.material} {ps.tinggi}m</span>
                              {specParts.length > 0 && (
                                <span className="text-[10px] text-slate-500 font-medium block mt-0.5">
                                  Rincian: {specParts.join(" · ")}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-black text-slate-700 align-top">{ps.count} tiang</td>
                          </tr>
                        );
                      })}
                      {poleSpecList.length > 0 && (() => {
                        const cardPoleTotal = poleSpecList.reduce((acc, p) => acc + p.count, 0);
                        const cardParts = l.poleBreakdown ? formatPoleBreakdownParts(l.poleBreakdown) : [];
                        return (
                          <tr className="border-t border-slate-200 bg-slate-100/80">
                            <td className="px-4 py-2">
                              <span className="text-[10px] font-black text-slate-600 uppercase tracking-wider">Total Tiang</span>
                            </td>
                            <td className="px-3 py-2 text-[11px] font-semibold text-slate-600">
                              {cardParts.length > 0 ? `Rincian: ${cardParts.join(" · ")}` : "Termasuk Druck Schoor & Kontramast"}
                            </td>
                            <td className="px-3 py-2 text-right font-black text-slate-900">{cardPoleTotal} tiang</td>
                          </tr>
                        );
                      })()}
                      {condSpecList.map((cs, ci) => (
                        <tr key={`cond-${ci}`} className="border-t border-slate-100 bg-gradient-to-r from-sky-50 to-blue-50">
                          <td className="px-4 py-2.5">
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r from-sky-500 to-blue-600 shadow-sm">{cs.jenisJaringan}</span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-500">{cs.kabelTipe ? cs.kabelTipe : `${CONDUCTOR_TIPE[cs.jenisJaringan] ?? "AAACS"} ${cs.ukuran} mm²`} ({cs.statusJaringan})</td>
                          <td className="px-3 py-2.5 text-right font-black text-blue-700">{formatKm(cs.lengthM)}</td>
                        </tr>
                      ))}
                    </tfoot>
                  </table>
                </div>
              </div>
            );
          })}

          {/* ── Schoor ── */}
          <div className="shrink-0 rounded-xl overflow-hidden border border-slate-200/80 shadow-sm">
            <CardHeader gradient="from-emerald-700 to-teal-800">
              <svg className="w-3.5 h-3.5 text-white/70 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
              <span className="text-white font-bold text-[11px] uppercase tracking-widest">Schoor · Semua Jaringan</span>
              {totalSchoor > 0 && (
                <span className="ml-auto text-[10px] bg-white/20 text-white px-2 py-0.5 rounded-full font-bold">{totalSchoor} total</span>
              )}
            </CardHeader>
            <div className="bg-white">
              {totalSchoor === 0 ? (
                <p className="px-4 py-4 text-xs text-slate-400 italic text-center">Belum ada schoor terpasang</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-100">
                      <th className="px-4 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Jenis</th>
                      <th className="px-3 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Fungsi</th>
                      <th className="px-3 py-2 text-right text-[10px] font-bold text-slate-400 uppercase tracking-wider">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody>
                    {totalTreck > 0 && (
                      <tr className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                        <td className="px-4 py-2.5"><span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r from-red-500 to-rose-600 shadow-sm">Treck</span></td>
                        <td className="px-3 py-2.5 text-slate-500">Kawat tarik keluar</td>
                        <td className="px-3 py-2.5 text-right font-black text-slate-800">{totalTreck}</td>
                      </tr>
                    )}
                    {totalDruck > 0 && (
                      <tr className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                        <td className="px-4 py-2.5"><span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r from-blue-500 to-indigo-600 shadow-sm">Druck</span></td>
                        <td className="px-3 py-2.5 text-slate-500">Tiang dorong ke dalam</td>
                        <td className="px-3 py-2.5 text-right font-black text-slate-800">{totalDruck}</td>
                      </tr>
                    )}
                    {totalKontramast > 0 && (
                      <tr className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-4 py-2.5"><span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r from-emerald-500 to-green-600 shadow-sm">Kontramast</span></td>
                        <td className="px-3 py-2.5 text-slate-500">Tiang jangkar seberang</td>
                        <td className="px-3 py-2.5 text-right font-black text-slate-800">{totalKontramast}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* ── Arrester / Grounding · Semua Jaringan ── */}
          {(totalArrester > 0 || totalGrounding > 0) && (
            <div className="shrink-0 rounded-xl overflow-hidden border border-slate-200/80 shadow-sm">
              <CardHeader gradient="from-amber-600 to-yellow-600">
                <svg className="w-3.5 h-3.5 text-white/80 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                <span className="text-white font-bold text-[11px] uppercase tracking-widest">
                  Arrester &amp; Pembumian · Semua Jaringan
                </span>
              </CardHeader>
              <div className="bg-white divide-y divide-slate-100">
                {totalArrester > 0 && (
                  <div className="px-4 py-3 flex items-center justify-between">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r from-amber-500 to-yellow-500 shadow-sm">
                      ⚡ Arrester (LA) JTM / SKUTM
                    </span>
                    <span className="font-black text-slate-800 text-sm">{totalArrester} set</span>
                  </div>
                )}
                {totalGrounding > 0 && (
                  <div className="px-4 py-3 flex items-center justify-between">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r from-slate-600 to-slate-700 shadow-sm">
                      ⏚ Grounding / Arde JTR
                    </span>
                    <span className="font-black text-slate-800 text-sm">{totalGrounding} set</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── Gardu · Semua Jaringan ── */}
          {totalGardu > 0 && (
            <div className="shrink-0 rounded-xl overflow-hidden border border-slate-200/80 shadow-sm">
              <CardHeader gradient="from-purple-700 to-violet-800">
                <svg className="w-3.5 h-3.5 text-white/70 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                </svg>
                <span className="text-white font-bold text-[11px] uppercase tracking-widest flex-1">Gardu Distribusi · Semua Jaringan</span>
                <span className="text-[10px] bg-white/20 text-white px-2 py-0.5 rounded-full font-bold">{totalGardu} unit</span>
              </CardHeader>
              <div className="bg-white">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-100">
                      <th className="px-4 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Jenis</th>
                      <th className="px-3 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider">Kapasitas Trafo</th>
                      <th className="px-3 py-2 text-right text-[10px] font-bold text-slate-400 uppercase tracking-wider">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from(garduBySpec.values()).map((g, idx) => (
                      <tr key={idx} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black text-white bg-gradient-to-r ${g.uprating?.enabled ? "from-sky-500 to-cyan-600" : g.status === "Existing" ? "from-slate-600 to-slate-700" : g.jenis === "Cantol" ? "from-purple-500 to-violet-600" : "from-violet-600 to-indigo-700"} shadow-sm`}>
                              Gardu {g.jenis}{g.status === "Existing" ? " (Eksisting)" : ""}
                            </span>
                            {g.uprating?.enabled && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-700 font-bold">
                                Uprating
                              </span>
                            )}
                          </div>
                          {g.namaGardu && (
                            <span className="text-[10px] text-slate-500 font-semibold block mt-0.5">{g.namaGardu}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 font-semibold">
                          {g.uprating?.enabled
                            ? `${g.uprating.trafoLama} → ${g.uprating.trafoBaru}`
                            : g.trafo}
                        </td>
                        <td className="px-3 py-2.5 text-right font-black text-slate-800">{g.count} unit</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── Spesifikasi Tiang Draft ── */}
          {hasDraft && (
            <div className="shrink-0 rounded-xl overflow-hidden border border-slate-200/80 shadow-sm">
              <CardHeader gradient="from-slate-600 to-slate-700">
                <svg className="w-3.5 h-3.5 text-white/70 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                <span className="text-white font-bold text-[11px] uppercase tracking-widest">Spesifikasi · Draft Aktif</span>
              </CardHeader>
              <div className="bg-white p-3 grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  { label: "Tinggi Tiang",  value: `${tinggiTiang} m` },
                  { label: "Material",      value: materialTiang },
                  { label: "Jarak Gawang",  value: `${jarakGawang} m` },
                  { label: "Status",        value: statusJaringan },
                  { label: "Konduktor",     value: `${CONDUCTOR_TIPE[jenisJaringan] ?? "AAACS"} ${kondukturUkuran} mm²` },
                ].map(({ label, value }) => (
                  <div key={label} className="bg-slate-50 border border-slate-100 rounded-xl px-3 py-2.5">
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wide">{label}</p>
                    <p className="text-sm font-black text-slate-700 mt-0.5">{value}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>

        {/* ── Footer ── */}
        <div className="border-t border-slate-200 px-5 py-3 bg-white flex justify-end flex-shrink-0">
          <button onClick={onClose}
            className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-bold rounded-xl transition-all shadow-md shadow-blue-500/20 hover:shadow-blue-500/35 hover:-translate-y-0.5 active:translate-y-0">
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
