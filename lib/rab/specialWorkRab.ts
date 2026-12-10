import type {
  BoxAppConfig,
  BoxAppJenisPengukuran,
  GarduConfig,
  MapNote,
  OutletBaruRabConfig,
  PhbtrJenis,
  RehabInletRabConfig,
  RehabPhbtrAlasan,
  RehabPhbtrRabConfig,
  SpecialWorkType,
} from "../../types/spark";

export type RabTargetSheet = "pasang" | "bongkar" | "perbaikan";

export interface SpecialWorkRabEntry {
  sheet: RabTargetSheet;
  row: number;
  qty: number;
  category: "JTM" | "GARDU" | "JTR";
  note?: string;
}

export const TRAFO_ROW_BY_KVA: Record<string, number> = {
  "25": 38,
  "50": 39,
  "100": 40,
  "160": 41,
  "200": 42,
  "250": 43,
  "400": 44,
  "630": 45,
  "1000": 46,
};

export const NYY_ROW_BY_SIZE: Record<number, number> = {
  50: 76,
  70: 77,
  95: 78,
  120: 79,
  150: 80,
};

export const SEPATU_KABEL_CU_ROW_BY_SIZE: Record<number, number> = {
  50: 193,
  70: 194,
  95: 195,
  120: 196,
  150: 197,
};

export const SEPATU_KABEL_ALCU_ROW_BY_SIZE: Record<number, number> = {
  50: 179,
  70: 180,
  95: 181,
  120: 182,
  150: 183,
};

export const KUMISAN_ROW_BY_SIZE: Record<number, number> = {
  35: 890,
  50: 891,
  70: 892,
};

function normalizeConductorMm2(size?: number): number {
  const n = Number(size) || 70;
  if (n === 416) return 16;
  return n;
}

/**
 * Memilih baris katalog CCO + Cover (Row 136..148) yang paling sesuai dengan
 * pasangan ukuran konduktor induk & cabang pada sambungan Junction.
 */
export function resolveCcoRow(hostSizeMm2?: number, branchSizeMm2?: number): number {
  const s1 = normalizeConductorMm2(hostSizeMm2);
  const s2 = normalizeConductorMm2(branchSizeMm2);
  const a = Math.min(s1, s2);
  const b = Math.max(s1, s2);

  if (a <= 16) {
    if (b <= 25) return 136; // CCO 10-16 mm² + cover
    if (b <= 35) return 137; // CCO 10/16 - 35 mm² + cover
    if (b <= 50) return 138; // CCO 10/16 - 50 mm² + cover
    return 139; // CCO 10/16 - 70 mm² + cover
  }
  if (a <= 25 && b <= 35) return 140; // CCO 25 - 35 mm² + Cover
  if (a <= 35) {
    if (b <= 35) return 141; // CCO 35 - 35 mm² + Cover
    if (b <= 70) return 142; // CCO 50 - 70 mm² + Cover
    return 143; // CCO 70 - 70 mm² + Cover
  }
  if (a <= 50) {
    if (b <= 70) return 142; // CCO 50 - 70 mm² + Cover
    if (b <= 95) return 143; // CCO 70 - 70 mm² + Cover
    return 144; // CCO 120 - 150 mm² + Cover
  }
  if (a <= 95) {
    if (b <= 95) return 143; // CCO 70 - 70 mm² + Cover
    if (b <= 150) return 144; // CCO 120 - 150 mm² + Cover
    return 146; // CCO 150 - 240 mm² + Cover
  }
  if (a <= 150) {
    if (b <= 150) return 145; // CCO 150 - 150 mm² + Cover
    return 146; // CCO 150 - 240 mm² + Cover
  }
  if (a <= 240 && b <= 240) return 147; // CCO 240 - 240 mm² + Cover
  return 148; // CCO 240 - 300 mm² + Cover
}

/**
 * Kaki tiang beton: Pondasi type C (Campuran beton), Row 1020..1025, per batang tiang baru.
 * Katalog membedakan ukuran 14/350, 13/350, 12/350, 12/200, 11/200, 9/200; tiang lain
 * memakai ukuran terdekat.
 */
export function resolvePondasiBetonRow(heightM?: number, daN?: number): number {
  const h = Number(heightM) || 9;
  const k = Number(daN) || 200;
  if (h >= 14) return 1020;
  if (h >= 13) return 1021;
  if (h >= 12) return k >= 350 ? 1022 : 1023;
  if (h >= 11) return 1024;
  return 1025;
}

/**
 * Memilih baris katalog Joint Sleeve Tension + Isolasi (Row 158..164)
 * sesuai ukuran kabel SKUTR / AL.
 */
export function resolveJointAlTensionRow(sizeMm2?: number): number {
  const s = normalizeConductorMm2(sizeMm2);
  if (s <= 16) return 158;
  if (s <= 35) return 159;
  if (s <= 50) return 160;
  if (s <= 70) return 161;
  if (s <= 95) return 162;
  if (s <= 150) return 163;
  return 164;
}

export const BOX_APP_JENIS_OPTIONS: {
  value: BoxAppJenisPengukuran;
  label: string;
  row: number;
  defaultKva: string;
  kvaOptions: string[];
}[] = [
  {
    value: "Langsung Tanpa MCB (23-41.5 kVA)",
    label: "Langsung Tanpa MCB (23 - 41,5 kVA)",
    row: 119,
    defaultKva: "23",
    kvaOptions: ["23", "33", "41.5"],
  },
  {
    value: "Langsung MCCB 41.5 kVA",
    label: "Langsung dgn MCCB (41,5 kVA)",
    row: 120,
    defaultKva: "41.5",
    kvaOptions: ["41.5"],
  },
  {
    value: "Tidak Langsung MCCB (53-197 kVA)",
    label: "Tidak Langsung MCCB (53 - 197 kVA)",
    row: 121,
    defaultKva: "105",
    kvaOptions: ["53", "66", "82.5", "105", "131", "147", "164", "197"],
  },
  {
    value: "Pengukuran TM",
    label: "Pengukuran TM (> 197 kVA)",
    row: 122,
    defaultKva: "240",
    kvaOptions: ["240", "345", "555", "690", "1110"],
  },
];

export function inferBoxAppJenisFromKva(kvaStr?: string): BoxAppJenisPengukuran {
  const kva = parseFloat(String(kvaStr || "0").replace(",", "."));
  if (kva >= 200) return "Pengukuran TM";
  if (kva >= 53) return "Tidak Langsung MCCB (53-197 kVA)";
  if (Math.abs(kva - 41.5) < 0.01) return "Langsung MCCB 41.5 kVA";
  return "Langsung Tanpa MCB (23-41.5 kVA)";
}

export function getDefaultKvaForBoxAppJenis(jenis: BoxAppJenisPengukuran): string {
  return BOX_APP_JENIS_OPTIONS.find((opt) => opt.value === jenis)?.defaultKva || "41.5";
}

export function resolveBoxAppRow(config: BoxAppConfig): number {
  const jenis = config.jenisPengukuran || inferBoxAppJenisFromKva(config.kva);
  const found = BOX_APP_JENIS_OPTIONS.find((opt) => opt.value === jenis);
  return found ? found.row : 120;
}

export function resolveBoxAppRangkaRow(
  config: BoxAppConfig,
  poleMaterial?: string,
  poleTinggi?: number,
  poleKekuatan?: number
): number | null {
  if (config.dudukan === "Tanpa Rangka") return null;
  if (config.dudukan === "Tembok") return 931;
  const isBaja =
    (poleMaterial || "").toLowerCase().includes("baja") ||
    (poleMaterial || "").toLowerCase().includes("besi");
  const t = Number(poleTinggi) || 9;
  const k = Number(poleKekuatan) || 200;

  if (!isBaja) {
    if (t >= 14) return 920;
    if (t === 13) return 921;
    if (t >= 12) return 922;
    return 923; // Beton 9m / 200 daN
  }
  if (t >= 14) return 924;
  if (t === 13) return 925;
  if (t === 12) return k >= 350 ? 926 : 927;
  if (t === 11) return 928;
  if (t <= 9) return k <= 100 ? 930 : 929;
  return 929;
}

export function buildBoxAppRabEntries(
  config: BoxAppConfig,
  poleMeta?: { material?: string; tinggi?: number; kekuatan?: number }
): SpecialWorkRabEntry[] {
  if (config.status === "Existing") return [];

  const entries: SpecialWorkRabEntry[] = [];
  const label = config.label || (config.kva ? `${config.kva} kVA` : "Box APP");

  if (config.status === "Perubahan Daya") {
    const oldCfg: BoxAppConfig = {
      jenisPengukuran: config.oldJenisPengukuran || inferBoxAppJenisFromKva(config.oldKva || "41.5"),
      kva: config.oldKva || "41.5",
      dudukan: config.oldDudukan || config.dudukan || "Tiang",
    };
    entries.push({
      sheet: "bongkar",
      row: resolveBoxAppRow(oldCfg),
      qty: 1,
      category: "JTR",
      note: `[PD Bongkar Box APP Lama ${oldCfg.kva || "41.5"} kVA] ${label}`,
    });
    if (oldCfg.dudukan !== "Tanpa Rangka" && config.bongkarRangkaLama !== false) {
      const oldRk = resolveBoxAppRangkaRow(
        oldCfg,
        poleMeta?.material,
        poleMeta?.tinggi,
        poleMeta?.kekuatan
      );
      if (oldRk) {
        entries.push({
          sheet: "bongkar",
          row: oldRk,
          qty: 1,
          category: "JTR",
          note: `[PD Bongkar Rangka APP Lama (${oldCfg.dudukan || "Tiang"})] ${label}`,
        });
      }
    }
  }

  const appRow = resolveBoxAppRow(config);
  const newPrefix =
    config.status === "Perubahan Daya"
      ? `[PD Pasang Box APP Baru ${config.kva || "41.5"} kVA] ${label}`
      : `Box APP (${label})`;
  entries.push({
    sheet: "pasang",
    row: appRow,
    qty: 1,
    category: "JTR",
    note: newPrefix,
  });

  const shouldInstallRangka =
    config.dudukan !== "Tanpa Rangka" &&
    (config.status !== "Perubahan Daya" || config.pasangRangkaBaru !== false);
  if (shouldInstallRangka) {
    const rkRow = resolveBoxAppRangkaRow(
      config,
      poleMeta?.material,
      poleMeta?.tinggi,
      poleMeta?.kekuatan
    );
    if (rkRow) {
      entries.push({
        sheet: "pasang",
        row: rkRow,
        qty: 1,
        category: "JTR",
        note:
          config.dudukan === "Tembok"
            ? `Rangka Dudukan APP Tembok (${label})`
            : `Rangka Dudukan APP Tiang (${poleMeta?.material || "Beton"} ${poleMeta?.tinggi || 9}m)`,
      });
    }
  }

  return entries;
}

function ensureKvaUnit(val: string | number | undefined, fallback = "50"): string {
  const s = String(val ?? "").trim();
  if (!s) return `${fallback} kVA`;
  if (/kva/i.test(s)) return s.replace(/\s*kva/i, " kVA");
  return `${s} kVA`;
}

export function formatGarduUpratingText(
  namaGardu?: string,
  trafoLama?: string | number,
  trafoBaru?: string | number
): string {
  const nama = (namaGardu || "").trim();
  const lama = ensureKvaUnit(trafoLama, "50");
  const baru = ensureKvaUnit(trafoBaru, "100");
  return nama
    ? `Uprating Trafo ${nama} dari ${lama} ke ${baru}`
    : `Uprating Trafo dari ${lama} ke ${baru}`;
}

export function sanitizeNoteTargetLabel(raw?: string): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw
    .replace(/\s*\([^()]*·\s*T#\d+\)\s*$/i, "")
    .trim();
  if (!cleaned) return undefined;

  if (/^(Tiang Akhir \(N\)|Titik Peta|Outlet Baru|Rehab Inlet)$/i.test(cleaned)) {
    return undefined;
  }

  const isAutoLayerSegment = (seg: string) =>
    /^(Draft\b|Layer Aktif\b|(?:SUTM|SKUTM|SKUTR|SKTM|SKTR|SR|Underbuild)\b|Tiang #\d+$)/i.test(
      seg.trim()
    );

  const parts = cleaned.split(/\s*·\s*/).map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2 && /^Tiang #\d+$/i.test(parts[parts.length - 1])) {
    // Buang "Tiang #N" serta nama layer jaringan di depannya jika ada
    const kept = parts.slice(0, Math.max(0, parts.length - 2)).filter((seg) => !isAutoLayerSegment(seg));
    cleaned = kept.join(" · ").trim();
  } else if (parts.length === 1 && isAutoLayerSegment(parts[0])) {
    cleaned = "";
  }

  return cleaned || undefined;
}

export function resolvePipaInOutletRow(params: {
  tiangType?: "1 Tiang 2 Jur" | "2 Tiang 4 Jur";
  posisi?: "Bawah" | "Samping";
  ukuran?: '2.5"' | '3"';
  material?: "Beton" | "Baja";
  tinggiKekuatan?: "14/350" | "13/350" | "12/350" | "12/200";
}): number {
  const tiangType = params.tiangType || "1 Tiang 2 Jur";
  const posisi = tiangType === "2 Tiang 4 Jur" ? "Samping" : params.posisi || "Bawah";
  const ukuran = params.ukuran || '2.5"';
  const material = params.material || "Beton";
  const tk = params.tinggiKekuatan || "12/200";
  const specIdx = tk === "14/350" ? 0 : tk === "13/350" ? 1 : tk === "12/350" ? 2 : 3;
  const matOffset = material === "Baja" ? 4 : 0;

  let base = 833;
  if (tiangType === "1 Tiang 2 Jur") {
    if (posisi === "Bawah") {
      base = ukuran === '3"' ? 841 : 833;
    } else {
      base = ukuran === '3"' ? 857 : 849;
    }
  } else {
    base = ukuran === '3"' ? 873 : 865;
  }
  return base + matOffset + specIdx;
}

export function resolveSrPoleSetRow(params: {
  isThreePhase: boolean;
  material?: string;
  tinggi?: number;
  kekuatan?: number;
}): number {
  const isBaja =
    (params.material || "").toLowerCase().includes("baja") ||
    (params.material || "").toLowerCase().includes("besi");
  const t = Number(params.tinggi) || 9;
  const k = Number(params.kekuatan) || 200;
  const base = params.isThreePhase ? 916 : 912;

  if (!isBaja) return base; // Beton 9/200
  if (t >= 11) return base + 1; // Baja 11/200
  if (k <= 100) return base + 3; // Baja 9/100
  return base + 2; // Baja 9/200
}

export function resolveJtrOrSrCableSpec(params: {
  jenisJaringan: string;
  kabelTipe?: string;
  kondukturUkuran?: number;
}): {
  row: number;
  multiplier: number;
  isSr: boolean;
  isThreePhaseSr: boolean;
  label: string;
} {
  const jj = (params.jenisJaringan || "").toUpperCase();
  const tipe = (params.kabelTipe || "").toUpperCase();
  const size = Number(params.kondukturUkuran) || (jj === "SR" ? 10 : 70);

  if (jj === "SR") {
    if (tipe.includes("4X16") || size === 416) {
      return { row: 87, multiplier: 1, isSr: true, isThreePhaseSr: true, label: "SR NFA2X 4x16 mm²" };
    }
    if (tipe.includes("2X16") || size === 16) {
      return { row: 86, multiplier: 1, isSr: true, isThreePhaseSr: false, label: "SR NFA2X 2x16 mm²" };
    }
    return { row: 85, multiplier: 1, isSr: true, isThreePhaseSr: false, label: "SR NFA2X 2x10 mm²" };
  }

  // SKUTR (termasuk SKUTR Underbuild / SUTM + SKUTR)
  if (tipe.includes("4X10") || size === 10) {
    return { row: 85, multiplier: 2, isSr: false, isThreePhaseSr: false, label: "SKUTR NFA2X 4x10 mm² (2× SR 2x10)" };
  }
  if (tipe.includes("4X16") || size === 16) {
    return { row: 87, multiplier: 1, isSr: false, isThreePhaseSr: true, label: "SKUTR NFA2X 4x16 mm²" };
  }

  const rowMap: Record<number, number> = { 35: 81, 50: 82, 70: 83, 95: 84 };
  return {
    row: rowMap[size] || 83,
    multiplier: 1,
    isSr: false,
    isThreePhaseSr: false,
    label: `SKUTR NFA2X-T ${size} mm²`,
  };
}

/** Joint Al-Cu (bimetal) standar per outlet / jurusan baru: R, S, T, N. */
export const OUTLET_JOINT_ALCU_PER_JURUSAN = 4;

/** Katalog Joint bimetal (Al-Cu) + heat shrink, Row 211..232: pasangan ukuran sesuai uraian katalog. */
const JOINT_BIMETAL_ROWS: { row: number; a: number; b: number }[] = [
  { row: 211, a: 16, b: 10 }, { row: 212, a: 16, b: 16 }, { row: 213, a: 25, b: 16 },
  { row: 214, a: 35, b: 16 }, { row: 215, a: 35, b: 25 }, { row: 216, a: 35, b: 35 },
  { row: 217, a: 50, b: 25 }, { row: 218, a: 50, b: 35 }, { row: 219, a: 50, b: 50 },
  { row: 220, a: 50, b: 70 }, { row: 221, a: 50, b: 95 }, { row: 222, a: 70, b: 35 },
  { row: 223, a: 70, b: 50 }, { row: 224, a: 70, b: 70 }, { row: 225, a: 70, b: 95 },
  { row: 226, a: 70, b: 150 }, { row: 227, a: 95, b: 70 }, { row: 228, a: 95, b: 95 },
  { row: 229, a: 95, b: 120 }, { row: 230, a: 120, b: 95 }, { row: 231, a: 150, b: 120 },
  { row: 232, a: 185, b: 150 },
];

/**
 * Pilih baris Joint bimetal (Al-Cu) untuk sambungan kabel aluminium (SKUTR) ↔ tembaga (NYY).
 * Cocokkan pasangan ukuran persis (urutan bebas), bila tidak ada ambil pasangan terdekat.
 */
export function resolveJointBimetalRow(alMm2?: number, cuMm2?: number): number {
  const al = normalizeConductorMm2(alMm2);
  const cu = normalizeConductorMm2(cuMm2);
  let best = JOINT_BIMETAL_ROWS[0];
  let bestScore = Infinity;
  for (const j of JOINT_BIMETAL_ROWS) {
    const score = Math.min(Math.abs(j.a - al) + Math.abs(j.b - cu), Math.abs(j.a - cu) + Math.abs(j.b - al));
    if (score < bestScore) {
      bestScore = score;
      best = j;
    }
  }
  return best.row;
}

export function getOutletJointAlCuQty(c: OutletBaruRabConfig): number {
  return c.jointAlCuQty ?? (c.jumlahJurusan || 1) * OUTLET_JOINT_ALCU_PER_JURUSAN;
}

/** Panjang standar kabel NYY per outlet / jurusan baru (meter). */
export const OUTLET_NYY_M_PER_JURUSAN = 36;

export function createDefaultOutletBaruConfig(garduName?: string): OutletBaruRabConfig {
  return {
    jumlahJurusan: 1,
    kabelUkuranMm: 70,
    panjangKabelM: OUTLET_NYY_M_PER_JURUSAN,
    sepatuKabelCuQty: 4,
    sepatuKabelAlCuQty: 0, // outlet baru tidak memakai Sepatu Kabel AL-CU (sambungan pakai Joint Al-Cu)
    sistimKumisanQty: 1,
    sistimKumisanUkuranMm: 70,
    fixedDeadEndQty: 1,
    jointAlCuQty: OUTLET_JOINT_ALCU_PER_JURUSAN,
    tambahPipaOutlet: false,
    pipaPosisi: "Samping",
    pipaUkuran: '2.5"',
    pipaMaterial: "Beton",
    pipaTinggiKekuatan: "12/200",
    pipaQty: 1,
    garduName,
  };
}

export function createDefaultRehabInletConfig(garduName?: string): RehabInletRabConfig {
  return {
    modeKerja: "rehab-pipa-dan-kabel",
    kabelUkuranMm: 70,
    panjangKabelM: 12,
    sepatuKabelCuQty: 4,
    sepatuKabelAlCuQty: 4,
    pipaQty: 1,
    pipaTiangType: "1 Tiang 2 Jur",
    pipaPosisi: "Bawah",
    pipaUkuran: '3"',
    pipaMaterial: "Beton",
    pipaTinggiKekuatan: "12/200",
    garduName,
  };
}

export function buildOutletBaruRabEntries(config?: OutletBaruRabConfig): SpecialWorkRabEntry[] {
  const c = config || createDefaultOutletBaruConfig();
  const entries: SpecialWorkRabEntry[] = [];
  const prefix = c.garduName ? `[Outlet Baru · ${c.garduName}]` : "[Outlet Baru]";

  const nyyRow = NYY_ROW_BY_SIZE[c.kabelUkuranMm] || 77;
  if (c.panjangKabelM > 0) {
    entries.push({ sheet: "pasang", row: nyyRow, qty: c.panjangKabelM, category: "GARDU", note: prefix });
  }
  const cuRow = SEPATU_KABEL_CU_ROW_BY_SIZE[c.kabelUkuranMm] || 194;
  if (c.sepatuKabelCuQty > 0) {
    entries.push({ sheet: "pasang", row: cuRow, qty: c.sepatuKabelCuQty, category: "GARDU", note: prefix });
  }
  // Outlet baru tidak memakai Sepatu Kabel AL-CU (termasuk catatan lama yang masih menyimpan qty-nya)
  const kumRow = KUMISAN_ROW_BY_SIZE[c.sistimKumisanUkuranMm || 70] || 892;
  if (c.sistimKumisanQty > 0) {
    entries.push({ sheet: "pasang", row: kumRow, qty: c.sistimKumisanQty, category: "JTR", note: prefix });
  }
  if (c.fixedDeadEndQty > 0) {
    entries.push({ sheet: "pasang", row: 887, qty: c.fixedDeadEndQty, category: "JTR", note: prefix });
  }
  const jointQty = getOutletJointAlCuQty(c);
  if (jointQty > 0) {
    const jointRow = resolveJointBimetalRow(c.sistimKumisanUkuranMm || 70, c.kabelUkuranMm);
    entries.push({ sheet: "pasang", row: jointRow, qty: jointQty, category: "JTR", note: `${prefix} Joint Al-Cu` });
  }
  if (c.tambahPipaOutlet && (c.pipaQty || 0) > 0) {
    const pipaRow = resolvePipaInOutletRow({
      tiangType: "1 Tiang 2 Jur",
      posisi: c.pipaPosisi || "Samping",
      ukuran: c.pipaUkuran || '2.5"',
      material: c.pipaMaterial || "Beton",
      tinggiKekuatan: c.pipaTinggiKekuatan || "12/200",
    });
    entries.push({ sheet: "pasang", row: pipaRow, qty: c.pipaQty || 1, category: "GARDU", note: prefix });
  }
  return entries;
}

export function buildRehabInletRabEntries(config?: RehabInletRabConfig): SpecialWorkRabEntry[] {
  const c = config || createDefaultRehabInletConfig();
  const entries: SpecialWorkRabEntry[] = [];
  const prefix = c.garduName ? `[Rehab Inlet · ${c.garduName}]` : "[Rehab Inlet]";
  const pipaRow = resolvePipaInOutletRow({
    tiangType: c.pipaTiangType || "1 Tiang 2 Jur",
    posisi: c.pipaPosisi || "Bawah",
    ukuran: c.pipaUkuran || '3"',
    material: c.pipaMaterial || "Beton",
    tinggiKekuatan: c.pipaTinggiKekuatan || "12/200",
  });

  if (c.pipaQty > 0) {
    if (c.modeKerja === "ganti-baru-pipa-dan-kabel") {
      entries.push({ sheet: "bongkar", row: pipaRow, qty: c.pipaQty, category: "GARDU", note: `${prefix} Bongkar pipa lama` });
      entries.push({ sheet: "pasang", row: pipaRow, qty: c.pipaQty, category: "GARDU", note: `${prefix} Pasang pipa baru` });
    } else {
      entries.push({ sheet: "perbaikan", row: pipaRow, qty: c.pipaQty, category: "GARDU", note: `${prefix} Perbaikan pipa (40%)` });
    }
  }

  if (c.modeKerja !== "perbaikan-pipa-saja") {
    const nyyRow = NYY_ROW_BY_SIZE[c.kabelUkuranMm] || 77;
    if (c.panjangKabelM > 0) {
      entries.push({ sheet: "pasang", row: nyyRow, qty: c.panjangKabelM, category: "GARDU", note: prefix });
    }
    const cuRow = SEPATU_KABEL_CU_ROW_BY_SIZE[c.kabelUkuranMm] || 194;
    if (c.sepatuKabelCuQty > 0) {
      entries.push({ sheet: "pasang", row: cuRow, qty: c.sepatuKabelCuQty, category: "GARDU", note: prefix });
    }
    const alcuRow = SEPATU_KABEL_ALCU_ROW_BY_SIZE[c.kabelUkuranMm] || 180;
    if (c.sepatuKabelAlCuQty > 0) {
      entries.push({ sheet: "pasang", row: alcuRow, qty: c.sepatuKabelAlCuQty, category: "GARDU", note: prefix });
    }
  }

  return entries;
}

export function buildGarduUpratingRabEntries(
  gardu: GarduConfig,
  poleMeta?: { material?: string; tinggi?: number; kekuatan?: number }
): SpecialWorkRabEntry[] {
  const up = gardu.uprating;
  if (!up || !up.enabled) return [];

  const entries: SpecialWorkRabEntry[] = [];
  const label = gardu.namaGardu ? `Uprating ${gardu.namaGardu}` : "Uprating Trafo";
  const normalizeKvaKey = (val?: string | number, fallback = "50") => {
    const n = parseInt(String(val || "").replace(/[^\d]/g, ""), 10);
    return Number.isFinite(n) && n > 0 ? String(n) : fallback;
  };
  const kvaLama = normalizeKvaKey(up.trafoLama || gardu.trafo, "50");
  const kvaBaru = normalizeKvaKey(up.trafoBaru || gardu.trafo, "100");
  const rowLama = TRAFO_ROW_BY_KVA[kvaLama];
  const rowBaru = TRAFO_ROW_BY_KVA[kvaBaru];

  if (rowBaru) {
    entries.push({ sheet: "pasang", row: rowBaru, qty: 1, category: "GARDU", note: `${label} -> ${kvaBaru} kVA` });
  }
  if (up.bongkarTrafoLama !== false && rowLama) {
    entries.push({ sheet: "bongkar", row: rowLama, qty: 1, category: "GARDU", note: `${label} Bongkar ${kvaLama} kVA` });
  }
  if (up.komisioning !== false) {
    entries.push({ sheet: "pasang", row: 1052, qty: 1, category: "GARDU", note: `${label} Komisioning` });
  }
  if (up.upgradeRangkaTrafo) {
    const isPortalAfter = gardu.jenis === "Portal" || up.upgradeCantolToPortal;
    entries.push({ sheet: "pasang", row: isPortalAfter ? 1043 : 1045, qty: 1, category: "GARDU", note: label });
  }
  if (up.upgradeLvBoard) {
    const is4Jur = gardu.lvBoardType === "4 Jurusan" || parseInt(kvaBaru, 10) >= 160;
    entries.push({ sheet: "pasang", row: is4Jur ? 117 : 116, qty: 1, category: "GARDU", note: label });
  }
  if (up.upgradePipaInOutlet) {
    const isPortalAfter = gardu.jenis === "Portal" || up.upgradeCantolToPortal;
    const isBaja = (poleMeta?.material || "").toLowerCase().includes("baja");
    const t = Number(poleMeta?.tinggi) || (isPortalAfter ? 14 : 12);
    const k = Number(poleMeta?.kekuatan) || 350;
    const tk: "14/350" | "13/350" | "12/350" | "12/200" =
      t >= 14 ? "14/350" : t === 13 ? "13/350" : k >= 350 ? "12/350" : "12/200";
    const pipaRow = resolvePipaInOutletRow({
      tiangType: isPortalAfter ? "2 Tiang 4 Jur" : "1 Tiang 2 Jur",
      posisi: isPortalAfter ? "Samping" : "Bawah",
      ukuran: gardu.pipaSize || '3"',
      material: isBaja ? "Baja" : "Beton",
      tinggiKekuatan: tk,
    });
    entries.push({ sheet: "pasang", row: pipaRow, qty: 1, category: "GARDU", note: label });
  }
  return entries;
}

// ─── Rehab PHB TR (LV Board): Bongkar PHB lama + Pasang PHB baru ─────────────

/** Katalog PHB TR gardu tiang (LV Board 3P): 2 Jurusan 1 Tiang = Row 116, 4 Jurusan 2 Tiang = Row 117. */
export const PHBTR_ROW_BY_JENIS: Record<PhbtrJenis, number> = {
  "2 Jurusan": 116,
  "4 Jurusan": 117,
};

export const REHAB_PHBTR_ALASAN_OPTIONS: { value: RehabPhbtrAlasan; label: string }[] = [
  { value: "keropos", label: "PHB TR keropos / rusak" },
  { value: "uprating-jurusan", label: "Uprating untuk tambah jurusan" },
  { value: "lainnya", label: "Alasan lainnya" },
];

export function createDefaultRehabPhbtrConfig(garduName?: string): RehabPhbtrRabConfig {
  return {
    alasan: "keropos",
    phbLama: "2 Jurusan",
    phbBaru: "2 Jurusan",
    qty: 1,
    garduName,
  };
}

/** Teks alasan singkat untuk label gambar, mis. "Keropos" / "Uprating tambah jurusan". */
export function getRehabPhbtrAlasanText(c: RehabPhbtrRabConfig): string {
  if (c.alasan === "uprating-jurusan") return "Uprating tambah jurusan";
  if (c.alasan === "lainnya") return c.alasanLainnya?.trim() || "Lainnya";
  return "Keropos";
}

/** Keterangan default box catatan Rehab PHB TR (ditampilkan sebagai label gambar). */
export function getRehabPhbtrDefaultText(c: RehabPhbtrRabConfig): string {
  return `Rehab PHB TR (${getRehabPhbtrAlasanText(c)})`;
}

export function buildRehabPhbtrRabEntries(config?: RehabPhbtrRabConfig): SpecialWorkRabEntry[] {
  const c = config || createDefaultRehabPhbtrConfig();
  const qty = Math.max(1, c.qty || 1);
  const prefix = c.garduName ? `[Rehab PHB TR · ${c.garduName}]` : "[Rehab PHB TR]";
  const alasan = getRehabPhbtrAlasanText(c);
  return [
    {
      sheet: "bongkar",
      row: PHBTR_ROW_BY_JENIS[c.phbLama] || 116,
      qty,
      category: "GARDU",
      note: `${prefix} Bongkar PHB TR ${c.phbLama} lama (${alasan})`,
    },
    {
      sheet: "pasang",
      row: PHBTR_ROW_BY_JENIS[c.phbBaru] || 116,
      qty,
      category: "GARDU",
      note: `${prefix} Pasang PHB TR ${c.phbBaru} baru (${alasan})`,
    },
  ];
}

/** Semua usulan pekerjaan pada satu titik catatan (data lama hanya punya `workType`). */
export function getNoteWorks(note: Pick<MapNote, "works" | "workType">): SpecialWorkType[] {
  if (note.works && note.works.length > 0) return note.works;
  if (note.workType && note.workType !== "note") return [note.workType];
  return [];
}

function buildRabEntriesForWork(note: MapNote, work: SpecialWorkType): SpecialWorkRabEntry[] {
  if (work === "outlet-baru") return buildOutletBaruRabEntries(note.outletBaru);
  if (work === "rehab-inlet") return buildRehabInletRabEntries(note.rehabInlet);
  if (work === "rehab-phbtr") return buildRehabPhbtrRabEntries(note.rehabPhbtr);
  return [];
}

export function buildSpecialWorkRabEntriesFromNote(note: MapNote): SpecialWorkRabEntry[] {
  return getNoteWorks(note).flatMap((w) => buildRabEntriesForWork(note, w));
}

function formatWorkSummary(note: MapNote, work: SpecialWorkType): string | null {
  return formatMapNoteSummaryLine({ ...note, works: undefined, workType: work });
}

/**
 * Ringkasan setiap usulan pekerjaan pada titik (satu baris per pekerjaan) untuk label gambar/PDF.
 * Bila ada lebih dari satu pekerjaan, tiap baris diberi awalan jenisnya.
 */
export function formatMapNoteSummaryLines(note: MapNote): string[] {
  const works = getNoteWorks(note);
  const prefix: Record<SpecialWorkType, string> = {
    "outlet-baru": "Outlet",
    "rehab-inlet": "Inlet",
    "rehab-phbtr": "PHB TR",
  };
  return works
    .map((w) => {
      const s = formatWorkSummary(note, w);
      if (!s) return null;
      return works.length > 1 ? `${prefix[w]}: ${s}` : s;
    })
    .filter((s): s is string => Boolean(s));
}

/** Ringkasan satu pekerjaan utama (dipakai sebagai satu baris; untuk multi-pekerjaan pakai formatMapNoteSummaryLines). */
export function formatMapNoteSummaryLine(note: MapNote): string | null {
  if (note.works && note.works.length > 1) {
    return formatMapNoteSummaryLines(note).join(" | ") || null;
  }
  if (note.workType === "outlet-baru") {
    const c = note.outletBaru || createDefaultOutletBaruConfig();
    return `${c.jumlahJurusan} Jur · NYY ${c.kabelUkuranMm}mm² ${c.panjangKabelM}m · Skun CU ${c.sepatuKabelCuQty}bh · Joint Al-Cu ${getOutletJointAlCuQty(c)}bh${c.tambahPipaOutlet ? " · +Pipa" : ""}`;
  }
  if (note.workType === "rehab-inlet") {
    const c = note.rehabInlet || createDefaultRehabInletConfig();
    const pipaLabel = `${c.pipaQty}x Pipa ${c.pipaUkuran || '3"'}`;
    if (c.modeKerja === "perbaikan-pipa-saja") {
      return `${pipaLabel} (Perbaikan 40%)`;
    }
    return `${pipaLabel} · NYY ${c.kabelUkuranMm}mm² ${c.panjangKabelM}m`;
  }
  if (note.workType === "rehab-phbtr") {
    const c = note.rehabPhbtr || createDefaultRehabPhbtrConfig();
    const qtyTxt = (c.qty || 1) > 1 ? `${c.qty}x ` : "";
    return `${qtyTxt}Bongkar PHB TR ${c.phbLama} -> Pasang ${c.phbBaru} · Alasan: ${getRehabPhbtrAlasanText(c)}`;
  }
  return null;
}
