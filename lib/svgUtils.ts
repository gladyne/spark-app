import type { BoxAppConfig, GarduConfig, SchoorConfig } from "../types/spark";
import {
  formatGarduUpratingText,
  formatSvgTriPoints,
  getUpperTwoThirdsTrianglePoints,
  SPARK_ASSET_COLORS,
} from "./assetStyles";

export function buildSchoorSvg(
  schoor: SchoorConfig,
  poleSize: number,
  rot: number,
  isAutoSchoor: boolean
): string {
  const ph = poleSize / 2;
  const opacity = isAutoSchoor ? "0.75" : "1";

  let sColor: string = isAutoSchoor ? SPARK_ASSET_COLORS.SCHOOR.autoTreck : SPARK_ASSET_COLORS.SCHOOR.treck;
  if (schoor.jenis === "Druck")      sColor = isAutoSchoor ? SPARK_ASSET_COLORS.SCHOOR.autoDruck : SPARK_ASSET_COLORS.SCHOOR.druck;
  if (schoor.jenis === "Kontramast") sColor = isAutoSchoor ? SPARK_ASSET_COLORS.SCHOOR.autoKontramast : SPARK_ASSET_COLORS.SCHOOR.kontramast;

  // Outer SVG must use pointer-events:none so empty box whitespace never intercepts clicks;
  // only the drawn handle group & narrow hit target capture pointer events.
  const wrapSvg = (size: number, inner: string) => {
    const half = size / 2;
    const svgStyle = `position:absolute;top:50%;left:50%;transform:translate(-50%,-50%) rotate(${rot}deg);pointer-events:none;overflow:visible;z-index:7;opacity:${opacity};`;
    return `<svg width="${size}" height="${size}" viewBox="-${half} -${half} ${size} ${size}" style="${svgStyle}"><g class="schoor-handle" style="cursor:grab;pointer-events:none;">${inner}</g></svg>`;
  };

  if (schoor.jenis === "Treck") {
    return wrapSvg(100, `
      <line x1="0" y1="-${ph + 3}" x2="0" y2="-45" stroke="transparent" stroke-width="8" stroke-linecap="round" style="pointer-events:all;"/>
      <line x1="0" y1="-${ph}" x2="0" y2="-44" stroke="${sColor}" stroke-width="2.5" stroke-linecap="round" style="pointer-events:all;"/>
      <polygon points="-4.5,-35 0,-44 4.5,-35" fill="${sColor}" style="pointer-events:all;"/>
    `);
  }

  if (schoor.jenis === "Druck") {
    const arrowBase = ph + 11;
    return wrapSvg(100, `
      <line x1="0" y1="-${ph + 3}" x2="0" y2="-45" stroke="transparent" stroke-width="8" stroke-linecap="round" style="pointer-events:all;"/>
      <line x1="0" y1="-${arrowBase}" x2="0" y2="-44" stroke="${sColor}" stroke-width="2.5" stroke-linecap="round" style="pointer-events:all;"/>
      <polygon points="-4.5,-${arrowBase} 0,-${ph + 1} 4.5,-${arrowBase}" fill="${sColor}" style="pointer-events:all;"/>
    `);
  }

  // Kontramast (compact proportions matching Treck/Druck scale)
  const anchorR    = Math.max(4, Math.min(5.5, Math.round(ph * 0.48)));
  const anchorDist = Math.round(ph + 18);
  const treckBase  = anchorDist + anchorR;
  const treckTip   = treckBase + 15;
  const treckAB    = treckTip - 7;
  return wrapSvg(120, `
    <line x1="0" y1="-${ph + 3}" x2="0" y2="-${treckTip + 1}" stroke="transparent" stroke-width="8" stroke-linecap="round" style="pointer-events:all;"/>
    <circle cx="0" cy="-${anchorDist}" r="${anchorR + 2}" fill="transparent" style="pointer-events:all;"/>
    <line x1="0" y1="-${ph}" x2="0" y2="-${anchorDist - anchorR}" stroke="${sColor}" stroke-width="2" stroke-dasharray="3.5 2.5" style="pointer-events:all;"/>
    <circle cx="0" cy="-${anchorDist}" r="${anchorR}" fill="white" stroke="${sColor}" stroke-width="2" style="pointer-events:all;"/>
    <line x1="0" y1="-${treckBase}" x2="0" y2="-${treckTip}" stroke="${sColor}" stroke-width="2" stroke-linecap="round" style="pointer-events:all;"/>
    <polygon points="-3.5,-${treckAB} 0,-${treckTip} 3.5,-${treckAB}" fill="${sColor}" style="pointer-events:all;"/>
  `);
}

export function buildGarduSvg(
  gardu: GarduConfig,
  poleSize: number,
  currentPoleBorder: string,
  isLast: boolean,
  isPoleExisting: boolean = false
): string {
  const isExisting = gardu.status === "Existing" || isPoleExisting;
  const isUprating = Boolean(gardu.uprating?.enabled);
  const trafoColor = isUprating
    ? SPARK_ASSET_COLORS.GARDU.upratingStroke
    : isExisting
    ? SPARK_ASSET_COLORS.GARDU.existingStroke
    : SPARK_ASSET_COLORS.GARDU.stroke;
  const trafoBg = isUprating
    ? SPARK_ASSET_COLORS.GARDU.upratingFill
    : isExisting
    ? SPARK_ASSET_COLORS.GARDU.existingFill
    : SPARK_ASSET_COLORS.GARDU.fill;
  const strokeW = isLast ? "3" : "2";
  const gap = 6;

  const rot =
    typeof gardu.rotationDeg === "number"
      ? gardu.rotationDeg
      : gardu.orientasi === "Vertikal"
      ? 90
      : 0;

  const offX = gardu.offsetX || 0;
  const offY = gardu.offsetY || 0;
  const hasOffset = Math.abs(offX) > 0.5 || Math.abs(offY) > 0.5;

  const leaderLineHtml = hasOffset
    ? `<svg style="position:absolute;top:0;left:0;width:${poleSize}px;height:${poleSize}px;overflow:visible;pointer-events:none;z-index:7;">
        <line x1="${poleSize / 2}" y1="${poleSize / 2}" x2="${poleSize / 2 + offX}" y2="${poleSize / 2 + offY}" stroke="${trafoColor}" stroke-width="1.5" stroke-dasharray="3,3" opacity="0.75"/>
        <circle cx="${poleSize / 2}" cy="${poleSize / 2}" r="3" fill="${trafoColor}" opacity="0.85"/>
      </svg>`
    : "";

  const upratingTitle = isUprating
    ? formatGarduUpratingText(
        gardu.namaGardu,
        gardu.uprating?.trafoLama || gardu.trafo,
        gardu.uprating?.trafoBaru || gardu.trafo
      )
    : "";

  const upratingBadge = !isUprating && isExisting
    ? `<div style="position:absolute;top:-${poleSize + 9}px;right:-8px;background:#334155;color:#fff;font-size:7px;font-weight:800;line-height:1;padding:1.5px 3.5px;border-radius:4px;border:1px solid #fff;box-shadow:0 1px 2px rgba(0,0,0,0.4);z-index:12;pointer-events:none;">EX</div>`
    : "";

  const upperWhitePts = formatSvgTriPoints(
    getUpperTwoThirdsTrianglePoints([50, 0], [100, 100], [0, 100])
  );
  const buildTrafoSvgInner = (strokeSize: number) =>
    isUprating
      ? `<polygon points="50,0 100,100 0,100" fill="#111827" stroke="#000000" stroke-width="${strokeSize}" stroke-linejoin="round"/>
         <polygon points="${upperWhitePts}" fill="#ffffff" stroke="#000000" stroke-width="${Math.max(3, strokeSize - 1)}" stroke-linejoin="round"/>`
      : `<polygon points="50,0 100,100 0,100" fill="${trafoBg}" stroke="${trafoColor}" stroke-width="${strokeSize}" stroke-linejoin="round"/>`;

  if (gardu.jenis === "Cantol") {
    return `${leaderLineHtml}
    <div class="gardu-group" style="position:absolute;top:${offY}px;left:${offX}px;width:${poleSize}px;height:${poleSize}px;z-index:9;pointer-events:auto;">
      <div style="position:absolute;top:0;left:0;width:${poleSize}px;height:${poleSize}px;transform:rotate(${rot}deg);transform-origin:${poleSize / 2}px ${poleSize / 2}px;overflow:visible;">
        <!-- Trafo segitiga (Drag handle untuk geser) -->
        <div class="gardu-drag-handle" title="${upratingTitle || `Drag untuk geser posisi gardu (${offX}, ${offY})`}" style="position:absolute;top:-${poleSize}px;left:0px;width:${poleSize}px;height:${poleSize}px;z-index:8;cursor:move;">
          <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style="overflow:visible;">
            ${buildTrafoSvgInner(4.5)}
          </svg>
        </div>
        ${upratingBadge}
        <!-- Handle rotasi gardu -->
        <div class="gardu-rot-handle" title="Drag untuk rotasi gardu (${Math.round(rot)}°)" style="position:absolute;top:-${poleSize + 13}px;left:${poleSize / 2 - 5}px;width:10px;height:10px;background:#9333ea;border:2px solid white;border-radius:50%;cursor:grab;box-shadow:0 1px 4px rgba(0,0,0,0.5);z-index:10;"></div>
      </div>
    </div>`;
  }

  // Portal: Tiang sekunder + balok trafo dengan rotasi bebas
  const portalCenterX = -(gap / 2);
  const secPoleBg = isExisting ? SPARK_ASSET_COLORS.POLE.existingBg : "white";
  return `${leaderLineHtml}
  <div class="gardu-group" style="position:absolute;top:${offY}px;left:${offX}px;width:${poleSize}px;height:${poleSize}px;z-index:9;pointer-events:auto;">
    <div style="position:absolute;top:0;left:0;width:${poleSize}px;height:${poleSize}px;transform:rotate(${rot}deg);transform-origin:${poleSize / 2}px ${poleSize / 2}px;overflow:visible;">
      <!-- Tiang ke-2 (Portal) -->
      <div class="gardu-drag-handle" style="position:absolute;top:0px;left:-${poleSize + gap}px;width:${poleSize}px;height:${poleSize}px;border:${strokeW}px solid ${currentPoleBorder};background:${secPoleBg};border-radius:50%;z-index:9;box-shadow:0px 2px 4px rgba(0,0,0,0.5);cursor:move;" title="Drag untuk geser posisi gardu"></div>
      <!-- Balok Trafo melintang kedua tiang -->
      <div class="gardu-drag-handle" style="position:absolute;top:-${poleSize}px;left:-${poleSize + gap}px;width:${poleSize * 2 + gap}px;height:${poleSize}px;z-index:8;cursor:move;" title="${upratingTitle || `Drag untuk geser posisi gardu (${offX}, ${offY})`}">
        <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style="overflow:visible;">
          ${buildTrafoSvgInner(4.5)}
        </svg>
      </div>
      ${upratingBadge}
      <!-- Handle rotasi bebas gardu portal -->
      <div class="gardu-rot-handle" title="Drag untuk rotasi bebas gardu portal (${Math.round(rot)}°)" style="position:absolute;top:-${poleSize + 14}px;left:${portalCenterX - 5}px;width:11px;height:11px;background:#9333ea;border:2px solid white;border-radius:50%;cursor:grab;box-shadow:0 1px 4px rgba(0,0,0,0.6);z-index:11;"></div>
    </div>
  </div>`;
}

export function buildBoxAppSvg(boxApp: BoxAppConfig, poleSize: number = 17): string {
  const isExisting = boxApp.status === "Existing";
  const isPd = boxApp.status === "Perubahan Daya";
  const offX = boxApp.offsetX ?? 16;
  const offY = boxApp.offsetY ?? -14;
  const borderColor = isExisting ? "#334155" : isPd ? "#0284c7" : SPARK_ASSET_COLORS.BOX_APP.border;
  const bgColor = isExisting ? "#e2e8f0" : isPd ? "#e0f2fe" : SPARK_ASSET_COLORS.BOX_APP.bg;
  const accentColor = isExisting ? "#94a3b8" : isPd ? "#f59e0b" : SPARK_ASSET_COLORS.BOX_APP.accent;
  const textColor = isExisting ? "#0f172a" : isPd ? "#0369a1" : SPARK_ASSET_COLORS.BOX_APP.text;
  const badgeTxt = isPd ? "PD" : "APP";
  const tooltipStatus = isPd
    ? `PD ${boxApp.oldKva || "23"} -> ${boxApp.kva || "41.5"} kVA`
    : `${boxApp.kva ? boxApp.kva + " kVA" : ""}`;

  return `
    <svg style="position:absolute;top:0;left:0;width:${poleSize}px;height:${poleSize}px;overflow:visible;pointer-events:none;z-index:10;">
      <line x1="${poleSize / 2}" y1="${poleSize / 2}" x2="${poleSize / 2 + offX}" y2="${poleSize / 2 + offY}" stroke="${borderColor}" stroke-width="1.5" stroke-dasharray="2.5,2.5" opacity="0.85"/>
    </svg>
    <div class="boxapp-drag-handle" title="Box APP ${tooltipStatus} (${boxApp.dudukan || "Tiang"})" style="position:absolute;top:${poleSize / 2 + offY - 9}px;left:${poleSize / 2 + offX - 11}px;width:22px;height:18px;background:${bgColor};border:2px solid ${borderColor};border-radius:3px;display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.35);cursor:move;z-index:12;pointer-events:auto;">
      <div style="width:14px;height:4px;background:${accentColor};border-radius:1px;margin-bottom:1px;"></div>
      <span style="font-size:6.5px;font-weight:900;line-height:1;color:${textColor};font-family:sans-serif;letter-spacing:-0.3px;">${badgeTxt}</span>
    </div>
  `;
}
