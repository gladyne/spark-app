import type { jsPDF } from "jspdf";
import type { VectorKopMeta, VectorLegendRow, VectorSchematicScene } from "../vectorSchematicPdf";
import { PLN_LOGO_ASPECT, PLN_LOGO_DATA_URL } from "../plnLogoDataUrl";

export interface VectorKopPersetujuan {
  roleTitle: string;
  staffTitle: string;
  nama: string;
}

export const UP3_KOP_LAYOUT = {
  pageW: 297,
  pageH: 210,
  outerFrame: { x: 5, y: 5, w: 287, h: 200 },
  innerFrame: { x: 6.5, y: 6.5, w: 284, h: 197 },
  drawArea: { x: 9.5, y: 9.5, w: 278, h: 127 },
  footerTop: 138,
  footerBottom: 202,
  footerH: 64,
  leftPanel: { x: 7.5, y: 138, w: 94, h: 64 },
  legendBox: { x: 7.5, y: 138, w: 94, h: 24.5 },
  measBox: { x: 7.5, y: 163.5, w: 94, h: 38.5 },
  centerPanel: { x: 102.5, y: 138, w: 74, h: 64 },
  rightPanel: { x: 177.5, y: 138, w: 112, h: 64 },
} as const;

export interface VectorCanvasTarget {
  rect: (x: number, y: number, w: number, h: number, opts?: { fill?: string; stroke?: string; lineW?: number }) => void;
  line: (x1: number, y1: number, x2: number, y2: number, stroke?: string, lineW?: number, dash?: [number, number]) => void;
  poly: (pts: [number, number][], opts?: { fill?: string; stroke?: string; lineW?: number }) => void;
  circle: (cx: number, cy: number, r: number, opts?: { fill?: string; stroke?: string; lineW?: number }) => void;
  text: (
    str: string,
    x: number,
    y: number,
    opts?: { sizePt?: number; bold?: boolean; color?: string; align?: "left" | "center" | "right" }
  ) => void;
  wrapText: (str: string, maxW: number, sizePt: number, bold?: boolean) => string[];
  clipText: (str: string, maxW: number, sizePt: number, bold?: boolean) => string;
  image?: (dataUrl: string, x: number, y: number, w: number, h: number) => void;
}

export function formatKupangDate(raw?: string): string {
  if (raw && raw.trim()) {
    const t = raw.trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
    if (iso) return `${iso[3]} / ${iso[2]} / ${iso[1]}`;
    return t;
  }
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();
  return `${dd} / ${mm} / ${yyyy}`;
}

export function normalizeKupangTitle(rawTitle?: string): string {
  const clean = (rawTitle || "JARINGAN DISTRIBUSI").trim().toUpperCase();
  if (!clean) return "PEKERJAAN KONSTRUKSI JARINGAN DISTRIBUSI";
  if (clean.startsWith("PEKERJAAN")) return clean;
  return `PEKERJAAN KONSTRUKSI JARINGAN DISTRIBUSI ${clean}`;
}

/** Draw Official Yellow PLN Logo (PNG asset with vector fallback). */
function drawPlnBadge(cv: VectorCanvasTarget, x: number, y: number, w: number, h: number) {
  if (cv.image) {
    let fitW = w;
    let fitH = fitW / PLN_LOGO_ASPECT;
    if (fitH > h) {
      fitH = h;
      fitW = fitH * PLN_LOGO_ASPECT;
    }
    const fitX = x + (w - fitW) / 2;
    const fitY = y + (h - fitH) / 2;
    cv.image(PLN_LOGO_DATA_URL, fitX, fitY, fitW, fitH);
    return;
  }

  const badgeH = h * 0.78;
  const lx = (u: number) => x + u * w;
  const ly = (v: number) => y + v * badgeH;

  cv.rect(x, y, w, badgeH, { fill: "#facc15", stroke: "#0f172a", lineW: 0.25 });
  cv.poly(
    [
      [lx(0.58), ly(0.08)],
      [lx(0.24), ly(0.52)],
      [lx(0.52), ly(0.52)],
      [lx(0.40), ly(0.92)],
      [lx(0.76), ly(0.45)],
      [lx(0.50), ly(0.45)],
    ],
    { fill: "#dc2626", stroke: "#991b1b", lineW: 0.15 }
  );
  cv.line(lx(0.16), ly(0.75), lx(0.84), ly(0.75), "#2563eb", 0.35);
  cv.line(lx(0.22), ly(0.84), lx(0.78), ly(0.84), "#2563eb", 0.32);
  cv.line(lx(0.28), ly(0.93), lx(0.72), ly(0.93), "#2563eb", 0.28);
  cv.text("PLN", x + w / 2, y + h - 0.9, { sizePt: 6.8, bold: true, color: "#1d4ed8", align: "center" });
}

/** Crisp technical North Arrow ('U') in top-left of drawing frame. */
function drawNorthArrow(cv: VectorCanvasTarget, cx: number, cy: number) {
  cv.circle(cx, cy, 3.0, { fill: "#ffffff", stroke: "#0f172a", lineW: 0.35 });
  cv.poly(
    [
      [cx, cy - 2.2],
      [cx - 1.1, cy + 1.2],
      [cx, cy + 0.45],
    ],
    { fill: "#0f172a", stroke: "#0f172a", lineW: 0.2 }
  );
  cv.poly(
    [
      [cx, cy - 2.2],
      [cx + 1.1, cy + 1.2],
      [cx, cy + 0.45],
    ],
    { fill: "#ffffff", stroke: "#0f172a", lineW: 0.2 }
  );
  cv.text("U", cx, cy + 4.3, { sizePt: 4.8, bold: true, color: "#0f172a", align: "center" });
}

function shortLegendLabel(row: VectorLegendRow): string {
  const u = row.uraian || "";
  if (row.simbolType === "konstruksi-box" && row.simbolCode) {
    return `${row.simbolCode} (${row.vol})`;
  }
  return u
    .replace("Konstruksi ", "")
    .replace("Lightning Arrester (LA)", "Lightning Arrester")
    .replace("Grounding / Pembumian", "Arde / Grounding")
    .replace("Box APP (kWh Meter)", "Box APP")
    .replace("Tiang Existing (Beton)", "Tiang Existing Beton")
    .replace("Tiang Existing (Baja)", "Tiang Existing Baja")
    .replace("Tiang Rencana ", "Tiang ")
    .replace("Konduktor Jaringan Existing", "Kabel Existing")
    .replace("Renc. ", "");
}

/** Render official UP3 Kupang sheet frame, north arrow, symbol legend, measurements, network data, and bottom-right Kop box. */
export function renderKupangSheetChrome(
  cv: VectorCanvasTarget,
  scene: VectorSchematicScene,
  drawSymbolAt: (row: VectorLegendRow, cx: number, cy: number, w: number, h: number) => void
): void {
  const { outerFrame, innerFrame, legendBox, measBox, centerPanel, rightPanel } = UP3_KOP_LAYOUT;
  const ink = "#0f172a";

  // 1. Double engineering border around full page
  cv.rect(outerFrame.x, outerFrame.y, outerFrame.w, outerFrame.h, { stroke: ink, lineW: 0.72 });
  cv.rect(innerFrame.x, innerFrame.y, innerFrame.w, innerFrame.h, { stroke: ink, lineW: 0.32 });

  // Clean north arrow inside top-left drawing frame (matching UP3 Kupang schematic pages)
  drawNorthArrow(cv, 12.2, 12.5);
  if (scene.kop.customLogoUrl && scene.kop.customLogoUrl.startsWith("data:image") && cv.image) {
    cv.image(scene.kop.customLogoUrl, innerFrame.x + innerFrame.w - 19, innerFrame.y + 2, 16, 12);
  }

  // 2. Panel Kiri-Atas Footer: Keterangan Simbol (Grid 3-4 kolom)
  cv.rect(legendBox.x, legendBox.y, legendBox.w, legendBox.h, { fill: "#ffffff", stroke: ink, lineW: 0.35 });
  cv.text("Keterangan Simbol :", legendBox.x + 2, legendBox.y + 2.1, { sizePt: 4.8, bold: true, color: ink, align: "left" });
  cv.line(legendBox.x + 2, legendBox.y + 3.2, legendBox.x + 25, legendBox.y + 3.2, ink, 0.2);

  const legItems = scene.legendRows.slice(0, 24);
  const cols = legItems.length > 18 ? 4 : 3;
  const rowsPerCol = Math.max(1, Math.ceil(legItems.length / cols));
  const bodyTop = legendBox.y + 3.9;
  const bodyH = legendBox.h - 4.3;
  const colW = (legendBox.w - 2) / cols;
  const cellH = Math.min(3.5, bodyH / Math.min(6, rowsPerCol));

  legItems.forEach((row, idx) => {
    const col = Math.floor(idx / 6);
    const rIdx = idx % 6;
    if (col >= cols) return;
    const cx = legendBox.x + 1.5 + col * colW;
    const cy = bodyTop + rIdx * cellH + cellH / 2;
    drawSymbolAt(row, cx + 4.5, cy, 9, cellH);
    const labelTxt = `: ${shortLegendLabel(row)}`;
    const clipped = cv.clipText(labelTxt, colW - 11.2, 4.1, false);
    cv.text(clipped, cx + 10.6, cy, { sizePt: 4.1, color: ink, align: "left" });
  });

  // 3. Panel Kiri-Bawah Footer: Data Pengukuran Gardu & JTR
  cv.rect(measBox.x, measBox.y, measBox.w, measBox.h, { fill: "#ffffff", stroke: ink, lineW: 0.35 });
  const pg = scene.kop.pengukuran;
  const kodeGarduMeas = pg?.kodeGardu || scene.kop.networkSummary?.gardu?.kodeGardu || "-";
  const kodeJtrMeas = pg?.kodeJtr || "-";

  // Title 1
  cv.rect(measBox.x, measBox.y, measBox.w, 3.6, { fill: "#f8fafc", stroke: ink, lineW: 0.28 });
  cv.text(`1. DATA PENGUKURAN GARDU : ${cv.clipText(kodeGarduMeas, 45, 4.3, true)}`, measBox.x + 1.6, measBox.y + 1.8, {
    sizePt: 4.3,
    bold: true,
    color: ink,
    align: "left",
  });

  // Table 1a: BEBAN JALUR
  const t1y = measBox.y + 3.6;
  const rH1 = 3.2;
  const bCols = [26, 17, 17, 17, 17]; // sum 94
  const drawTableRow = (y: number, h: number, widths: number[], vals: string[], isHeader = false) => {
    let curX = measBox.x;
    vals.forEach((v, ci) => {
      const w = widths[ci];
      cv.rect(curX, y, w, h, { fill: isHeader ? "#f1f5f9" : "#ffffff", stroke: ink, lineW: 0.22 });
      const align = ci === 0 ? "left" : "center";
      const tx = align === "left" ? curX + 1.2 : curX + w / 2;
      cv.text(cv.clipText(v, w - 1.8, 3.9, isHeader || ci === 0), tx, y + h / 2, {
        sizePt: 3.9,
        bold: isHeader || ci === 0,
        color: ink,
        align,
      });
      curX += w;
    });
  };

  drawTableRow(t1y, rH1, bCols, ["BEBAN JALUR", "R (A)", "S (A)", "T (A)", "N (A)"], true);
  drawTableRow(t1y + rH1, rH1, bCols, [
    "BEBAN UTAMA",
    pg?.bebanUtama?.r || "-",
    pg?.bebanUtama?.s || "-",
    pg?.bebanUtama?.t || "-",
    pg?.bebanUtama?.n || "-",
  ]);
  drawTableRow(t1y + rH1 * 2, rH1, bCols, [
    pg?.bebanJurusan?.nama ? `BEBAN ${pg.bebanJurusan.nama}` : "BEBAN JURUSAN ______",
    pg?.bebanJurusan?.r || "-",
    pg?.bebanJurusan?.s || "-",
    pg?.bebanJurusan?.t || "-",
    pg?.bebanJurusan?.n || "-",
  ]);

  // Table 1b: TEGANGAN PANGKAL
  const t2y = t1y + rH1 * 3 + 0.8;
  const vCols = [24, 11.66, 11.66, 11.66, 11.66, 11.66, 11.7]; // sum 94
  drawTableRow(t2y, rH1, vCols, ["TEGANGAN PANGKAL", "R-N (V)", "S-N (V)", "T-N (V)", "R-S (V)", "R-T (V)", "S-T (V)"], true);
  drawTableRow(t2y + rH1, rH1, vCols, [
    "UTAMA",
    pg?.tegUtama?.rn || "-",
    pg?.tegUtama?.sn || "-",
    pg?.tegUtama?.tn || "-",
    pg?.tegUtama?.rs || "-",
    pg?.tegUtama?.rt || "-",
    pg?.tegUtama?.st || "-",
  ]);
  drawTableRow(t2y + rH1 * 2, rH1, vCols, [
    pg?.tegJurusan?.nama ? `${pg.tegJurusan.nama}` : "JURUSAN __________",
    pg?.tegJurusan?.rn || "-",
    pg?.tegJurusan?.sn || "-",
    pg?.tegJurusan?.tn || "-",
    pg?.tegJurusan?.rs || "-",
    pg?.tegJurusan?.rt || "-",
    pg?.tegJurusan?.st || "-",
  ]);

  // Section 2: DATA PENGUKURAN JTR
  const t3TitleY = t2y + rH1 * 3 + 0.9;
  cv.rect(measBox.x, t3TitleY, measBox.w, 3.3, { fill: "#f8fafc", stroke: ink, lineW: 0.28 });
  cv.text("2. DATA PENGUKURAN JTR", measBox.x + 1.6, t3TitleY + 1.65, {
    sizePt: 4.2,
    bold: true,
    color: ink,
    align: "left",
  });

  const t3y = t3TitleY + 3.3;
  const rH3 = Math.max(3.0, (measBox.y + measBox.h - t3y) / 2);
  const jtrCols = [26, 13, 13, 13, 29]; // sum 94
  drawTableRow(t3y, rH3, jtrCols, ["TEGANGAN PANGKAL", "R-N (V)", "S-N (V)", "T-N (V)", "TEGANGAN APP / IDPEL"], true);
  const appLabel = pg?.idpel || pg?.teganganApp
    ? `${pg?.teganganApp || "-"} / IDPEL: ${pg?.idpel || "-"}`
    : "-";
  drawTableRow(t3y + rH3, rH3, jtrCols, [
    kodeJtrMeas && kodeJtrMeas !== "-" ? `JTR ${kodeJtrMeas}` : "JTR",
    pg?.jtrRn || "-",
    pg?.jtrSn || "-",
    pg?.jtrTn || "-",
    appLabel,
  ]);

  // 4. Panel Tengah Footer: Data Teknis Jaringan (JTM / Gardu / JTR)
  cv.rect(centerPanel.x, centerPanel.y, centerPanel.w, centerPanel.h, { fill: "#ffffff", stroke: ink, lineW: 0.35 });
  const ns = scene.kop.networkSummary;
  const drawBulletBlock = (
    topY: number,
    blockH: number,
    heading: string,
    rows: Array<[string, string]>
  ) => {
    cv.rect(centerPanel.x, topY, centerPanel.w, 3.8, { fill: "#f8fafc", stroke: ink, lineW: 0.25 });
    cv.text(cv.clipText(heading, centerPanel.w - 3, 4.15, true), centerPanel.x + 1.8, topY + 1.9, {
      sizePt: 4.15,
      bold: true,
      color: ink,
      align: "left",
    });

    const startY = topY + 5.5;
    const step = (blockH - 5.2) / Math.max(1, rows.length);
    const colonX = centerPanel.x + 36.2;
    const valMaxW = centerPanel.x + centerPanel.w - colonX - 2.5;
    rows.forEach(([k, v], ri) => {
      const ry = startY + ri * step;
      cv.text(`• ${k}`, centerPanel.x + 1.8, ry, { sizePt: 3.9, bold: true, color: "#1e293b", align: "left" });
      cv.text(":", colonX, ry, { sizePt: 3.9, bold: true, color: "#1e293b", align: "left" });
      cv.text(cv.clipText(v || "-", valMaxW, 3.9, false), colonX + 1.6, ry, {
        sizePt: 3.9,
        color: ink,
        align: "left",
      });
    });
  };

  drawBulletBlock(centerPanel.y, 22.0, "DATA JARINGAN TEGANGAN MENENGAH (PERLUASAN)", [
    ["NAMA PENYULANG", ns?.jtm.namaPenyulang || "-"],
    ["TITIK PENGAMBILAN", ns?.jtm.titikPengambilan || "-"],
    ["KONSTRUKSI PENGAMBILAN", ns?.jtm.konstruksiPengambilan || "-"],
    ["KONDUKTOR PENGAMBILAN", ns?.jtm.konduktorPengambilan || "-"],
    ["UKURAN KONDUKTOR", ns?.jtm.ukuranKonduktor || "-"],
  ]);

  drawBulletBlock(centerPanel.y + 22.0, 19.0, "DATA GARDU DISTRIBUSI", [
    ["KODE GARDU", ns?.gardu.kodeGardu || "-"],
    ["KAPASITAS GARDU", ns?.gardu.kapasitasGardu || "-"],
    ["BEBAN GARDU / %", ns?.gardu.bebanGardu || "-"],
    ["TIPE PHB TR", ns?.gardu.tipePhbTr || "-"],
  ]);

  drawBulletBlock(centerPanel.y + 41.0, 23.0, "DATA JARINGAN TEGANGAN RENDAH (PERLUASAN)", [
    ["JURUSAN PENGAMBILAN", ns?.jtr.jurusanPengambilan || "-"],
    ["KONSTRUKSI EKSISTING", ns?.jtr.konstruksiEksisting || "-"],
    ["KABEL POWER EKSISTING", ns?.jtr.kabelPowerEksisting || "-"],
    ["UKURAN KABEL POWER", ns?.jtr.ukuranKabelPower || "-"],
    ["JARAK GARDU KE LOKASI", ns?.jtr.jarakGarduKeLokasi || "-"],
  ]);

  // 5. Panel Kanan Footer: KOP RESMI PT PLN (PERSERO) UP3 KUPANG
  const kx = rightPanel.x;
  const ky = rightPanel.y;
  const kw = rightPanel.w;
  const kh = rightPanel.h;

  cv.rect(kx, ky, kw, kh, { fill: "#ffffff", stroke: ink, lineW: 0.4 });

  // Row 1: PLN Logo + Org Headers + Pekerjaan Title (h = 17.5mm)
  const r1H = 17.5;
  const logoColW = 16.5;
  cv.line(kx + logoColW, ky, kx + logoColW, ky + r1H, ink, 0.35);
  cv.line(kx, ky + r1H, kx + kw, ky + r1H, ink, 0.35);
  drawPlnBadge(cv, kx + 1.5, ky + 1.1, logoColW - 3.0, r1H - 2.2);

  const hdrCenterX = kx + logoColW + (kw - logoColW) / 2;
  const hdrMaxW = kw - logoColW - 3.5;
  cv.text(cv.clipText(scene.kop.unitHeader, hdrMaxW, 4.9, true), hdrCenterX, ky + 3.1, {
    sizePt: 4.9,
    bold: true,
    color: ink,
    align: "center",
  });
  cv.text(cv.clipText(scene.kop.ulpName, hdrMaxW, 4.8, true), hdrCenterX, ky + 6.4, {
    sizePt: 4.8,
    bold: true,
    color: ink,
    align: "center",
  });
  cv.line(kx + logoColW, ky + 8.6, kx + kw, ky + 8.6, ink, 0.3);

  const jobTitle = normalizeKupangTitle(scene.kop.projectTitle);
  const jobLines = cv.wrapText(jobTitle, hdrMaxW, 5.1, true).slice(0, 2);
  const jobStartY = jobLines.length === 1 ? ky + 13.0 : ky + 11.4;
  jobLines.forEach((line, li) => {
    cv.text(line, hdrCenterX, jobStartY + li * 3.1, {
      sizePt: 5.1,
      bold: true,
      color: ink,
      align: "center",
    });
  });

  // Row 2: Data Pelanggan (kiri) & Titik Koordinat / Metadata Gambar (kanan) (h = 23.5mm)
  const r2Y = ky + r1H;
  const r2H = 23.5;
  const r2MidY = r2Y + 12.6;
  const r2SplitX = kx + 67.5;
  cv.line(kx, r2Y + r2H, kx + kw, r2Y + r2H, ink, 0.35);
  cv.line(kx, r2MidY, kx + kw, r2MidY, ink, 0.3);
  cv.line(r2SplitX, r2Y, r2SplitX, r2Y + r2H, ink, 0.3);

  // Top-left Data Pelanggan lines
  const custColonX = kx + 21.5;
  const custValW = r2SplitX - custColonX - 2.0;
  const custRows: Array<[string, string]> = [
    ["Data Pelanggan", scene.kop.dataPelanggan || "-"],
    ["Alamat", scene.kop.alamat || "-"],
    ["Permohonan", scene.kop.permohonan || "-"],
    ["Daya", scene.kop.daya || "-"],
  ];
  custRows.forEach(([k, v], ci) => {
    const cy = r2Y + 2.2 + ci * 2.85;
    cv.text(k, kx + 1.8, cy, { sizePt: 4.1, bold: true, color: "#1e293b", align: "left" });
    cv.text(":", custColonX, cy, { sizePt: 4.1, bold: true, color: "#1e293b", align: "left" });
    cv.text(cv.clipText(v, custValW, 4.1, false), custColonX + 1.4, cy, {
      sizePt: 4.1,
      color: ink,
      align: "left",
    });
  });

  // Top-right Titik Koordinat
  cv.text("Titik Koordinat :", r2SplitX + 1.6, r2Y + 2.8, { sizePt: 4.1, bold: true, color: "#1e293b", align: "left" });
  const coordLines = cv.wrapText(scene.kop.titikKoordinat || "-", kx + kw - (r2SplitX + 3.2), 4.2, true).slice(0, 2);
  coordLines.forEach((cl, ci) => {
    cv.text(cl, r2SplitX + 1.6, r2Y + 6.4 + ci * 3.1, { sizePt: 4.2, bold: true, color: ink, align: "left" });
  });

  // Bottom-left Keterangan
  cv.text("Keterangan", kx + 1.8, r2MidY + 2.5, { sizePt: 4.1, bold: true, color: "#1e293b", align: "left" });
  cv.text(":", custColonX, r2MidY + 2.5, { sizePt: 4.1, bold: true, color: "#1e293b", align: "left" });
  const ketLines = cv.wrapText(scene.kop.keterangan || "-", custValW, 4.0, false).slice(0, 3);
  ketLines.forEach((kl, ki) => {
    cv.text(kl, custColonX + 1.4, r2MidY + 2.5 + ki * 2.8, { sizePt: 4.0, color: ink, align: "left" });
  });

  // Bottom-right Metadata Gambar (Nomor Gambar, Revisi, Halaman, Tanggal)
  const metaColonX = r2SplitX + 17.5;
  const metaValW = kx + kw - metaColonX - 1.5;
  const metaRows: Array<[string, string]> = [
    ["Nomor Gambar", scene.kop.nomorGambar || "-"],
    ["Revisi", scene.kop.revisi || "-"],
    ["Halaman", scene.kop.halaman || "1 / 1"],
    ["Tanggal", formatKupangDate(scene.kop.tanggal)],
  ];
  metaRows.forEach(([k, v], mi) => {
    const my = r2MidY + 1.9 + mi * 2.5;
    cv.text(k, r2SplitX + 1.6, my, { sizePt: 3.9, bold: true, color: "#1e293b", align: "left" });
    cv.text(":", metaColonX, my, { sizePt: 3.9, bold: true, color: "#1e293b", align: "left" });
    cv.text(cv.clipText(v, metaValW, 3.9, false), metaColonX + 1.3, my, {
      sizePt: 3.9,
      color: ink,
      align: "left",
    });
  });

  // Row 3: 3 Approval Columns (DISETUJUI / STAFF TEKNIK / TL TEKNIK / MULP)
  const r3Y = r2Y + r2H;
  const r3H = ky + kh - r3Y;
  const appColW = kw / 3;
  cv.line(kx + appColW, r3Y, kx + appColW, r3Y + r3H, ink, 0.3);
  cv.line(kx + appColW * 2, r3Y, kx + appColW * 2, r3Y + r3H, ink, 0.3);

  const defaultStaffTitles = ["STAFF TEKNIK", "TL TEKNIK", "MULP"];
  const pers = scene.kop.persetujuan || [
    { roleTitle: "DISETUJUI", staffTitle: "STAFF TEKNIK", nama: scene.kop.disurveyOleh || "" },
    { roleTitle: "DISETUJUI", staffTitle: "TL TEKNIK", nama: scene.kop.diperiksaOleh || "" },
    { roleTitle: "DISETUJUI", staffTitle: "MULP", nama: scene.kop.disetujuiOleh || "" },
  ];

  pers.forEach((col, ci) => {
    const colCenterX = kx + ci * appColW + appColW / 2;
    cv.text(col.roleTitle || "DISETUJUI", colCenterX, r3Y + 2.6, {
      sizePt: 4.5,
      bold: true,
      color: ink,
      align: "center",
    });
    cv.text(col.staffTitle || defaultStaffTitles[ci] || "STAFF TEKNIK", colCenterX, r3Y + r3H - 6.0, {
      sizePt: 4.3,
      bold: true,
      color: "#334155",
      align: "center",
    });
    if (col.nama && col.nama.trim()) {
      cv.text(cv.clipText(col.nama.trim().toUpperCase(), appColW - 3, 4.5, true), colCenterX, r3Y + r3H - 2.6, {
        sizePt: 4.5,
        bold: true,
        color: ink,
        align: "center",
      });
    }
  });
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [15, 23, 42];
}

export function createPdfCanvasAdapter(
  pdf: jsPDF,
  drawPolygon: (pdf: jsPDF, pts: [number, number][], style: "F" | "S" | "FD") => void
): VectorCanvasTarget {
  return {
    rect(x, y, w, h, opts) {
      pdf.setLineDashPattern([], 0);
      const hasFill = Boolean(opts?.fill);
      const hasStroke = Boolean(opts?.stroke);
      if (hasFill) {
        const [r, g, b] = hexToRgb(opts!.fill!);
        pdf.setFillColor(r, g, b);
      }
      if (hasStroke) {
        const [r, g, b] = hexToRgb(opts!.stroke!);
        pdf.setDrawColor(r, g, b);
        pdf.setLineWidth(opts?.lineW ?? 0.3);
      }
      const mode = hasFill && hasStroke ? "FD" : hasFill ? "F" : "S";
      pdf.rect(x, y, w, h, mode);
    },
    line(x1, y1, x2, y2, stroke = "#0f172a", lineW = 0.3, dash) {
      const [r, g, b] = hexToRgb(stroke);
      pdf.setDrawColor(r, g, b);
      pdf.setLineWidth(lineW);
      if (dash) pdf.setLineDashPattern(dash, 0);
      else pdf.setLineDashPattern([], 0);
      pdf.line(x1, y1, x2, y2);
      if (dash) pdf.setLineDashPattern([], 0);
    },
    poly(pts, opts) {
      const hasFill = Boolean(opts?.fill);
      const hasStroke = Boolean(opts?.stroke);
      if (hasFill) {
        const [r, g, b] = hexToRgb(opts!.fill!);
        pdf.setFillColor(r, g, b);
      }
      if (hasStroke) {
        const [r, g, b] = hexToRgb(opts!.stroke!);
        pdf.setDrawColor(r, g, b);
        pdf.setLineWidth(opts?.lineW ?? 0.25);
      }
      const mode = hasFill && hasStroke ? "FD" : hasFill ? "F" : "S";
      drawPolygon(pdf, pts, mode);
    },
    circle(cx, cy, r, opts) {
      const hasFill = Boolean(opts?.fill);
      const hasStroke = Boolean(opts?.stroke);
      if (hasFill) {
        const [rr, gg, bb] = hexToRgb(opts!.fill!);
        pdf.setFillColor(rr, gg, bb);
      }
      if (hasStroke) {
        const [rr, gg, bb] = hexToRgb(opts!.stroke!);
        pdf.setDrawColor(rr, gg, bb);
        pdf.setLineWidth(opts?.lineW ?? 0.3);
      }
      const mode = hasFill && hasStroke ? "FD" : hasFill ? "F" : "S";
      pdf.circle(cx, cy, r, mode);
    },
    text(str, x, y, opts) {
      pdf.setFont("helvetica", opts?.bold ? "bold" : "normal");
      pdf.setFontSize(opts?.sizePt ?? 4.5);
      const [r, g, b] = hexToRgb(opts?.color || "#0f172a");
      pdf.setTextColor(r, g, b);
      pdf.text(str, x, y, { align: opts?.align ?? "left", baseline: "middle" });
    },
    wrapText(str, maxW, sizePt, bold = false) {
      pdf.setFont("helvetica", bold ? "bold" : "normal");
      pdf.setFontSize(sizePt);
      return pdf.splitTextToSize(str || "", maxW) as string[];
    },
    clipText(str, maxW, sizePt, bold = false) {
      if (!str) return "";
      pdf.setFont("helvetica", bold ? "bold" : "normal");
      pdf.setFontSize(sizePt);
      if (pdf.getTextWidth(str) <= maxW) return str;
      let cut = str;
      while (cut.length > 1 && pdf.getTextWidth(cut + "…") > maxW) {
        cut = cut.slice(0, -1);
      }
      return cut + "…";
    },
    image(dataUrl, x, y, w, h) {
      try {
        const fmt = dataUrl.startsWith("data:image/jpeg") || dataUrl.startsWith("data:image/jpg")
          ? "JPEG"
          : dataUrl.startsWith("data:image/webp")
          ? "WEBP"
          : "PNG";
        pdf.addImage(dataUrl, fmt, x, y, w, h);
      } catch {
        // abaikan image tidak valid
      }
    },
  };
}

export function createSvgCanvasAdapter(
  parts: string[],
  escXml: (s: string) => string,
  wrapByWidth: (s: string, maxW: number, pt: number, bold?: boolean) => string[],
  clipByWidth: (s: string, maxW: number, pt: number, bold?: boolean) => string
): VectorCanvasTarget {
  const pt2mm = (pt: number) => +(pt * 0.3528).toFixed(3);
  return {
    rect(x, y, w, h, opts) {
      const fill = opts?.fill ? escXml(opts.fill) : "none";
      const stroke = opts?.stroke ? ` stroke="${escXml(opts.stroke)}" stroke-width="${(opts?.lineW ?? 0.3).toFixed(2)}"` : "";
      parts.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${fill}"${stroke} />`);
    },
    line(x1, y1, x2, y2, stroke = "#0f172a", lineW = 0.3, dash) {
      const dAttr = dash ? ` stroke-dasharray="${dash[0]} ${dash[1]}"` : "";
      parts.push(`<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${escXml(stroke)}" stroke-width="${lineW.toFixed(2)}"${dAttr} />`);
    },
    poly(pts, opts) {
      const pStr = pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
      const fill = opts?.fill ? escXml(opts.fill) : "none";
      const stroke = opts?.stroke ? ` stroke="${escXml(opts.stroke)}" stroke-width="${(opts?.lineW ?? 0.25).toFixed(2)}"` : "";
      parts.push(`<polygon points="${pStr}" fill="${fill}"${stroke} />`);
    },
    circle(cx, cy, r, opts) {
      const fill = opts?.fill ? escXml(opts.fill) : "none";
      const stroke = opts?.stroke ? ` stroke="${escXml(opts.stroke)}" stroke-width="${(opts?.lineW ?? 0.3).toFixed(2)}"` : "";
      parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${fill}"${stroke} />`);
    },
    text(str, x, y, opts) {
      const anchor = opts?.align === "center" ? "middle" : opts?.align === "right" ? "end" : "start";
      const fw = opts?.bold ? "700" : "400";
      const fs = pt2mm(opts?.sizePt ?? 4.5);
      parts.push(
        `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="${fs}" font-weight="${fw}" fill="${escXml(opts?.color || "#0f172a")}" text-anchor="${anchor}" dominant-baseline="central">${escXml(str)}</text>`
      );
    },
    wrapText: wrapByWidth,
    clipText: clipByWidth,
    image(dataUrl, x, y, w, h) {
      parts.push(
        `<image href="${escXml(dataUrl)}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" preserveAspectRatio="xMidYMid meet" />`
      );
    },
  };
}
