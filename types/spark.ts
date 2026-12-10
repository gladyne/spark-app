export type GarduUpratingConfig = {
  enabled: boolean;
  trafoLama: string;
  trafoBaru: string;
  bongkarTrafoLama?: boolean;
  komisioning?: boolean;
  upgradeCantolToPortal?: boolean;
  upgradeRangkaTrafo?: boolean;
  upgradeLvBoard?: boolean;
  upgradePipaInOutlet?: boolean;
};

export type GarduConfig = {
  jenis: "Cantol" | "Portal";
  status?: "Baru" | "Existing";
  namaGardu?: string;
  orientasi?: "Horizontal" | "Vertikal";
  rotationDeg?: number; // rotasi bebas 0-360° (0° = Horizontal, 90° = Vertikal)
  offsetX?: number; // offset visual dari tiang induk (pixel)
  offsetY?: number; // offset visual dari tiang induk (pixel)
  trafo: string;
  fasa?: "1 phs" | "3 phs";
  lvBoardType?: "2 Jurusan" | "4 Jurusan";
  pipaSize?: '2.5"' | '3"';
  pole2Konstruksi?: string; // override konstruksi Tiang ke-2 pada Gardu Portal
  /**
   * Susunan traves Gardu Portal: 1 = satu traves (A1 / B3) untuk kedua tiang,
   * 2 = traves per tiang (konstruksi Tiang 1 & Tiang 2 masing-masing).
   * Kosong = otomatis (2 bila pole2Konstruksi diisi, selain itu 1).
   */
  portalTraves?: 1 | 2;
  uprating?: GarduUpratingConfig;
};

export type BoxAppJenisPengukuran =
  | "Langsung Tanpa MCB (23-41.5 kVA)"
  | "Langsung MCCB 41.5 kVA"
  | "Tidak Langsung MCCB (53-197 kVA)"
  | "Pengukuran TM";

export type BoxAppConfig = {
  jenisPengukuran?: BoxAppJenisPengukuran;
  kva?: string;
  dudukan?: "Tiang" | "Tembok" | "Tanpa Rangka";
  status?: "Baru" | "Existing" | "Perubahan Daya";
  oldJenisPengukuran?: BoxAppJenisPengukuran;
  oldKva?: string;
  oldDudukan?: "Tiang" | "Tembok" | "Tanpa Rangka";
  bongkarRangkaLama?: boolean;
  pasangRangkaBaru?: boolean;
  label?: string;
  offsetX?: number;
  offsetY?: number;
};

export interface StandaloneBoxApp {
  id: string;
  lat: number;
  lng: number;
  config: BoxAppConfig;
}

export type SchoorConfig = {
  jenis: "Treck" | "Druck" | "Kontramast";
  rotation?: number; // override arah 0-359°, undefined = auto bisector
};

export type PoleAttributeConfig = {
  material?: "Beton" | "Baja";
  tinggi?: number;
  kekuatan?: number;
  posisi?: "Tumpu" | "Topang-Sudut" | "Ujung";
  isolator?: "Porcelin" | "Polimer";
  hasCutOut?: boolean;
  hasArrester?: boolean;
  hasGrounding?: boolean;
  rabCategory?: "JTM" | "GARDU" | "JTR";
};

export interface SisipPoleConfig {
  material: "Beton" | "Baja";
  tinggi: number;
  kekuatan: number;
  isJtmSupport?: boolean; // Khusus pada jaringan SUTM + SKUTR / Underbuild
}

export interface UnderbuildHostRef {
  hostLayerId: number;
  startPoleIdx: number;
  endPoleIdx: number;
  /** 1 = SKUTR tunggal, 2 = Double Circuit, 3 = Triple Circuit */
  circuits?: 1 | 2 | 3;
}

/**
 * Uprating pada rentang tiang jaringan EXISTING:
 * - konduktor: bongkar konduktor lama + pasang konduktor baru sepanjang rentang
 * - tiang: bongkar tiang & konstruksi lama + pasang tiang & konstruksi baru (+ kaki tiang beton)
 */
export interface UpratingSpan {
  id: string;
  startPoleIdx: number;
  endPoleIdx: number;
  konduktor?: {
    /** Sisi yang di-uprating pada jaringan ganda (SUTM + SKUTR / SUTM + TR Underbuild) */
    side?: "TM" | "TR";
    konduktorJenis?: "AAAC" | "AAAC/S";
    kondukturUkuran: number;
  };
  tiang?: {
    material: "Beton" | "Baja";
    tinggi: number;
    kekuatan: number;
  };
  /** Uprating lintas layer: rentang-rentang dari satu pekerjaan memakai groupId yang sama */
  groupId?: string;
  /** Tiang titik sambung yang sudah dihitung di rentang layer lain (tidak dihitung ganda) */
  sharedPoleIdxs?: number[];
  createdAt: number;
  updatedAt: number;
}

export type NetworkLayer = {
  id: number;
  label: string;
  poles: [number, number][];
  line: [number, number][];
  jenisJaringan: string;
  statusJaringan: string;
  offsetSide: number;
  jarakGawang: number;
  tinggiTiang: number;
  materialTiang: string;
  kekuatanTiang?: number;
  posisiTiang?: "Tumpu" | "Topang-Sudut" | "Ujung";
  konduktorJenis?: "AAAC" | "AAAC/S";
  kabelTipe?: string;
  rabCategory?: "JTM" | "GARDU" | "JTR";
  poleAttributes?: Record<number, PoleAttributeConfig>;
  sisipPoles?: Record<number, SisipPoleConfig>;
  underbuildHost?: UnderbuildHostRef;
  gardus: Record<number, GarduConfig>;
  boxApps?: Record<number, BoxAppConfig>;
  schoors: Record<number, SchoorConfig>;
  konstruksiOverrides: Record<number, string>;
  autoSchoor: boolean;
  autoSchoorThreshold: number;
  autoSchoorJenis?: SchoorConfig["jenis"];
  kondukturUkuran?: number;
  /**
   * Ukuran kabel sisi TR (SKUTR / LVTC NFA2X-T) pada jaringan ganda
   * SUTM + SKUTR / SUTM + TR Underbuild. Kosong = mengikuti kondukturUkuran (data lama).
   */
  kondukturUkuranTr?: number;
  /**
   * Ujung jaringan ini tersambung di Tiang 2 Gardu Portal (bukan tiang induk).
   * Hanya untuk tampilan gambar; koordinat & RAB tetap di tiang induk gardu.
   */
  garduTiang2?: { start?: boolean; end?: boolean };
  /** Pekerjaan uprating konduktor / tiang pada rentang tiang jaringan existing ini */
  upratingSpans?: UpratingSpan[];
};

export type HistoryState = {
  poles: [number, number][];
  line: [number, number][];
  gardus: Record<number, GarduConfig>;
  schoors: Record<number, SchoorConfig>;
};

export type Connection = {
  id: number;
  from: [number, number];
  to: [number, number];
};

export type PoleData = {
  jtrTypeShort: string;
  jtrTypeLong: string;
  jtmTypeShort: string;
  jtmTypeLong: string;
  kabelTypeShort: string;
  kabelTypeLong: string;
  skutmTypeShort: string;
  skutmTypeLong: string;
  isGrounded: boolean;
  angle: number;
  turnSign: number;  // +1 = kanan/Treck, -1 = kiri/Druck, 0 = lurus/endpoint
};

// Informasi snap titik awal/akhir ke jaringan tersimpan.
// isMidLine membedakan apakah snap ke endpoint tiang (false/undefined)
// atau ke titik tengah di atas segmen garis (true = tee-off / cabang).
// poleIdx: index ke layer.poles[] untuk vertex snap (undefined jika mid-line).
export type SnapInfo = {
  layerId: number;
  label: string;
  isMidLine?: boolean;
  poleIdx?: number;
  sisipConfig?: SisipPoleConfig;
  standaloneBoxAppId?: string;
  /** Titik pengambilan di Tiang 2 Gardu Portal (tampilan saja; koordinat tetap tiang induk). */
  garduTiang2?: boolean;
};

// State "klik pertama" dalam mode connect (tiang BRANCH).
export type ConnectFirstState = {
  layerId: number;
  poleIdx: number;
  coord: [number, number];
  standaloneBoxAppId?: string;
} | null;

// Junction topologis: dua tiang dari layer berbeda melebur ke satu koordinat.
// Tiang branch (branchPoleIdx) di-suppress dari render; tiang host (hostPoleIdx)
// mendapat indikator A3 ungu.
export type JunctionInfo = {
  id: number;
  hostLayerId: number;
  hostPoleIdx: number;
  branchLayerId: number;
  branchPoleIdx: number;
  hostCoord: [number, number];
};

// ─── Tipe data drag-to-connect ────────────────────────────────────────────────
export interface DragSource {
  layerId: number;      // ID layer (bisa ACTIVE_LAYER_ID atau savedLayer.id)
  label: string;
  pos: [number, number];
  poleIdx: number;
  isFromActiveLayer?: boolean;
}

export interface DragTarget {
  layerId: number;
  label: string;
  pos: [number, number];
  poleIdx: number;
  isFromActiveLayer?: boolean;
}

export type MapNoteColor = "amber" | "red" | "blue" | "emerald";

export type MapNoteWorkType = "note" | "outlet-baru" | "rehab-inlet" | "rehab-phbtr";

/** Jenis usulan pekerjaan khusus (ber-RAB) yang bisa digabung dalam satu titik catatan. */
export type SpecialWorkType = Exclude<MapNoteWorkType, "note">;
export const SPECIAL_WORK_TYPES: SpecialWorkType[] = ["outlet-baru", "rehab-inlet", "rehab-phbtr"];

/** Alasan Rehab PHB TR (LV Board): keropos/rusak, uprating tambah jurusan, atau lainnya. */
export type RehabPhbtrAlasan = "keropos" | "uprating-jurusan" | "lainnya";
export type PhbtrJenis = "2 Jurusan" | "4 Jurusan";

export interface RehabPhbtrRabConfig {
  alasan: RehabPhbtrAlasan;
  alasanLainnya?: string;
  /** PHB TR lama yang dibongkar */
  phbLama: PhbtrJenis;
  /** PHB TR baru yang dipasang */
  phbBaru: PhbtrJenis;
  qty: number;
  garduName?: string;
}

export interface OutletBaruRabConfig {
  jumlahJurusan: number;
  kabelUkuranMm: 50 | 70 | 95 | 120 | 150;
  panjangKabelM: number;
  sepatuKabelCuQty: number;
  sepatuKabelAlCuQty: number;
  sistimKumisanQty: number;
  sistimKumisanUkuranMm?: 35 | 50 | 70;
  fixedDeadEndQty: number;
  /** Joint Al-Cu (bimetal) NYY tembaga ↔ SKUTR aluminium. undefined = standar 4 bh per jurusan. */
  jointAlCuQty?: number;
  tambahPipaOutlet?: boolean;
  pipaPosisi?: "Bawah" | "Samping";
  pipaUkuran?: '2.5"' | '3"';
  pipaMaterial?: "Beton" | "Baja";
  pipaTinggiKekuatan?: "14/350" | "13/350" | "12/350" | "12/200";
  pipaQty?: number;
  garduName?: string;
}

export interface RehabInletRabConfig {
  modeKerja: "rehab-pipa-dan-kabel" | "perbaikan-pipa-saja" | "ganti-baru-pipa-dan-kabel";
  kabelUkuranMm: 50 | 70 | 95 | 120 | 150;
  panjangKabelM: number;
  sepatuKabelCuQty: number;
  sepatuKabelAlCuQty: number;
  pipaQty: number;
  pipaTiangType?: "1 Tiang 2 Jur" | "2 Tiang 4 Jur";
  pipaPosisi?: "Bawah" | "Samping";
  pipaUkuran?: '2.5"' | '3"';
  pipaMaterial?: "Beton" | "Baja";
  pipaTinggiKekuatan?: "14/350" | "13/350" | "12/350" | "12/200";
  garduName?: string;
}

/** Simbol pendukung gaya Draw.io di Mode Peta (koordinat lat/lng). */
export type MapAnnotationKind = "line" | "arrow" | "double-arrow" | "rect" | "ellipse" | "fence";

export interface MapAnnotation {
  id: string;
  kind: MapAnnotationKind;
  /** line/arrow/fence: titik-titik jalur. rect/ellipse: 2 titik sudut berlawanan. */
  points: [number, number][];
  color: string;
  weight: number;
  dashed?: boolean;
  label?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MapNote {
  id: string;
  lat: number;
  lng: number;
  text: string;
  color?: MapNoteColor;
  /** Pekerjaan utama (kompatibilitas data lama). */
  workType?: MapNoteWorkType;
  /** Semua usulan pekerjaan pada titik ini (bisa lebih dari satu, mis. Outlet Baru + Rehab PHB TR). */
  works?: SpecialWorkType[];
  outletBaru?: OutletBaruRabConfig;
  rehabInlet?: RehabInletRabConfig;
  rehabPhbtr?: RehabPhbtrRabConfig;
  offsetX?: number;
  offsetY?: number;
  targetLabel?: string;
  author?: string;
  createdAt: number;
  updatedAt: number;
}
