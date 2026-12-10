import type { NetworkLayer, UpratingSpan } from "../types/spark";
import { isDualSutmSkutr } from "./computePoleData";

/**
 * Helper Uprating Konduktor / Tiang pada jaringan existing.
 * RAB-nya dihitung di rabMapper (layer virtual bongkar & pasang); file ini untuk
 * pilihan form dan teks label gambar.
 */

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
