import type { NetworkLayer, UpratingSpan } from "../types/spark";
import { isDualSutmSkutr } from "./computePoleData";

/**
 * Helper Uprating Konduktor / Tiang pada jaringan existing.
 * RAB-nya dihitung di rabMapper (layer virtual bongkar & pasang); file ini untuk
 * pilihan form dan teks label gambar.
 */

/**
 * Tata letak simbol uprating (satuan mm gambar PDF; peta memakai skala piksel sendiri).
 * Offset tegak lurus terhadap garis tengah layer, tanda sama dengan offsetCartesianPolyline.
 * - Jaringan tunggal: garis ditutup penuh, merah di satu sisi, biru di sisi lain.
 * - Jaringan ganda (SUTM + SKUTR / Underbuild): hanya garis sisi yang di-uprating yang ditutup;
 *   garis sisi lainnya (mis. SUTM existing) tetap tampil di tempatnya.
 */
export interface UpratingSymbolLayout {
  maskOff: number;
  maskW: number;
  redOff: number;
  blueOff: number;
  /** Tepi luar garis di sisi label + arah label (label = base + dir × jarak) */
  redLabel: { base: number; dir: 1 | -1 };
  blueLabel: { base: number; dir: 1 | -1 };
}

export function getUpratingSymbolLayout(hostJenis: string, side?: "TM" | "TR"): UpratingSymbolLayout {
  if (!isDualSutmSkutr(hostJenis)) {
    return {
      maskOff: 0,
      maskW: 2.0,
      redOff: -0.55,
      blueOff: 0.55,
      redLabel: { base: -0.55, dir: -1 },
      blueLabel: { base: 0.55, dir: 1 },
    };
  }
  const isTr = side === "TR";
  if (hostJenis === "SUTM + SKUTR") {
    // Garis TM di +0.35, garis TR (putus-putus) di −0.35
    const a: 1 | -1 = isTr ? -1 : 1;
    const b: 1 | -1 = a === 1 ? -1 : 1;
    return {
      maskOff: a * 0.7,
      maskW: 1.4,
      redOff: a * 0.4,
      blueOff: a * 1.05,
      redLabel: { base: b * 0.625, dir: b },
      blueLabel: { base: a * 1.05, dir: a },
    };
  }
  // Underbuild lama: TM di 0, TR di +0.65 (jaringan ke-3 di −0.65)
  if (isTr) {
    return {
      maskOff: 0.85,
      maskW: 1.1,
      redOff: 0.65,
      blueOff: 1.25,
      redLabel: { base: -0.3, dir: -1 },
      blueLabel: { base: 1.25, dir: 1 },
    };
  }
  return {
    maskOff: 0,
    maskW: 0.8,
    redOff: -0.17,
    blueOff: 0.17,
    redLabel: { base: -0.9, dir: -1 },
    blueLabel: { base: 0.9, dir: 1 },
  };
}

/** Jenis jaringan sisi yang di-uprating (jaringan ganda TM+TR memilih sisi TM atau TR). */
export function resolveUpratingSideJenis(hostJenis: string, side?: "TM" | "TR"): string {
  if (!isDualSutmSkutr(hostJenis)) return hostJenis;
  return side === "TR" ? "SKUTR" : "SUTM";
}

/** Pilihan ukuran konduktor baru (mm²) sesuai jenis jaringan. */
export function getUpratingKonduktorSizes(jenis: string): number[] {
  if (jenis === "SKUTM") return [70, 95, 150, 240];
  if (jenis === "SKTM") return [70, 95, 150, 240, 300];
  if (jenis === "SKTR") return [70, 95, 120];
  if (jenis === "SR") return [10, 16];
  if (jenis.includes("SKUTR") && !jenis.includes("SUTM")) return [35, 50, 70, 95];
  return [35, 50, 70, 95, 120, 150, 240];
}

function konduktorText(jenis: string, konduktorJenis: string | undefined, ukuran: number | undefined): string {
  const sz = ukuran || 70;
  if (jenis.includes("SUTM")) return `${konduktorJenis || "AAAC/S"} ${sz} mm²`;
  if (jenis === "SKUTM") return `MVTIC ${sz} mm²`;
  if (jenis === "SKTM") return `NA2XSEYBY ${sz} mm²`;
  if (jenis === "SKTR") return `NYFGbY ${sz} mm²`;
  if (jenis === "SR") return `SR NFA2X ${sz} mm²`;
  return `NFA2X-T ${sz} mm²`;
}

export function describeUpratingKonduktorLama(
  host: Pick<NetworkLayer, "jenisJaringan" | "konduktorJenis" | "kondukturUkuran" | "kondukturUkuranTr">,
  sideJenis: string
): string {
  const isTrSideOfDual = isDualSutmSkutr(host.jenisJaringan) && !sideJenis.includes("SUTM");
  return konduktorText(sideJenis, host.konduktorJenis, isTrSideOfDual ? getTrKabelUkuran(host) : host.kondukturUkuran);
}

/** Label singkat pekerjaan uprating untuk gambar, mis. "Uprating AAAC/S 70 → 150 mm²". */
export function describeUpratingKonduktor(
  host: Pick<NetworkLayer, "jenisJaringan" | "konduktorJenis" | "kondukturUkuran" | "kondukturUkuranTr">,
  span: UpratingSpan
): string {
  if (!span.konduktor) return "";
  const sideJenis = resolveUpratingSideJenis(host.jenisJaringan, span.konduktor.side);
  const isTrSideOfDual = isDualSutmSkutr(host.jenisJaringan) && !sideJenis.includes("SUTM");
  const oldSz = isTrSideOfDual ? getTrKabelUkuran(host) : host.kondukturUkuran || 70;
  const newSz = span.konduktor.kondukturUkuran;
  if (sideJenis.includes("SUTM")) {
    const oldJ = host.konduktorJenis || "AAAC/S";
    const newJ = span.konduktor.konduktorJenis || oldJ;
    return oldJ === newJ
      ? `Uprating ${newJ} ${oldSz} → ${newSz} mm²`
      : `Uprating ${oldJ} ${oldSz} → ${newJ} ${newSz} mm²`;
  }
  return `Uprating ${konduktorText(sideJenis, undefined, oldSz)} → ${newSz} mm²`;
}

/** Label singkat uprating tiang, mis. "Uprating Tiang Beton 14m/350". */
export function describeUpratingTiang(span: UpratingSpan): string {
  if (!span.tiang) return "";
  return `Uprating Tiang ${span.tiang.material} ${span.tiang.tinggi}m/${span.tiang.kekuatan}`;
}

/** Uprating tiang yang mencakup tiang idx pada layer (bila ada). */
export function findTiangUpratingAt(layer: Pick<NetworkLayer, "upratingSpans">, idx: number): UpratingSpan | undefined {
  return (layer.upratingSpans || []).find(
    (s) => s.tiang && idx >= Math.min(s.startPoleIdx, s.endPoleIdx) && idx <= Math.max(s.startPoleIdx, s.endPoleIdx)
  );
}

/** Ukuran kabel sisi TR pada jaringan ganda TM + TR (data lama: ikut ukuran TM). */
export function getTrKabelUkuran(layer: Pick<NetworkLayer, "jenisJaringan" | "kondukturUkuran" | "kondukturUkuranTr">): number {
  if (isDualSutmSkutr(layer.jenisJaringan)) {
    const tr = layer.kondukturUkuranTr ?? layer.kondukturUkuran ?? 70;
    return [35, 50, 70, 95].includes(tr) ? tr : 70;
  }
  return layer.kondukturUkuran ?? 70;
}

/** Spesifikasi konduktor per sisi untuk popup / label (mis. TM "AAAC/S 70 mm²", TR "NFA2X-T 3x70+70 mm²"). */
export function describeLayerKonduktor(
  layer: Pick<NetworkLayer, "jenisJaringan" | "konduktorJenis" | "kondukturUkuran" | "kondukturUkuranTr" | "kabelTipe">
): { tm?: string; tr?: string } {
  const jj = layer.jenisJaringan;
  const sz = layer.kondukturUkuran ?? 70;
  if (isDualSutmSkutr(jj)) {
    const tr = getTrKabelUkuran(layer);
    const circuits = jj.includes("3 Jaringan") ? " (2 jalur)" : "";
    return { tm: `${layer.konduktorJenis || "AAAC/S"} ${sz} mm²`, tr: `LVTC NFA2X-T 3x${tr}+${tr} mm²${circuits}` };
  }
  if (jj.includes("SUTM")) return { tm: `${layer.konduktorJenis || "AAAC/S"} ${sz} mm²` };
  if (jj === "SKUTM") return { tm: `MVTIC NFA2XSY-T ${sz} mm²` };
  if (jj === "SKTM") return { tm: `NA2XSEYBY ${sz} mm²` };
  if (jj === "SKTR") return { tr: `NYFGbY ${sz} mm²` };
  if (jj === "SR") return { tr: layer.kabelTipe ? `SR ${layer.kabelTipe}` : `SR NFA2X ${sz} mm²` };
  if (jj.includes("SKUTR")) {
    if (layer.kabelTipe === "NFA2X 4x10" || layer.kabelTipe === "NFA2X 4x16") return { tr: layer.kabelTipe };
    return { tr: `LVTC NFA2X-T 3x${sz}+${sz} mm²` };
  }
  return { tm: `${sz} mm²` };
}

/** Konduktor baru hasil uprating untuk label, mis. "AAAC/S 150 mm²" / "NFA2X-T 95 mm²". */
export function describeUpratingKonduktorBaru(
  host: Pick<NetworkLayer, "jenisJaringan" | "konduktorJenis">,
  span: UpratingSpan
): string {
  if (!span.konduktor) return "";
  const sideJenis = resolveUpratingSideJenis(host.jenisJaringan, span.konduktor.side);
  return konduktorText(sideJenis, span.konduktor.konduktorJenis || host.konduktorJenis, span.konduktor.kondukturUkuran);
}

export interface UpratingPathSegment {
  layerId: number;
  startIdx: number;
  endIdx: number;
  /** Tiang di ujung rentang ini yang sama dengan tiang ujung rentang sebelumnya (titik sambung) */
  sharedIdx?: number;
}

/**
 * Cari jalur tiang dari (layer A, tiang awal) ke (layer B, tiang akhir) melewati titik sambung
 * antar-layer (junction / ujung yang berimpit). Hanya melewati jaringan EXISTING non-underbuild.
 * Hasil: potongan rentang per layer, berurutan sesuai jalur.
 */
export function findUpratingPath(
  layers: Pick<NetworkLayer, "id" | "poles" | "statusJaringan" | "underbuildHost">[],
  junctions: { hostLayerId: number; hostPoleIdx: number; branchLayerId: number; branchPoleIdx: number }[],
  start: { layerId: number; idx: number },
  end: { layerId: number; idx: number },
  isExisting: (status: string) => boolean
): UpratingPathSegment[] | null {
  const usable = layers.filter((l) => isExisting(l.statusJaringan) && !l.underbuildHost && l.poles.length > 0);
  const byId = new Map(usable.map((l) => [l.id, l]));
  if (!byId.has(start.layerId) || !byId.has(end.layerId)) return null;
  const key = (layerId: number, idx: number) => `${layerId}:${idx}`;
  const adj = new Map<string, { k: string; hop: boolean }[]>();
  const link = (a: string, b: string, hop: boolean) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a)!.push({ k: b, hop });
    adj.get(b)!.push({ k: a, hop });
  };
  for (const l of usable) {
    for (let i = 1; i < l.poles.length; i++) link(key(l.id, i - 1), key(l.id, i), false);
  }
  for (const j of junctions) {
    if (byId.has(j.hostLayerId) && byId.has(j.branchLayerId)) {
      link(key(j.hostLayerId, j.hostPoleIdx), key(j.branchLayerId, j.branchPoleIdx), true);
    }
  }
  // Ujung layer yang berimpit (≤ 2 m) dianggap tersambung walau tanpa data junction
  const ends = usable.flatMap((l) => [0, l.poles.length - 1].map((idx) => ({ l, idx })));
  for (let a = 0; a < ends.length; a++) {
    for (let b = a + 1; b < ends.length; b++) {
      const A = ends[a];
      const B = ends[b];
      if (A.l.id === B.l.id) continue;
      const pa = A.l.poles[A.idx];
      const pb = B.l.poles[B.idx];
      const dLat = (pa[0] - pb[0]) * 111320;
      const dLng = (pa[1] - pb[1]) * 111320 * Math.cos((pa[0] * Math.PI) / 180);
      if (Math.hypot(dLat, dLng) <= 2) link(key(A.l.id, A.idx), key(B.l.id, B.idx), true);
    }
  }

  // BFS (jalur dengan jumlah langkah tiang paling sedikit)
  const startK = key(start.layerId, start.idx);
  const endK = key(end.layerId, end.idx);
  const prev = new Map<string, string | null>([[startK, null]]);
  const queue = [startK];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === endK) break;
    for (const nb of adj.get(cur) || []) {
      if (prev.has(nb.k)) continue;
      prev.set(nb.k, cur);
      queue.push(nb.k);
    }
  }
  if (!prev.has(endK)) return null;
  const path: { layerId: number; idx: number }[] = [];
  for (let k: string | null = endK; k; k = prev.get(k) ?? null) {
    const [lid, idx] = k.split(":").map(Number);
    path.unshift({ layerId: lid, idx });
  }

  // Pecah menjadi rentang per layer
  const segments: UpratingPathSegment[] = [];
  for (const p of path) {
    const last = segments[segments.length - 1];
    if (last && last.layerId === p.layerId) {
      last.endIdx = p.idx;
    } else {
      // Rentang baru setelah lompatan titik sambung: tiang pertamanya = tiang terakhir rentang sebelumnya
      segments.push({ layerId: p.layerId, startIdx: p.idx, endIdx: p.idx, sharedIdx: last ? p.idx : undefined });
    }
  }
  // Rentang 1 tiang hasil lompatan junction (tiang yang sama dengan layer sebelumnya) dibuang
  const cleaned = segments
    .map((s) => ({
      layerId: s.layerId,
      startIdx: Math.min(s.startIdx, s.endIdx),
      endIdx: Math.max(s.startIdx, s.endIdx),
      sharedIdx: s.sharedIdx,
    }))
    .filter((s, i, arr) => s.endIdx > s.startIdx || arr.length === 1);
  return cleaned.length > 0 ? cleaned : null;
}
