import type { SchematicData, SurveyFormData } from "../types/schematic";
import {
  buildSceneFromSchematicData,
  exportVectorSceneToPdf,
  exportSvgStringToPng,
  renderVectorA4PagesToSvgStrings,
  type VectorKopMeta,
} from "./vectorSchematicPdf";
import type { RabSummary } from "./rab/types";
import { calculateRabVolumes } from "./rab/rabMapper";
import { convertSchematicToRabLayers } from "./rab/schematicAdapter";
import html2canvas from "html2canvas";

export async function exportSchematicToPdf(
  element: HTMLElement,
  title: string = "Gambar_Kerja_PLN"
): Promise<void> {
  const { default: jsPDF } = await import("jspdf");

  // Create high-res screenshot
  const canvas = await html2canvas(element, {
    scale: 2,
    useCORS: true,
    logging: false,
    backgroundColor: "#ffffff",
  });

  const imgData = canvas.toDataURL("image/png");

  // A4 Landscape: 297 x 210 mm
  const pdf = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const pdfWidth = 297;
  const pdfHeight = 210;

  pdf.addImage(imgData, "PNG", 0, 0, pdfWidth, pdfHeight, undefined, "FAST");

  const cleanTitle = title.replace(/[^a-zA-Z0-9_\-\s]/g, "").trim().replace(/\s+/g, "_");
  const filename = `${cleanTitle || "Gambar_Kerja_PLN"}_${Date.now()}.pdf`;
  pdf.save(filename);
}

export async function exportSchematicToPng(
  element: HTMLElement,
  title: string = "Gambar_Kerja_PLN"
): Promise<void> {
  const canvas = await html2canvas(element, {
    scale: 2,
    useCORS: true,
    logging: false,
    backgroundColor: "#ffffff",
  });

  const link = document.createElement("a");
  const cleanTitle = title.replace(/[^a-zA-Z0-9_\-\s]/g, "").trim().replace(/\s+/g, "_");
  link.download = `${cleanTitle || "Gambar_Kerja_PLN"}_${Date.now()}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

function buildA4ExportFilename(
  schematic: SchematicData,
  surveyData: SurveyFormData | undefined,
  ext: "pdf" | "png"
): string {
  const rawTitle =
    surveyData?.kop?.namaPekerjaan ||
    schematic?.kop?.namaPekerjaan ||
    "Skematik_PLN";
  const safe = rawTitle
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "Skematik_PLN";
  const dateStr = new Date().toISOString().slice(0, 10);
  return `SKEMATIK_A4_${safe}_${dateStr}.${ext}`;
}

/**
 * Ekspor skematik A4 Landscape murni berbasis vektor PDF (standar PLN).
 * Menggambar persis sesuai posisi/belokan di kanvas skematik tanpa kehilangan resolusi.
 */
/** Ringkasan RAB dari skematik (sumber lampiran List Material halaman 2 dst). */
export function computeSchematicRabSummary(schematic: SchematicData): RabSummary | undefined {
  const rabLayers = convertSchematicToRabLayers(schematic);
  return rabLayers.length > 0 ? calculateRabVolumes(rabLayers) : undefined;
}

/**
 * Semua halaman export A4 sebagai SVG (identik dengan isi PDF):
 * [0] = gambar skematik + Kop, [1..] = lampiran List Material.
 */
export function buildSchematicA4PreviewPages(
  schematic: SchematicData,
  surveyData?: SurveyFormData,
  kopOverrides?: Partial<VectorKopMeta>
): string[] {
  const scene = buildSceneFromSchematicData(schematic, surveyData, kopOverrides);
  return renderVectorA4PagesToSvgStrings(scene, computeSchematicRabSummary(schematic));
}

export async function exportSchematicVectorA4Pdf(
  schematic: SchematicData,
  surveyData?: SurveyFormData,
  kopOverrides?: Partial<VectorKopMeta>
): Promise<void> {
  const scene = buildSceneFromSchematicData(schematic, surveyData, kopOverrides);
  const rabSummary = computeSchematicRabSummary(schematic);
  await exportVectorSceneToPdf(
    scene,
    buildA4ExportFilename(schematic, surveyData, "pdf"),
    rabSummary
  );
}

/**
 * Ekspor skematik A4 Landscape PNG beresolusi tinggi (300 DPI / 3508×2480 px)
 * dari scene vektor yang identik dengan hasil PDF.
 */
export async function exportSchematicVectorA4Png(
  schematic: SchematicData,
  surveyData?: SurveyFormData,
  kopOverrides?: Partial<VectorKopMeta>,
  pageNumber = 1
): Promise<void> {
  const pages = buildSchematicA4PreviewPages(schematic, surveyData, kopOverrides);
  const idx = Math.min(Math.max(1, pageNumber), pages.length) - 1;
  const base = buildA4ExportFilename(schematic, surveyData, "png");
  const filename = pages.length > 1 ? base.replace(/\.png$/, `_hal${idx + 1}.png`) : base;
  await exportSvgStringToPng(pages[idx], filename);
}
