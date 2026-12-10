"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { Marker, Polygon, Polyline, Tooltip, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import type { MapAnnotation, MapAnnotationKind } from "../../types/spark";
import { arrowHeadPolygon, ellipsePolygon, trimPolylineForArrows } from "../../lib/schematic/annotations";

type LL = [number, number];

interface Props {
  annotations: MapAnnotation[];
  visible: boolean;
  /** Tool gambar aktif (null = mode pilih). */
  activeTool: MapAnnotationKind | null;
  draftPoints: LL[];
  selectedId: string | null;
  onAddDraftPoint: (pt: LL, shiftKey: boolean) => void;
  onFinishDraft: () => void;
  onSelect: (id: string | null) => void;
  onStartMovePoint: (id: string) => void;
  onMovePoint: (id: string, idx: number, pt: LL) => void;
}

const vertexIcon = L.divIcon({
  className: "spark-ann-vertex",
  html: '<div style="width:12px;height:12px;border-radius:9999px;background:#fff;border:2px solid #0284c7;box-shadow:0 1px 3px rgba(0,0,0,.35)"></div>',
  iconSize: [12, 12],
  iconAnchor: [6, 6],
});

/** Sudut persegi dari 2 titik sudut berlawanan (lat/lng). */
function rectCorners(p1: LL, p2: LL): LL[] {
  return [p1, [p1[0], p2[1]], p2, [p2[0], p1[1]]];
}

function ellipseLatLngs(p1: LL, p2: LL): LL[] {
  const cLat = (p1[0] + p2[0]) / 2;
  const cLng = (p1[1] + p2[1]) / 2;
  const rLat = Math.abs(p2[0] - p1[0]) / 2;
  const rLng = Math.abs(p2[1] - p1[1]) / 2;
  // ellipsePolygon bekerja di bidang x/y → x = lng, y = lat
  return ellipsePolygon(cLng, cLat, rLng, rLat, 0, 56).map(([x, y]) => [y, x] as LL);
}

function MapAnnotationShape({
  ann,
  zoom,
  selected,
  interactive,
  onSelect,
}: {
  ann: MapAnnotation;
  zoom: number;
  selected: boolean;
  interactive: boolean;
  onSelect: (id: string) => void;
}) {
  const map = useMap();
  const color = ann.color || "#dc2626";
  const weight = ann.weight || 3;
  const dashArray = ann.dashed ? `${weight * 3} ${weight * 2}` : undefined;

  // Kepala panah dihitung di ruang piksel layar agar ukurannya tetap saat zoom
  const geom = useMemo(() => {
    const pts = ann.points || [];
    if (pts.length < 2) return null;
    if (ann.kind === "rect") return { outline: rectCorners(pts[0], pts[1]) };
    if (ann.kind === "ellipse") return { outline: ellipseLatLngs(pts[0], pts[1]) };
    if (ann.kind === "fence") return { line: pts };

    const toPx = (p: LL) => map.latLngToLayerPoint(p);
    const toLL = (x: number, y: number): LL => {
      const ll = map.layerPointToLatLng(L.point(x, y));
      return [ll.lat, ll.lng];
    };
    const pxPts = pts.map((p) => {
      const pt = toPx(p);
      return { x: pt.x, y: pt.y };
    });
    const headLen = Math.max(12, weight * 4.5);
    const headEnd = ann.kind === "arrow" || ann.kind === "double-arrow";
    const headStart = ann.kind === "double-arrow";
    const trimmed = trimPolylineForArrows(pxPts, headStart ? headLen * 0.8 : 0, headEnd ? headLen * 0.8 : 0);
    const heads: LL[][] = [];
    if (headEnd) {
      heads.push(arrowHeadPolygon(pxPts[pxPts.length - 2], pxPts[pxPts.length - 1], headLen).map(([x, y]) => toLL(x, y)));
    }
    if (headStart) {
      heads.push(arrowHeadPolygon(pxPts[1], pxPts[0], headLen).map(([x, y]) => toLL(x, y)));
    }
    return { line: trimmed.map((p) => toLL(p.x, p.y)), heads };
    // zoom ikut dependensi agar kepala panah dihitung ulang saat zoom berubah
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ann.points, ann.kind, weight, map, zoom]);

  if (!geom) return null;

  const handlers = interactive
    ? {
        click: (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          onSelect(ann.id);
        },
      }
    : undefined;
  const label = ann.label?.trim();
  const tooltip = label ? (
    <Tooltip permanent direction="center" className="spark-ann-label" opacity={0.95}>
      <span style={{ fontWeight: 700, color, whiteSpace: "pre-line" }}>{label}</span>
    </Tooltip>
  ) : null;

  if ("outline" in geom && geom.outline) {
    return (
      <>
        {selected && (
          <Polygon
            positions={geom.outline}
            pathOptions={{ color: "#0ea5e9", weight: weight + 6, opacity: 0.35, fill: false, interactive: false }}
          />
        )}
        <Polygon
          positions={geom.outline}
          pathOptions={{
            color,
            weight,
            dashArray,
            fillColor: color,
            fillOpacity: 0.06,
            interactive,
            bubblingMouseEvents: false,
          }}
          eventHandlers={handlers}
        >
          {tooltip}
        </Polygon>
      </>
    );
  }

  if (ann.kind === "fence") {
    return (
      <>
        {selected && (
          <Polyline positions={geom.line!} pathOptions={{ color: "#0ea5e9", weight: weight + 8, opacity: 0.35, interactive: false }} />
        )}
        <Polyline
          positions={geom.line!}
          pathOptions={{ color: "#78350f", weight: weight + 1, lineCap: "butt", interactive, bubblingMouseEvents: false }}
          eventHandlers={handlers}
        >
          {tooltip}
        </Polyline>
        <Polyline
          positions={geom.line!}
          pathOptions={{ color: "#fde68a", weight: Math.max(1.5, weight * 0.45), dashArray: "6 5", interactive: false }}
        />
      </>
    );
  }

  return (
    <>
      {selected && (
        <Polyline positions={ann.points} pathOptions={{ color: "#0ea5e9", weight: weight + 8, opacity: 0.35, interactive: false }} />
      )}
      {/* Area klik yang lebih lebar */}
      {interactive && (
        <Polyline
          positions={ann.points}
          pathOptions={{ color: "#000000", opacity: 0, weight: weight + 12, interactive: true, bubblingMouseEvents: false }}
          eventHandlers={handlers}
        />
      )}
      <Polyline
        positions={geom.line!}
        pathOptions={{ color, weight, dashArray, lineCap: "butt", lineJoin: "round", interactive: false }}
      >
        {tooltip}
      </Polyline>
      {(geom.heads || []).map((h, i) => (
        <Polygon
          key={i}
          positions={h}
          pathOptions={{ color, weight: 1, fillColor: color, fillOpacity: 1, interactive: false }}
        />
      ))}
    </>
  );
}

export default function MapAnnotationsLayer({
  annotations,
  visible,
  activeTool,
  draftPoints,
  selectedId,
  onAddDraftPoint,
  onFinishDraft,
  onSelect,
  onStartMovePoint,
  onMovePoint,
}: Props) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  const [hover, setHover] = useState<LL | null>(null);

  useMapEvents({
    zoomend: () => setZoom(map.getZoom()),
    click(e) {
      if (!activeTool) {
        // Klik area kosong peta → lepas pilihan simbol
        if (selectedId) onSelect(null);
        return;
      }
      const targetEl = e.originalEvent?.target as HTMLElement | null;
      if (targetEl?.closest(".spark-note-interactive")) return;
      onAddDraftPoint([e.latlng.lat, e.latlng.lng], Boolean(e.originalEvent?.shiftKey));
    },
    dblclick() {
      if (activeTool && draftPoints.length >= 2) onFinishDraft();
    },
    mousemove(e) {
      if (activeTool && draftPoints.length > 0) setHover([e.latlng.lat, e.latlng.lng]);
    },
  });

  // Saat menggambar, dobel klik dipakai untuk menyelesaikan garis (bukan zoom)
  useEffect(() => {
    if (activeTool) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
    return () => {
      map.doubleClickZoom.enable();
    };
  }, [activeTool, map]);

  const selected = selectedId ? annotations.find((a) => a.id === selectedId) : undefined;

  // Pratinjau bentuk yang sedang digambar
  const draftPreview = useMemo<MapAnnotation | null>(() => {
    if (!activeTool || draftPoints.length === 0) return null;
    const pts = hover ? [...draftPoints, hover] : draftPoints;
    if (pts.length < 2) return null;
    return {
      id: "__draft__",
      kind: activeTool,
      points: activeTool === "rect" || activeTool === "ellipse" ? [pts[0], pts[pts.length - 1]] : pts,
      color: "#0284c7",
      weight: 3,
      dashed: activeTool !== "fence",
      createdAt: 0,
      updatedAt: 0,
    };
  }, [activeTool, draftPoints, hover]);

  if (!visible && !activeTool) return null;

  return (
    <>
      {visible &&
        annotations.map((ann) => (
          <MapAnnotationShape
            // remount saat mode gambar berganti: opsi interactive Leaflet hanya dibaca saat layer dibuat
            key={`${ann.id}-${activeTool ? "draw" : "select"}`}
            ann={ann}
            zoom={zoom}
            selected={ann.id === selectedId}
            interactive={!activeTool}
            onSelect={(id) => onSelect(id)}
          />
        ))}

      {/* Titik sudut yang bisa digeser untuk simbol terpilih */}
      {visible && selected && !activeTool &&
        selected.points.map((p, idx) => (
          <Marker
            key={`${selected.id}-v${idx}`}
            position={p}
            icon={vertexIcon}
            draggable
            zIndexOffset={1200}
            eventHandlers={{
              dragstart: () => onStartMovePoint(selected.id),
              drag: (e) => {
                const ll = (e.target as L.Marker).getLatLng();
                onMovePoint(selected.id, idx, [ll.lat, ll.lng]);
              },
            }}
          />
        ))}

      {draftPreview && (
        <MapAnnotationShape ann={draftPreview} zoom={zoom} selected={false} interactive={false} onSelect={() => {}} />
      )}
      {activeTool &&
        draftPoints.map((p, i) => (
          <Fragment key={`d${i}`}>
            <Marker position={p} icon={vertexIcon} interactive={false} />
          </Fragment>
        ))}
    </>
  );
}
