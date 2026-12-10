import React from "react";
import type { SchematicObstacle } from "../../types/schematic";
import {
  NOTE_FONT_PX,
  NOTE_LINE_H_PX,
  arrowHeadPolygon,
  getNoteBoxSize,
  getNoteLines,
  isLineShapeKind,
  polylineMidpoint,
  rectEdgePointToward,
  trimPolylineForArrows,
} from "../../lib/schematic/annotations";

const FONT = "system-ui, -apple-system, sans-serif";

function toPathD(pts: { x: number; y: number }[]): string {
  return pts.reduce((acc, p, idx) => `${acc} ${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`, "").trim();
}

function MultilineText({
  lines,
  x,
  y,
  fontSize,
  lineH,
  anchor = "middle",
  color = "#0f172a",
  halo = false,
  weight = 700,
}: {
  lines: string[];
  x: number;
  y: number; // titik tengah vertikal blok teks
  fontSize: number;
  lineH: number;
  anchor?: "start" | "middle" | "end";
  color?: string;
  halo?: boolean;
  weight?: number;
}) {
  const startY = y - ((lines.length - 1) * lineH) / 2;
  return (
    <>
      {lines.map((ln, i) => (
        <text
          key={i}
          x={x}
          y={startY + i * lineH}
          textAnchor={anchor}
          dominantBaseline="central"
          fontSize={fontSize}
          fontWeight={weight}
          fill={color}
          fontFamily={FONT}
          stroke={halo ? "#ffffff" : undefined}
          strokeWidth={halo ? 2.6 : undefined}
          strokeLinejoin="round"
          paintOrder={halo ? "stroke fill" : undefined}
          className="select-none"
        >
          {ln}
        </text>
      ))}
    </>
  );
}

/** Pagar: garis cokelat dengan tanda tiang pagar putus-putus. */
export function FenceSvg({ obs }: { obs: SchematicObstacle }) {
  const pts = obs.points || [];
  if (pts.length < 2) return null;
  const pathD = toPathD(pts);
  const w = obs.roadWidth || 4;
  const mid = polylineMidpoint(pts);
  const label = obs.label;
  return (
    <>
      <path d={pathD} fill="none" stroke="transparent" strokeWidth={w + 10} />
      <path d={pathD} fill="none" stroke="#78350f" strokeWidth={w} strokeLinecap="butt" strokeLinejoin="round" />
      <path
        d={pathD}
        fill="none"
        stroke="#fde68a"
        strokeWidth={Math.max(1, w - 2)}
        strokeDasharray="5 4"
        strokeLinejoin="round"
      />
      {label && (
        <g transform={`translate(${mid.x}, ${mid.y - 10})`}>
          <rect
            x={-(label.length * 3.2 + 6)}
            y={-8}
            width={label.length * 6.4 + 12}
            height={15}
            rx={3.5}
            fill="rgba(255,255,255,0.95)"
            stroke="rgba(120,53,15,0.5)"
            strokeWidth={0.8}
          />
          <text x={0} y={3} textAnchor="middle" fontSize={8.5} fontWeight={800} fill="#78350f" fontFamily={FONT} className="select-none">
            {label}
          </text>
        </g>
      )}
    </>
  );
}

/** Box catatan teks bebas (opsional dengan garis penunjuk ke titik `anchor`). */
export function NoteSvg({ obs, selected = false }: { obs: SchematicObstacle; selected?: boolean }) {
  const { w, h } = getNoteBoxSize(obs);
  const lines = getNoteLines(obs);
  const bg = obs.color || "#fde047";
  const noBox = bg === "none";
  const leader = obs.anchor ? rectEdgePointToward(obs.x, obs.y, w, h, obs.anchor.x, obs.anchor.y) : null;
  const textBlockH = lines.length * NOTE_LINE_H_PX;
  return (
    <>
      {obs.anchor && leader && (
        <>
          <line x1={leader.x} y1={leader.y} x2={obs.anchor.x} y2={obs.anchor.y} stroke="#475569" strokeWidth={1.2} strokeDasharray="4 3" />
          <circle cx={obs.anchor.x} cy={obs.anchor.y} r={3} fill="#475569" stroke="#ffffff" strokeWidth={1} />
        </>
      )}
      <g transform={`translate(${obs.x}, ${obs.y})`}>
        {!noBox && (
          <>
            <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={3} fill="rgba(0,0,0,0.15)" transform="translate(2,3)" />
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              rx={3}
              fill={bg}
              stroke={selected ? "#0284c7" : "rgba(0,0,0,0.35)"}
              strokeWidth={selected ? 2 : 1}
              strokeDasharray={selected ? "4 3" : undefined}
            />
          </>
        )}
        {noBox && (
          <rect
            x={-w / 2}
            y={-h / 2}
            width={w}
            height={h}
            fill="transparent"
            stroke={selected ? "#0284c7" : "none"}
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
        )}
        <MultilineText
          lines={lines}
          x={-w / 2 + 8}
          y={-h / 2 + 6 + textBlockH / 2}
          fontSize={NOTE_FONT_PX}
          lineH={NOTE_LINE_H_PX}
          anchor="start"
          color="#1e293b"
          halo={noBox}
          weight={600}
        />
      </g>
    </>
  );
}

/** Simbol pendukung gaya Draw.io: garis, panah, panah 2 arah, kotak, elips. */
export function ShapeSvg({ obs }: { obs: SchematicObstacle }) {
  const stroke = obs.strokeColor || "#0f172a";
  const sw = obs.strokeWidth || 2;
  const dash = obs.dashed ? `${sw * 3} ${sw * 2}` : undefined;
  const kind = obs.shapeKind || "arrow";

  if (isLineShapeKind(kind)) {
    const pts = obs.points || [];
    if (pts.length < 2) return null;
    const headLen = Math.max(9, sw * 4);
    const headEnd = kind === "arrow" || kind === "double-arrow";
    const headStart = kind === "double-arrow";
    const trimmed = trimPolylineForArrows(pts, headStart ? headLen * 0.85 : 0, headEnd ? headLen * 0.85 : 0);
    const mid = polylineMidpoint(pts);
    return (
      <>
        <path d={toPathD(pts)} fill="none" stroke="transparent" strokeWidth={sw + 12} strokeLinecap="round" />
        <path
          d={toPathD(trimmed)}
          fill="none"
          stroke={stroke}
          strokeWidth={sw}
          strokeDasharray={dash}
          strokeLinecap="butt"
          strokeLinejoin="round"
        />
        {headEnd && (
          <polygon
            points={arrowHeadPolygon(pts[pts.length - 2], pts[pts.length - 1], headLen)
              .map(([x, y]) => `${x},${y}`)
              .join(" ")}
            fill={stroke}
          />
        )}
        {headStart && (
          <polygon
            points={arrowHeadPolygon(pts[1], pts[0], headLen)
              .map(([x, y]) => `${x},${y}`)
              .join(" ")}
            fill={stroke}
          />
        )}
        {obs.label && (
          <MultilineText
            lines={obs.label.split(/\r?\n/)}
            x={mid.x}
            y={mid.y - 9}
            fontSize={9}
            lineH={11}
            color={stroke}
            halo
          />
        )}
      </>
    );
  }

  const w = obs.width || 100;
  const h = obs.height || 60;
  const fill = !obs.fillColor || obs.fillColor === "none" ? "transparent" : obs.fillColor;
  return (
    <g transform={`translate(${obs.x}, ${obs.y}) rotate(${obs.rotationDeg || 0})`}>
      {kind === "ellipse" ? (
        <ellipse cx={0} cy={0} rx={w / 2} ry={h / 2} fill={fill} stroke={stroke} strokeWidth={sw} strokeDasharray={dash} />
      ) : (
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={2} fill={fill} stroke={stroke} strokeWidth={sw} strokeDasharray={dash} />
      )}
      {obs.label && (
        <MultilineText lines={obs.label.split(/\r?\n/)} x={0} y={0} fontSize={9.5} lineH={12} color="#0f172a" />
      )}
    </g>
  );
}
