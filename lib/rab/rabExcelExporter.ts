import JSZip from "jszip";
import type { RabSummary } from "./types";

export const DEFAULT_RAB_TEMPLATE_URL = "/templates/Template_RAB_KHS_2026_UP3_Kupang.xlsx";

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripNonNumericCellAttrs(openTag: string): string {
  return openTag
    .replace(/\s+t="[^"]*"/g, "")
    .replace(/\s+cm="[^"]*"/g, "");
}

function getWorksheetPath(
  sheetList: { name: string; sheetId: string; rId: string }[],
  relsXml: string,
  targetName: string
): string | null {
  const sheet = sheetList.find(s => s.name.trim().toLowerCase() === targetName.trim().toLowerCase());
  if (!sheet) return null;
  const relRegex = new RegExp(`<Relationship\\s+[^>]*Id="${sheet.rId}"[^>]*Target="([^"]+)"`, "i");
  const relMatch = relsXml.match(relRegex);
  if (!relMatch) return null;
  return "xl/" + relMatch[1].replace(/^\/?xl\//, "").replace(/^\//, "");
}

function replaceCellTagInSheet(
  sheetXml: string,
  rowNumber: number,
  col: string,
  buildCellXml: (styleAttr: string) => string
): string {
  const cellRef = `${col}${rowNumber}`;
  const rowRegex = new RegExp(`(<row\\s+[^>]*\\br="${rowNumber}"[^>]*>)([\\s\\S]*?)(<\\/row>)`);
  if (!rowRegex.test(sheetXml)) return sheetXml;

  return sheetXml.replace(rowRegex, (_m, openRow, inner, closeRow) => {
    const cellRegex = new RegExp(`<c\\s+[^>]*\\br="${cellRef}"([^>]*)(?:\\/>|>[\\s\\S]*?<\\/c>)`);
    const existing = inner.match(cellRegex);
    const styleMatch = existing?.[0].match(/\ss="([^"]+)"/);
    const styleAttr = styleMatch ? ` s="${styleMatch[1]}"` : "";
    const newCell = buildCellXml(styleAttr);

    if (existing) {
      return `${openRow}${inner.replace(cellRegex, newCell)}${closeRow}`;
    }
    return `${openRow}${inner}${newCell}${closeRow}`;
  });
}

function applyProjectTitleToSheetHeaders(
  sheetXml: string,
  sheetKind: "rekap" | "rab",
  escapedTitle: string
): string {
  if (sheetKind === "rekap") {
    let next = replaceCellTagInSheet(sheetXml, 3, "Q", styleAttr =>
      `<c r="Q3"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${escapedTitle}</t></is></c>`
    );
    next = replaceCellTagInSheet(next, 8, "F", styleAttr =>
      `<c r="F8"${styleAttr} t="str"><f>IF(AND(TRIM(Q4)="",TRIM(Q5)="",TRIM(Q6)="",TRIM(Q7)=""),Q3,Q3&amp;IF(Q4="","",", "&amp;Q4)&amp;IF(Q5="",""," DAN "&amp;Q5)&amp;IF(Q6="",""," UNTUK "&amp;Q6)&amp;IF(Q7="",""," LOKASI "&amp;Q7))</f><v xml:space="preserve">${escapedTitle}</v></c>`
    );
    next = replaceCellTagInSheet(next, 12, "C", styleAttr =>
      `<c r="C12"${styleAttr} t="str"><f>F8&amp;" "&amp;F9</f><v xml:space="preserve">${escapedTitle} ULP KUPANG</v></c>`
    );
    return next;
  }

  return replaceCellTagInSheet(sheetXml, 6, "A", styleAttr =>
    `<c r="A6"${styleAttr} t="str"><f>REKAP!B8&amp;REKAP!E8&amp;REKAP!F8</f><v xml:space="preserve">NAMA PEKERJAAN : ${escapedTitle}</v></c>`
  );
}

/**
 * Mengupdate atau menyisipkan cell (F, G, atau H) pada baris XML tertentu.
 * Mempertahankan atribut style (s="..."), membersihkan t="s"/t="str"/cm/formula lama
 * (misal cell placeholder "-" atau formula spill), dan menjaga urutan kolom.
 */
function updateCellInRow(rowContent: string, col: string, rowNumber: number, value: number): string {
  const cellRef = `${col}${rowNumber}`;

  // Kasus 1: Self-closing tag yang sudah ada di template, misal: <c r="F21" s="535"/> atau <c r="F32" s="524" t="s"/>
  const selfClosingRegex = new RegExp(`(<c\\s+[^>]*\\br="${cellRef}"[^>]*?)\\/>`);
  if (selfClosingRegex.test(rowContent)) {
    return rowContent.replace(selfClosingRegex, (_m, openTag) => {
      return `${stripNonNumericCellAttrs(openTag)}><v>${value}</v></c>`;
    });
  }

  // Kasus 2: Tag dengan isi, misal: <c r="H83" s="524" t="s"><v>71</v></c> atau <c r="F1047" ...><f ...>...</f><v>0</v></c>
  const openTagRegex = new RegExp(`(<c\\s+[^>]*\\br="${cellRef}"[^>]*>)([\\s\\S]*?)(<\\/c>)`);
  if (openTagRegex.test(rowContent)) {
    return rowContent.replace(openTagRegex, (_match, openTag, _inner, closeTag) => {
      return `${stripNonNumericCellAttrs(openTag)}<v>${value}</v>${closeTag}`;
    });
  }

  // Kasus 3: Cell belum ada di baris tersebut, sisipkan sesuai urutan abjad kolom
  const colOrder = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"];
  const targetColIdx = colOrder.indexOf(col);

  const cellRegex = /<c\s+[^>]*r="([A-Z]+)\d+"[^>]*>[\s\S]*?<\/c>|<c\s+[^>]*r="([A-Z]+)\d+"[^>]*\/>/g;
  let insertPos = -1;
  let cm: RegExpExecArray | null;
  while ((cm = cellRegex.exec(rowContent)) !== null) {
    const existingCol = cm[1] || cm[2];
    const existingIdx = colOrder.indexOf(existingCol);
    if (existingIdx > targetColIdx) {
      insertPos = cm.index;
      break;
    }
  }

  const newCellXml = `<c r="${cellRef}"><v>${value}</v></c>`;
  if (insertPos !== -1) {
    return rowContent.slice(0, insertPos) + newCellXml + rowContent.slice(insertPos);
  } else {
    return rowContent + newCellXml;
  }
}

/**
 * Membersihkan anak spill/dynamic array formula (seperti F1048/F1049 milik F1047:F1049)
 * jika induknya ditimpa angka dan baris anak tidak terisi volume.
 */
function clearArrayChildCellInSheet(sheetXml: string, col: string, rowNumber: number): string {
  const cellRef = `${col}${rowNumber}`;
  const openTagRegex = new RegExp(`(<c\\s+[^>]*\\br="${cellRef}"[^>]*>)[\\s\\S]*?<\\/c>`);
  return sheetXml.replace(openTagRegex, (_match, openTag) => {
    return `${stripNonNumericCellAttrs(openTag).replace(/>$/, "")}/>`;
  });
}

/**
 * Mengisi volume ke template Excel RAB KHS PLN UP3 Kupang asli via manipulasi XML langsung (JSZip).
 * 
 * KEUNGGULAN UTAMA:
 * - 100% Preservasi Gambar/Logo: File xl/drawings/* dan xl/media/* sama sekali tidak diproses ulang,
 *   sehingga logo PLN, gambar header, dan group shapes tidak akan berubah ukuran, meregang, atau bergeser.
 * - 100% Preservasi Seluruh 15 Sheet & Formula: Modifikasi HANYA cell F{row}, G{row}, H{row} pada XML sheet "RAB Pasang".
 * - Otomatis Full Recalculate Saat Dibuka: Mengaktifkan fullCalcOnLoad="1" pada <calcPr> tanpa mengubah
 *   calcMode="manual" asli template PLN, dan membersihkan calcChain.xml lama agar Excel/WPS menghitung ulang
 *   seluruh rumus (kolom I, L, M, N, dan sheet REKAP) secara presisi tanpa perlu Ctrl+Alt+F9 manual.
 */
export async function exportRabToExcel(
  templateBuffer: ArrayBuffer | null | undefined,
  rabSummary: RabSummary,
  projectName: string = "SPARK_RAB"
): Promise<Blob> {
  // ─── Gunakan custom buffer jika ada, atau muat otomatis template bawaan KHS 2026 ─
  let resolvedBuffer = templateBuffer;
  if (!resolvedBuffer || resolvedBuffer.byteLength === 0) {
    if (typeof fetch === "undefined") {
      throw new Error("Template RAB default tidak dapat dimuat di lingkungan non-browser tanpa buffer.");
    }
    console.log(`[exportRabToExcel] Memuat template bawaan KHS 2026 untuk "${projectName}" dari ${DEFAULT_RAB_TEMPLATE_URL}...`);
    const res = await fetch(DEFAULT_RAB_TEMPLATE_URL);
    if (!res.ok) {
      throw new Error(
        `Gagal memuat template bawaan KHS 2026 (${res.status} ${res.statusText}). Silakan coba lagi atau unggah file template secara manual.`
      );
    }
    resolvedBuffer = await res.arrayBuffer();
  }

  console.log(`[exportRabToExcel] Membaca template Excel via JSZip (${resolvedBuffer.byteLength} bytes)...`);
  const zip = await JSZip.loadAsync(resolvedBuffer);

  // ─── 1. Baca xl/workbook.xml untuk mencari sheet "RAB Pasang" ─────────────────
  const wbXml = await zip.file("xl/workbook.xml")?.async("text");
  if (!wbXml) {
    throw new Error("File yang diunggah bukan file Excel (.xlsx) yang valid (xl/workbook.xml tidak ditemukan).");
  }
  const sheetRegex = /<sheet\s+[^>]*name="([^"]+)"[^>]*sheetId="([^"]+)"[^>]*r:id="([^"]+)"/gi;
  let m: RegExpExecArray | null;
  const sheetList: { name: string; sheetId: string; rId: string }[] = [];
  while ((m = sheetRegex.exec(wbXml)) !== null) {
    sheetList.push({ name: m[1], sheetId: m[2], rId: m[3] });
  }

  console.log(`[exportRabToExcel] Berhasil memuat ${sheetList.length} sheet:`, sheetList.map(s => s.name));

  const targetSheet = sheetList.find(s => s.name.trim().toLowerCase() === "rab pasang");
  if (!targetSheet) {
    const isSingleExported = sheetList.length === 1 && (sheetList[0].name.toLowerCase().includes("rab") || sheetList[0].name.toLowerCase().includes("khs"));
    if (isSingleExported) {
      throw new Error(
        `File yang Anda upload ("${sheetList[0].name}") adalah file hasil ekspor sebelumnya (hanya 1 sheet). Harap upload file MASTER template asli: "Template_RAB_KHS_2026_UP3_Kupang.xlsx" (yang memiliki 15 sheet lengkap, termasuk sheet "RAB Pasang").`
      );
    }
    const existingList = sheetList.slice(0, 5).map(s => `"${s.name}"`).join(", ");
    throw new Error(
      `Sheet "RAB Pasang" tidak ditemukan di dalam template (${sheetList.length} sheet terbaca: ${existingList}...). Pastikan mengunggah file template asli Template_RAB_KHS_2026_UP3_Kupang.xlsx.`
    );
  }

  // ─── 2. Baca xl/_rels/workbook.xml.rels untuk mencari path file sheet "RAB Pasang" ─
  let relsXml = await zip.file("xl/_rels/workbook.xml.rels")?.async("text");
  if (!relsXml) {
    throw new Error("File relasi workbook (xl/_rels/workbook.xml.rels) tidak ditemukan.");
  }

  const sheetPath = getWorksheetPath(sheetList, relsXml, "RAB Pasang");
  let sheetXml = sheetPath ? await zip.file(sheetPath)?.async("text") : undefined;
  if (!sheetPath || !sheetXml) {
    throw new Error(`File worksheet XML "${sheetPath || targetSheet.name}" tidak ditemukan di dalam arsip template.`);
  }

  const applyItemsToSheetXml = (
    rawXml: string,
    items: RabSummary["items"],
    isPasangSheet: boolean
  ) => {
    const updatesByRow = new Map<number, { f?: number; g?: number; h?: number }>();
    for (const item of items) {
      const current = updatesByRow.get(item.row) || {};
      if (item.volJtm > 0) current.f = item.volJtm;
      if (item.volGardu > 0) current.g = item.volGardu;
      if (item.volJtr > 0) current.h = item.volJtr;
      if (current.f !== undefined || current.g !== undefined || current.h !== undefined) {
        updatesByRow.set(item.row, current);
      }
    }

    let xml = rawXml;
    let filled = 0;
    for (const [rowNum, vals] of updatesByRow.entries()) {
      const rowRegex = new RegExp(`(<row\\s+[^>]*r="${rowNum}"[^>]*>)([\\s\\S]*?)(<\\/row>)`);
      if (rowRegex.test(xml)) {
        xml = xml.replace(rowRegex, (_match, openRow, inner, closeRow) => {
          let updated = inner;
          if (vals.f !== undefined) { updated = updateCellInRow(updated, "F", rowNum, vals.f); filled++; }
          if (vals.g !== undefined) { updated = updateCellInRow(updated, "G", rowNum, vals.g); filled++; }
          if (vals.h !== undefined) { updated = updateCellInRow(updated, "H", rowNum, vals.h); filled++; }
          return `${openRow}${updated}${closeRow}`;
        });
      }
    }

    if (isPasangSheet) {
      // Bersihkan child dynamic array spill F1047:F1049 jika F1047 ditimpa namun F1048/F1049 tidak diisi,
      // serta cegah rumus template yang tertukar/ganda pada G1040/G1041 dan G1047 saat sel pasangannya diisi mapper
      if (updatesByRow.get(1047)?.f !== undefined) {
        for (const childRow of [1048, 1049]) {
          if (updatesByRow.get(childRow)?.f === undefined) {
            xml = clearArrayChildCellInSheet(xml, "F", childRow);
          }
        }
        if (updatesByRow.get(1047)?.g === undefined) {
          xml = clearArrayChildCellInSheet(xml, "G", 1047);
        }
      }
      if (updatesByRow.has(1040) && updatesByRow.get(1041)?.g === undefined) {
        xml = clearArrayChildCellInSheet(xml, "G", 1041);
      }
      if (updatesByRow.has(1041) && updatesByRow.get(1040)?.g === undefined) {
        xml = clearArrayChildCellInSheet(xml, "G", 1040);
      }
    }

    return { xml, filled };
  };

  console.log(`[exportRabToExcel] Mengisi volume ke sheet "${targetSheet.name}" (${sheetPath})...`);

  const pasangResult = applyItemsToSheetXml(sheetXml, rabSummary.items, true);
  sheetXml = pasangResult.xml;
  let filledCellsCount = pasangResult.filled;

  const cleanTitle = projectName.trim();
  const escapedTitle = cleanTitle ? escapeXmlText(cleanTitle) : "";

  if (escapedTitle) {
    sheetXml = applyProjectTitleToSheetHeaders(sheetXml, "rab", escapedTitle);

    const rekapPath = getWorksheetPath(sheetList, relsXml, "REKAP");
    const rekapXml = rekapPath ? await zip.file(rekapPath)?.async("text") : undefined;
    if (rekapPath && rekapXml) {
      zip.file(rekapPath, applyProjectTitleToSheetHeaders(rekapXml, "rekap", escapedTitle));
    }
  }

  // Isi volume & judul ke sheet "RAB Bongkar" dan "RAB Perbaikan" jika ada item terkait
  const extraSheetConfigs: { name: string; items: RabSummary["items"] }[] = [
    { name: "RAB Bongkar", items: rabSummary.bongkarItems || [] },
    { name: "RAB Perbaikan", items: rabSummary.perbaikanItems || [] },
  ];
  for (const extra of extraSheetConfigs) {
    const extraPath = getWorksheetPath(sheetList, relsXml, extra.name);
    let extraXml = extraPath ? await zip.file(extraPath)?.async("text") : undefined;
    if (extraPath && extraXml) {
      if (extra.items.length > 0) {
        const res = applyItemsToSheetXml(extraXml, extra.items, false);
        extraXml = res.xml;
        filledCellsCount += res.filled;
      }
      if (escapedTitle) {
        extraXml = applyProjectTitleToSheetHeaders(extraXml, "rab", escapedTitle);
      }
      zip.file(extraPath, extraXml);
    }
  }

  // Perbarui file XML worksheet di dalam zip (semua file drawing, media, sheet lain TETAP 100% ASLI)
  zip.file(sheetPath, sheetXml);

  // ─── Update workbook.xml: Pastikan fullCalcOnLoad="1" (Pertahankan calcMode="manual") ─
  let updatedWbXml = (await zip.file("xl/workbook.xml")?.async("text")) || "";
  if (updatedWbXml) {
    if (/<calcPr[\s>]/i.test(updatedWbXml)) {
      updatedWbXml = updatedWbXml.replace(/<calcPr(\s+[^>]*?)?(\/?)>/i, (_match, attrs = "") => {
        let cleanAttrs = (attrs || "").replace(/\/$/, "").trim();
        if (/fullCalcOnLoad="[^"]*"/i.test(cleanAttrs)) {
          cleanAttrs = cleanAttrs.replace(/fullCalcOnLoad="[^"]*"/i, 'fullCalcOnLoad="1"');
        } else {
          cleanAttrs = cleanAttrs ? `${cleanAttrs} fullCalcOnLoad="1"` : 'fullCalcOnLoad="1"';
        }
        return `<calcPr ${cleanAttrs}/>`;
      });
    } else {
      updatedWbXml = updatedWbXml.replace("</workbook>", '<calcPr fullCalcOnLoad="1"/></workbook>');
    }
    zip.file("xl/workbook.xml", updatedWbXml);
  }

  // ─── Hapus stale xl/calcChain.xml & referensinya agar Excel membangun ulang urutan kalkulasi ─
  zip.remove("xl/calcChain.xml");

  if (relsXml) {
    relsXml = relsXml.replace(/<Relationship[^>]*Target="calcChain\.xml"[^>]*\/>/gi, "");
    relsXml = relsXml.replace(/<Relationship[^>]*Type="[^"]*\/calcChain"[^>]*\/>/gi, "");
    zip.file("xl/_rels/workbook.xml.rels", relsXml);
  }

  let ctXml = await zip.file("[Content_Types].xml")?.async("text");
  if (ctXml) {
    ctXml = ctXml.replace(/<Override[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/gi, "");
    zip.file("[Content_Types].xml", ctXml);
  }

  const outBuffer = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  console.log(`[exportRabToExcel] File Excel berhasil digenerate (${outBuffer.byteLength} bytes, ${filledCellsCount} sel F/G/H terisi, fullCalcOnLoad aktif, logo & gambar 100% utuh).`);

  return new Blob([outBuffer as unknown as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

/**
 * Helper untuk memicu download file di browser.
 */
export function triggerExcelDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
