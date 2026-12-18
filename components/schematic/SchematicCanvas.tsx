"use client";

import React, { useState, useRef, useEffect, useCallback, useMemo, forwardRef, useImperativeHandle } from "react";
import type {
  SchematicData,
  SchematicNode,
  SchematicEdge,
  SchematicNodeType,
  SchematicEdgeType,
  SchematicObstacle,
  ObstacleType,
  AnnotationShapeKind,
} from "../../types/schematic";
import {
  SPARK_ASSET_COLORS,
  renderPoleSvg,
  renderGarduSvg,
  renderSchoorSvg,
  renderBoxAppSvg,
  getCableStyle,
  getNodeLabelConfig,
  getValidTrafoOptions,
  getValidTinggiTiang,
  getValidKekuatanTiang,
  getValidTiangCombo,
  handleTiangMaterialChange,
  handleTiangTinggiChange,
  CANTOL_MAX_KVA,
  parseKva,
} from "../../lib/assetStyles";
import TiangCascadingSelects from "../common/TiangCascadingSelects";
import { FenceSvg, NoteSvg, ShapeSvg } from "./AnnotationSvg";
import { schematicEdgeEndPoint } from "../../lib/garduPortal";
import {
  ANNOTATION_FILL_COLORS,
  ANNOTATION_STROKE_COLORS,
  NOTE_BG_COLORS,
  SHAPE_KIND_LABELS,
  getObstacleBounds,
  isBoxObstacle,
  isLineShapeKind,
  newAnnotationId,
} from "../../lib/schematic/annotations";
import { convertSchematicToRabLayers } from "../../lib/rab/schematicAdapter";
import { calculateRabVolumes } from "../../lib/rab/rabMapper";
import { formatRupiah } from "../sidebar/RabSummaryPanel";
import { DRAWING_FRAME } from "../../lib/schematic/mapSyncEngine";
import {
  calculatePagination,
  type PageBoundary,
  DRAWING_BOX_DIMS,
} from "../../lib/schematic/paginationEngine";

/**
 * Geometry Helpers untuk Mode Seleksi Multi (Rectangle, Polygon, Lasso, Circle)
 */
function pointInPolygon(pt: { x: number; y: number }, poly: { x: number; y: number }[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > pt.y) !== (yj > pt.y)) && (pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointInRect(pt: { x: number; y: number }, minX: number, maxX: number, minY: number, maxY: number): boolean {
  return pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY;
}

function isPointInCircle(pt: { x: number; y: number }, cx: number, cy: number, r: number): boolean {
  return Math.hypot(pt.x - cx, pt.y - cy) <= r;
}

function isLineInRect(p1: { x: number; y: number }, p2: { x: number; y: number }, minX: number, maxX: number, minY: number, maxY: number): boolean {
  if (isPointInRect(p1, minX, maxX, minY, maxY) || isPointInRect(p2, minX, maxX, minY, maxY)) return true;
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  return isPointInRect(mid, minX, maxX, minY, maxY);
}

function isLineInCircle(p1: { x: number; y: number }, p2: { x: number; y: number }, cx: number, cy: number, r: number): boolean {
  if (isPointInCircle(p1, cx, cy, r) || isPointInCircle(p2, cx, cy, r)) return true;
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  return isPointInCircle(mid, cx, cy, r);
}

function isLineInPolygon(p1: { x: number; y: number }, p2: { x: number; y: number }, poly: { x: number; y: number }[]): boolean {
  if (pointInPolygon(p1, poly) || pointInPolygon(p2, poly)) return true;
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  return pointInPolygon(mid, poly);
}

/**
 * Helper manipulasi warna untuk shading gradasi 3D atap bangunan
 */
function adjustColorBrightness(hex: string, percent: number): string {
  const cleanHex = hex.replace("#", "");
  if (cleanHex.length !== 6) return hex;
  const num = parseInt(cleanHex, 16);
  let r = (num >> 16) + Math.round(255 * (percent / 100));
  let g = ((num >> 8) & 0x00ff) + Math.round(255 * (percent / 100));
  let b = (num & 0x0000ff) + Math.round(255 * (percent / 100));
  r = Math.min(255, Math.max(0, r));
  g = Math.min(255, Math.max(0, g));
  b = Math.min(255, Math.max(0, b));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function getRoofColors(baseColor: string) {
  return {
    top: adjustColorBrightness(baseColor, 12),      // Lereng atas (menerima cahaya terang)
    bottom: adjustColorBrightness(baseColor, -22),  // Lereng bawah (bayangan / shading)
    left: adjustColorBrightness(baseColor, -6),     // Tebing atap kiri
    right: adjustColorBrightness(baseColor, -14),   // Tebing atap kanan
    border: adjustColorBrightness(baseColor, -40),  // Lis / tepi atap
  };
}

/**
 * Collision Detection & Dynamic Stagger Layout untuk Label Node
 * Mencegah label saling bertumpuk ketika jarak komponen berdekatan (< 75px)
 */
function computeNodeLabelOffsets(
  nodes: SchematicNode[],
  edges: SchematicEdge[] = []
): Record<string, { dx: number; dy: number }> {
  const result: Record<string, { dx: number; dy: number }> = {};

  const nodeMap = new Map<string, SchematicNode>();
  nodes.forEach((n) => nodeMap.set(n.id, n));
  const neighborsMap = new Map<string, SchematicNode[]>();
  edges.forEach((e) => {
    const fn = nodeMap.get(e.fromNodeId);
    const tn = nodeMap.get(e.toNodeId);
    if (fn && tn) {
      if (!neighborsMap.has(fn.id)) neighborsMap.set(fn.id, []);
      if (!neighborsMap.has(tn.id)) neighborsMap.set(tn.id, []);
      neighborsMap.get(fn.id)!.push(tn);
      neighborsMap.get(tn.id)!.push(fn);
    }
  });

  // Posisi dasar mempertimbangkan arah garis/belokan agar tidak menabrak kabel vertikal/diagonal
  for (const n of nodes) {
    const isPortal = n.type === "gardu" && (n.garduJenis === "Portal" || !n.garduJenis);
    const nbs = neighborsMap.get(n.id) || [];
    let dx = isPortal ? -10 : 0;
    let dy = 16;

    if (nbs.length === 1) {
      const ux = nbs[0].x - n.x;
      const uy = nbs[0].y - n.y;
      const len = Math.hypot(ux, uy) || 1;
      const nx = ux / len;
      const ny = uy / len;
      if (Math.abs(ny) > Math.abs(nx) * 1.15) {
        // Jalur vertikal ke atas/bawah: tempatkan di sisi ujung berlawanan arah kabel
        dx = isPortal ? -10 : 0;
        dy = ny > 0 ? -24 : 18;
      }
    } else if (nbs.length >= 2) {
      let sx = 0;
      let sy = 0;
      let verticalCount = 0;
      nbs.forEach((nb) => {
        const vx = nb.x - n.x;
        const vy = nb.y - n.y;
        const len = Math.hypot(vx, vy) || 1;
        sx += vx / len;
        sy += vy / len;
        if (Math.abs(vy) > Math.abs(vx) * 1.15) verticalCount++;
      });
      const sLen = Math.hypot(sx, sy);
      if (sLen > 0.18) {
        // Titik belokan/cabang: arahkan keluar sisi cembung (anti-sudut)
        const outX = -sx / sLen;
        const outY = -sy / sLen;
        dx = Math.round(outX * 26) + (isPortal ? -6 : 0);
        dy = Math.round(outY * 20) + (outY > 0.35 ? 6 : outY < -0.35 ? -6 : 2);
      } else if (verticalCount >= 2) {
        // Segmen vertikal lurus: geser ke kiri tiang agar tidak menutup kabel vertikal
        dx = -28;
        dy = 2;
      }
    }

    result[n.id] = { dx, dy };
  }

  // Sort nodes kiri ke kanan untuk urutan stagger teratur bila berdekatan
  const sorted = [...nodes].sort((a, b) => a.x - b.x || a.y - b.y);

  for (let i = 0; i < sorted.length; i++) {
    const curr = sorted[i];

    for (let j = 0; j < i; j++) {
      const prev = sorted[j];
      const distX = Math.abs(curr.x + result[curr.id].dx - (prev.x + result[prev.id].dx));
      const distY = Math.abs(curr.y + result[curr.id].dy - (prev.y + result[prev.id].dy));

      if (distX < 62 && distY < 32) {
        if (Math.abs(curr.y - prev.y) > Math.abs(curr.x - prev.x)) {
          // Berdekatan vertikal -> selang-seling kanan/kiri
          result[curr.id].dx = result[prev.id].dx <= 0 ? 28 : -28;
          result[curr.id].dy = 2;
        } else {
          if (result[prev.id].dy <= 18) {
            result[curr.id].dy = 36;
          } else if (result[prev.id].dy >= 34) {
            result[curr.id].dy = 16;
          }
          if (Math.abs(curr.x - prev.x) < 48) {
            result[prev.id].dx -= 8;
            result[curr.id].dx += 8;
          }
        }
      }
    }
  }

  return result;
}

export interface SchematicCanvasRef {
  pushHistoryState: (prevState: SchematicData) => void;
}

interface Props {
  schematic: SchematicData;
  onChange: (updated: SchematicData) => void;
  isPrinting?: boolean;
}

export type ActiveTool =
  | "select"
  | "hand"
  | "select-rect"
  | "select-polygon"
  | "select-lasso"
  | "select-circle"
  | "tiang-tm"
  | "tiang-baja"
  | "tiang-existing"
  | "gardu-portal"
  | "gardu-cantol"
  | "treck-schoor"
  | "druck-schoor"
  | "kontramast"
  | "box-app"
  | "kabel-sutm"
  | "kabel-skutr"
  | "kabel-existing"
  // Obstacle Tools (Konteks Lingkungan Murni Visual)
  | "obstacle-building"
  | "obstacle-road"
  | "obstacle-alley"
  | "obstacle-fence"
  | "obstacle-note"
  // Simbol Pendukung gaya Draw.io
  | "shape-line"
  | "shape-arrow"
  | "shape-double-arrow"
  | "shape-rect"
  | "shape-ellipse"
  // Legacy aliases
  | "tiang-rencana"
  | "tiang-tr"
  | "gardu"
  | "kabel-rencana"
  | "kabel-tm"
  | "kabel-tr";

/** Tool simbol garis/panah → jenis simbol (null bila bukan tool garis). */
function getLineShapeKindForTool(tool: string): AnnotationShapeKind | null {
  if (tool === "shape-line") return "line";
  if (tool === "shape-arrow") return "arrow";
  if (tool === "shape-double-arrow") return "double-arrow";
  return null;
}

/** Tool yang menggambar jalur multi-titik (jalan, gang, pagar, garis, panah). */
function isPolylineDrawTool(tool: string): boolean {
  return (
    tool === "obstacle-road" ||
    tool === "obstacle-alley" ||
    tool === "obstacle-fence" ||
    getLineShapeKindForTool(tool) !== null
  );
}

const SchematicCanvas = forwardRef<SchematicCanvasRef, Props>(function SchematicCanvas(
  { schematic, onChange, isPrinting = false }: Props,
  ref
) {
  const { nodes, edges } = schematic;
  const obstacles = useMemo(() => schematic.obstacles || [], [schematic.obstacles]);
  const labelOffsets = useMemo(() => computeNodeLabelOffsets(nodes, edges), [nodes, edges]);

  const [activeTool, setActiveTool] = useState<ActiveTool>("select");
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<Set<string>>(new Set());
  const [selectedObstacleId, setSelectedObstacleId] = useState<string | null>(null);
  const [showObstacles, setShowObstacles] = useState(true);
  const [cableStartNodeId, setCableStartNodeId] = useState<string | null>(null);

  // Obstacle Drawing & Interactive Transform States
  const [roadDraftPoints, setRoadDraftPoints] = useState<{ x: number; y: number }[] | null>(null);
  const [draggingVertex, setDraggingVertex] = useState<{ id: string; idx: number } | null>(null);
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [currentHoverCoords, setCurrentHoverCoords] = useState<{ x: number; y: number } | null>(null);
  const [draggingObstacleId, setDraggingObstacleId] = useState<string | null>(null);
  const [obstacleDragStartSnapshot, setObstacleDragStartSnapshot] = useState<SchematicObstacle | null>(null);
  const [obstacleDragStartCoords, setObstacleDragStartCoords] = useState<{ x: number; y: number } | null>(null);
  const [resizingObstacle, setResizingObstacle] = useState<{
    id: string;
    handle: string;
    initW: number;
    initH: number;
    initX: number;
    initY: number;
    startMouseX: number;
    startMouseY: number;
  } | null>(null);
  const [rotatingObstacle, setRotatingObstacle] = useState<{
    id: string;
    centerX: number;
    centerY: number;
    initAngle: number;
  } | null>(null);

  // Selection Shape State
  type SelectionShape =
    | { type: "rect"; startX: number; startY: number; currentX: number; currentY: number }
    | { type: "circle"; cx: number; cy: number; currentX: number; currentY: number }
    | { type: "lasso"; points: { x: number; y: number }[] }
    | { type: "polygon"; points: { x: number; y: number }[]; currentPoint?: { x: number; y: number } }
    | null;

  const [selectionShape, setSelectionShape] = useState<SelectionShape>(null);

  // Multi-node dragging state
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragStartSnapshot, setDragStartSnapshot] = useState<{ id: string; x: number; y: number }[] | null>(null);
  const [dragStartCoords, setDragStartCoords] = useState<{ x: number; y: number } | null>(null);

  // Gardu interactive on-canvas handles (rotasi bebas & offset posisi)
  const [rotatingGarduNodeId, setRotatingGarduNodeId] = useState<string | null>(null);
  const [garduRotateCenter, setGarduRotateCenter] = useState<{ x: number; y: number } | null>(null);
  const [offsettingGarduNodeId, setOffsettingGarduNodeId] = useState<string | null>(null);
  const [offsetDragStart, setOffsetDragStart] = useState<{ x: number; y: number; initX: number; initY: number } | null>(null);

  // Modals state
  const [isConfirmDeleteOpen, setIsConfirmDeleteOpen] = useState(false);
  const [isBulkEditOpen, setIsBulkEditOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({
    materialTiang: "",
    tinggiTiang: "",
    kekuatanTiang: "",
    posisiTiang: "",
    garduJenis: "",
    trafoKva: "",
    jenisJaringan: "",
    konduktorJenis: "",
    kondukturUkuran: "",
  });

  // In-memory Undo / Redo History Stack (maks 50 langkah)
  const [past, setPast] = useState<SchematicData[]>([]);
  const [future, setFuture] = useState<SchematicData[]>([]);

  useImperativeHandle(ref, () => ({
    pushHistoryState: (prevState: SchematicData) => {
      setPast((prev) => [...prev.slice(-49), prevState]);
      setFuture([]);
    },
  }));

  // Internal Clipboard untuk Copy, Paste & Duplicate
  const [clipboard, setClipboard] = useState<{ nodes: SchematicNode[]; edges: SchematicEdge[] } | null>(null);
  const clipboardRef = useRef<{ nodes: SchematicNode[]; edges: SchematicEdge[] } | null>(null);
  const pasteCountRef = useRef(1);
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);

  // Pan & Zoom
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const isSpacePressedRef = useRef(false);
  const canvasContainerRef = useRef<HTMLDivElement>(null);

  // Paginasi lembar cetak A2
  const pagination = useMemo(() => {
    return calculatePagination({
      schematic,
      orientation: schematic.surveyForm?.orientation || "landscape",
      scaleOption: schematic.surveyForm?.paginationScale || "auto",
      manualPageFrames: schematic.surveyForm?.manualPageFrames,
    });
  }, [schematic]);

  const [showPageOverlay, setShowPageOverlay] = useState<boolean>(true);
  const [draggingPageNumber, setDraggingPageNumber] = useState<number | null>(null);
  const [pageDragStart, setPageDragStart] = useState<{
    mouseX: number;
    mouseY: number;
    initialX: number;
    initialY: number;
  } | null>(null);

  // Deteksi objek di luar batas frame gambar cetak
  const nodesOutsideFrame = useMemo(() => {
    if (pagination.totalPages > 1) {
      return nodes.filter((n) => {
        return !pagination.pages.some(
          (p) =>
            n.x >= p.x - 30 &&
            n.x <= p.x + p.width + 30 &&
            n.y >= p.y - 30 &&
            n.y <= p.y + p.height + 30
        );
      });
    }
    return nodes.filter(
      (n) => n.x < 0 || n.x > DRAWING_FRAME.WIDTH || n.y < 0 || n.y > DRAWING_FRAME.HEIGHT
    );
  }, [nodes, pagination]);
  const hasOutsideNodes = nodesOutsideFrame.length > 0;

  // Handlers untuk interaksi geser & kelola bingkai halaman manual
  const handleStartPageDrag = (e: React.MouseEvent, page: PageBoundary) => {
    e.stopPropagation();
    const coords = getCanvasCoords(e);
    setDraggingPageNumber(page.pageIndex);
    setPageDragStart({
      mouseX: coords.x,
      mouseY: coords.y,
      initialX: page.x,
      initialY: page.y,
    });
  };

  const handleResetPageFrames = () => {
    onChange({
      ...schematic,
      surveyForm: {
        ...schematic.surveyForm,
        manualPageFrames: undefined,
      } as any,
    });
  };

  const handleDeletePageFrame = (pageIndexToDelete: number) => {
    const current = (schematic.surveyForm?.manualPageFrames || pagination.pages).filter(
      (p: PageBoundary) => p.pageIndex !== pageIndexToDelete
    );
    // Re-index remaining pages
    const reindexed = current.map((p: PageBoundary, idx: number) => ({ ...p, pageIndex: idx + 1 }));
    onChange({
      ...schematic,
      surveyForm: {
        ...schematic.surveyForm,
        manualPageFrames: reindexed,
      } as any,
    });
  };

  const handleAddPageFrame = () => {
    const current = schematic.surveyForm?.manualPageFrames || pagination.pages;
    const lastPage = current[current.length - 1];
    const orientation: "portrait" | "landscape" =
      schematic.surveyForm?.orientation === "portrait" ? "portrait" : "landscape";
    const boxDims = DRAWING_BOX_DIMS[orientation];
    const newPage: PageBoundary = {
      id: `manual-page-${current.length + 1}`,
      pageIndex: current.length + 1,
      x: lastPage ? lastPage.x + lastPage.width * 0.8 : 0,
      y: lastPage ? lastPage.y : 0,
      width: boxDims.width,
      height: boxDims.height,
      nodeIds: [],
      referenceNodeIds: [],
      edgeIds: [],
      obstacleIds: [],
    };
    onChange({
      ...schematic,
      surveyForm: {
        ...schematic.surveyForm,
        manualPageFrames: [...current, newPage],
      } as any,
    });
  };

  // Space key down/up untuk mode Hand Pan
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        const activeEl = document.activeElement;
        const isInput =
          activeEl &&
          (activeEl.tagName === "INPUT" ||
            activeEl.tagName === "TEXTAREA" ||
            (activeEl as HTMLElement).isContentEditable);
        if (!isInput && !isSpacePressedRef.current) {
          e.preventDefault();
          isSpacePressedRef.current = true;
          setIsSpacePressed(true);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        isSpacePressedRef.current = false;
        setIsSpacePressed(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, []);

  // Native non-passive Wheel Event Listener:
  // - Ctrl/Meta + wheel: Zoom toward mouse pointer
  // - Shift + wheel: Horizontal scroll
  // - Normal wheel: Vertical scroll
  useEffect(() => {
    const container = canvasContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();

      if (e.ctrlKey || e.metaKey) {
        const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
        setZoom((prevZoom) => {
          const nextZoom = Math.min(3, Math.max(0.25, Number((prevZoom * zoomFactor).toFixed(2))));
          if (!svgRef.current) return nextZoom;
          const rect = svgRef.current.getBoundingClientRect();
          const mouseX = e.clientX - rect.left;
          const mouseY = e.clientY - rect.top;
          setPan((prevPan) => ({
            x: mouseX - (mouseX - prevPan.x) * (nextZoom / prevZoom),
            y: mouseY - (mouseY - prevPan.y) * (nextZoom / prevZoom),
          }));
          return nextZoom;
        });
      } else if (e.shiftKey) {
        setPan((prevPan) => ({
          ...prevPan,
          x: prevPan.x - e.deltaY,
        }));
      } else {
        setPan((prevPan) => ({
          ...prevPan,
          y: prevPan.y - e.deltaY,
        }));
      }
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, []);

  // Fit ke Konten: mengatur zoom dan pan agar seluruh objek terlihat di viewport kanvas
  const handleFitToContent = useCallback(() => {
    if (nodes.length === 0 && obstacles.length === 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }

    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    nodes.forEach((n) => {
      minX = Math.min(minX, n.x - 30);
      maxX = Math.max(maxX, n.x + 30);
      minY = Math.min(minY, n.y - 30);
      maxY = Math.max(maxY, n.y + 30);
    });

    obstacles.forEach((o) => {
      const b = getObstacleBounds(o, isBoxObstacle(o) ? 10 : 20);
      if (!b) return;
      minX = Math.min(minX, b.minX);
      maxX = Math.max(maxX, b.maxX);
      minY = Math.min(minY, b.minY);
      maxY = Math.max(maxY, b.maxY);
    });

    const contentW = Math.max(80, maxX - minX);
    const contentH = Math.max(80, maxY - minY);

    const containerW = svgRef.current?.clientWidth || 1200;
    const containerH = svgRef.current?.clientHeight || 500;

    const pad = 60;
    const scaleX = (containerW - pad * 2) / contentW;
    const scaleY = (containerH - pad * 2) / contentH;
    const newZoom = Math.min(1.8, Math.max(0.3, Number(Math.min(scaleX, scaleY).toFixed(2))));

    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;

    const newPanX = containerW / 2 - midX * newZoom;
    const newPanY = containerH / 2 - midY * newZoom;

    setZoom(newZoom);
    setPan({ x: Math.round(newPanX), y: Math.round(newPanY) });
  }, [nodes, obstacles]);

  // Rapikan ke Dalam Frame: Menskalakan seragam dan memusatkan semua node ke [40, 1160] x [40, 460]
  const handleFitNodesIntoFrame = useCallback(() => {
    if (nodes.length === 0) return;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    nodes.forEach((n) => {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y);
    });

    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const targetW = DRAWING_FRAME.WIDTH - 2 * DRAWING_FRAME.MARGIN; // 1120
    const targetH = DRAWING_FRAME.HEIGHT - 2 * DRAWING_FRAME.MARGIN; // 420
    const fitScale = Math.min(1, Math.min(targetW / spanX, targetH / spanY));

    const renderedW = spanX * fitScale;
    const renderedH = spanY * fitScale;
    const offX = DRAWING_FRAME.MARGIN + (targetW - renderedW) / 2;
    const offY = DRAWING_FRAME.MARGIN + (targetH - renderedH) / 2;

    const newNodes = nodes.map((n) => ({
      ...n,
      x: Math.round(offX + (n.x - minX) * fitScale),
      y: Math.round(offY + (n.y - minY) * fitScale),
    }));

    setPast((prev) => [...prev.slice(-49), schematic]);
    setFuture([]);
    onChange({
      ...schematic,
      nodes: newNodes,
    });
  }, [nodes, schematic, onChange]);

  // Interface untuk Smart Alignment Guides (Visio/Figma style)
  interface SmartGuide {
    id: string;
    type: "x" | "y" | "road";
    x?: number;
    y?: number;
    y1?: number;
    y2?: number;
    refY1?: number;
    refY2?: number;
    x1?: number;
    x2?: number;
    refX1?: number;
    refX2?: number;
    roadSegment?: { x1: number; y1: number; x2: number; y2: number };
    projX?: number;
    projY?: number;
    roadName?: string;
    dist?: number;
  }

  // Snap to grid & Smart Guides
  const [snapGrid, setSnapGrid] = useState(true);
  const [gridSize, setGridSize] = useState<number>(8); // Default 8px (halus & presisi)
  const [smartGuides, setSmartGuides] = useState(true); // Default ON
  const [activeGuides, setActiveGuides] = useState<SmartGuide[]>([]);

  const svgRef = useRef<SVGSVGElement>(null);
  // Guard flag untuk mencegah handleCanvasClick menghapus seleksi setelah drag seleksi selesai
  const hasSelectedJustFinishedRef = useRef(false);

  // Helper snap (dukung bypass Alt/Shift)
  const snap = useCallback((val: number, bypass = false) => {
    return !bypass && snapGrid ? Math.round(val / gridSize) * gridSize : val;
  }, [snapGrid, gridSize]);

  // Convert client coordinate to SVG viewBox coordinate
  const getCanvasCoords = useCallback((e: React.MouseEvent) => {
    if (!svgRef.current) return { x: 0, y: 0 };
    const rect = svgRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left - pan.x) / zoom;
    const y = (e.clientY - rect.top - pan.y) / zoom;
    return { x, y };
  }, [zoom, pan]);

  // Helper push ke history sebelum commit perubahan (1-step undo)
  const pushState = useCallback((newSchematic: SchematicData) => {
    setPast(prev => [...prev.slice(-49), schematic]);
    setFuture([]);
    onChange(newSchematic);
  }, [schematic, onChange]);

  // Handler Undo
  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    const newPast = past.slice(0, past.length - 1);
    setFuture(f => [schematic, ...f.slice(0, 49)]);
    setPast(newPast);
    setSelectedNodeIds(prev => new Set(Array.from(prev).filter(id => previous.nodes.some(n => n.id === id))));
    setSelectedEdgeIds(prev => new Set(Array.from(prev).filter(id => previous.edges.some(e => e.id === id))));
    onChange(previous);
  }, [past, schematic, onChange]);

  // Handler Redo
  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    const newFuture = future.slice(1);
    setPast(p => [...p.slice(-49), schematic]);
    setFuture(newFuture);
    setSelectedNodeIds(prev => new Set(Array.from(prev).filter(id => next.nodes.some(n => n.id === id))));
    setSelectedEdgeIds(prev => new Set(Array.from(prev).filter(id => next.edges.some(e => e.id === id))));
    onChange(next);
  }, [future, schematic, onChange]);

  // Selection Sets & Breakdown
  const selectedNodes = useMemo(() => nodes.filter(n => selectedNodeIds.has(n.id)), [nodes, selectedNodeIds]);
  const selectedEdges = useMemo(() => edges.filter(e => selectedEdgeIds.has(e.id)), [edges, selectedEdgeIds]);
  const totalSelectedCount = selectedNodes.length + selectedEdges.length;

  const breakdown = useMemo(() => {
    let tiangCount = 0;
    let garduCount = 0;
    let schoorCount = 0;
    let boxCount = 0;
    let cableCount = selectedEdges.length;
    let cableTotalM = 0;

    for (const n of selectedNodes) {
      if (n.type.startsWith("tiang")) tiangCount++;
      else if (n.type === "gardu") garduCount++;
      else if (n.type === "box-app") boxCount++;
      else if (n.type.includes("schoor") || n.type === "kontramast") schoorCount++;
    }

    for (const e of selectedEdges) {
      cableTotalM += (e.lengthM || 0);
    }

    return { tiangCount, garduCount, schoorCount, boxCount, cableCount, cableTotalM };
  }, [selectedNodes, selectedEdges]);

  // Subset RAB Estimation: Filter subset data terselect dan panggil rabMapper.ts
  const selectedRabTotal = useMemo(() => {
    if (selectedNodes.length === 0 && selectedEdges.length === 0) return 0;
    try {
      const subsetSchematic: SchematicData = {
        ...schematic,
        nodes: selectedNodes,
        edges: selectedEdges,
      };
      const layers = convertSchematicToRabLayers(subsetSchematic);
      const rab = calculateRabVolumes(layers);
      return rab.grandTotal;
    } catch {
      return 0;
    }
  }, [schematic, selectedNodes, selectedEdges]);

  // Select All
  const handleSelectAll = useCallback(() => {
    setSelectedNodeIds(new Set(nodes.map(n => n.id)));
    setSelectedEdgeIds(new Set(edges.map(e => e.id)));
  }, [nodes, edges]);

  // Clear Selection
  const handleClearSelection = useCallback(() => {
    setSelectedNodeIds(new Set());
    setSelectedEdgeIds(new Set());
    setSelectedObstacleId(null);
    setRoadDraftPoints(null);
    setSelectionShape(null);
    setCableStartNodeId(null);
  }, []);

  // Selesaikan seleksi Poligon
  const completePolygonSelection = useCallback((points: { x: number; y: number }[]) => {
    if (points.length >= 3) {
      const hitNodes = nodes.filter(n => pointInPolygon(n, points)).map(n => n.id);
      const hitEdges = edges.filter(e => {
        const fn = nodes.find(n => n.id === e.fromNodeId);
        const tn = nodes.find(n => n.id === e.toNodeId);
        return fn && tn && isLineInPolygon(fn, tn, points);
      }).map(e => e.id);
      setSelectedNodeIds(new Set(hitNodes));
      setSelectedEdgeIds(new Set(hitEdges));
    }
    setSelectionShape(null);
  }, [nodes, edges]);

  // Bulk Delete Execution (1-step undo)
  const handleExecuteBulkDelete = useCallback(() => {
    if (selectedObstacleId) {
      pushState({
        ...schematic,
        obstacles: (schematic.obstacles || []).filter(o => o.id !== selectedObstacleId),
      });
      setSelectedObstacleId(null);
      setIsConfirmDeleteOpen(false);
      return;
    }

    const newNodes = nodes.filter(n => !selectedNodeIds.has(n.id));
    const newEdges = edges.filter(
      e => !selectedEdgeIds.has(e.id) && !selectedNodeIds.has(e.fromNodeId) && !selectedNodeIds.has(e.toNodeId)
    );

    pushState({
      ...schematic,
      nodes: newNodes,
      edges: newEdges,
    });

    setSelectedNodeIds(new Set());
    setSelectedEdgeIds(new Set());
    setIsConfirmDeleteOpen(false);
  }, [nodes, edges, selectedNodeIds, selectedEdgeIds, selectedObstacleId, schematic, pushState]);

  // Bulk Edit Execution (1-step undo)
  const handleExecuteBulkEdit = useCallback(() => {
    const newNodes = nodes.map(n => {
      if (!selectedNodeIds.has(n.id)) return n;
      const updated = { ...n };
      if (bulkForm.materialTiang) updated.materialTiang = bulkForm.materialTiang as any;
      if (bulkForm.tinggiTiang) updated.tinggiTiang = parseInt(bulkForm.tinggiTiang);
      if (bulkForm.kekuatanTiang) updated.kekuatanTiang = parseInt(bulkForm.kekuatanTiang);
      if (bulkForm.posisiTiang) updated.posisiTiang = bulkForm.posisiTiang as any;
      if (bulkForm.garduJenis) updated.garduJenis = bulkForm.garduJenis as any;
      if (bulkForm.trafoKva) updated.trafoKva = parseInt(bulkForm.trafoKva);
      return updated;
    });

    const newEdges = edges.map(e => {
      if (!selectedEdgeIds.has(e.id)) return e;
      const updated = { ...e };
      if (bulkForm.jenisJaringan) updated.jenisJaringan = bulkForm.jenisJaringan;
      if (bulkForm.konduktorJenis) updated.konduktorJenis = bulkForm.konduktorJenis as any;
      if (bulkForm.kondukturUkuran) updated.kondukturUkuran = parseInt(bulkForm.kondukturUkuran);
      return updated;
    });

    pushState({
      ...schematic,
      nodes: newNodes,
      edges: newEdges,
    });

    setIsBulkEditOpen(false);
    setBulkForm({
      materialTiang: "",
      tinggiTiang: "",
      kekuatanTiang: "",
      posisiTiang: "",
      garduJenis: "",
      trafoKva: "",
      jenisJaringan: "",
      konduktorJenis: "",
      kondukturUkuran: "",
    });
  }, [nodes, edges, selectedNodeIds, selectedEdgeIds, bulkForm, schematic, pushState]);

  // ─── Copy Selection (Ctrl+C) ───
  const handleCopy = useCallback(() => {
    if (selectedNodeIds.size === 0) return;

    // Ambil node yang terselect dengan semua atribut lengkap
    const nodesToCopy = nodes
      .filter(n => selectedNodeIds.has(n.id))
      .map(n => ({ ...n }));

    const copiedNodeIdSet = new Set(nodesToCopy.map(n => n.id));

    // Untuk kabel/edge: HANYA include yang KEDUA ujungnya sama-sama terselect
    const edgesToCopy = edges
      .filter(e => copiedNodeIdSet.has(e.fromNodeId) && copiedNodeIdSet.has(e.toNodeId))
      .map(e => ({ ...e }));

    if (nodesToCopy.length === 0) return;

    const data = { nodes: nodesToCopy, edges: edgesToCopy };
    clipboardRef.current = data;
    setClipboard(data);
    pasteCountRef.current = 1;

    setClipboardNotice(`${nodesToCopy.length} item disalin`);
    setTimeout(() => setClipboardNotice(null), 1800);
  }, [nodes, edges, selectedNodeIds]);

  // ─── Paste Selection (Ctrl+V) ───
  const handlePaste = useCallback((customData?: { nodes: SchematicNode[]; edges: SchematicEdge[] }) => {
    const source = customData || clipboardRef.current;
    if (!source || source.nodes.length === 0) return;

    const baseOffset = snapGrid ? 40 : 30;
    const offsetDistance = baseOffset * pasteCountRef.current;
    pasteCountRef.current += 1;

    // Mapping ID lama -> baru
    const oldToNewNodeIdMap = new Map<string, string>();

    const newNodes: SchematicNode[] = source.nodes.map(node => {
      const newId = `node_${Date.now()}_${Math.random().toString(36).substring(2, 6)}_${Math.random().toString(36).substring(2, 4)}`;
      oldToNewNodeIdMap.set(node.id, newId);

      const newX = snap(node.x + offsetDistance);
      const newY = snap(node.y + offsetDistance);

      return {
        ...node,
        id: newId,
        x: newX,
        y: newY,
      };
    });

    const newEdges: SchematicEdge[] = source.edges
      .filter(edge => oldToNewNodeIdMap.has(edge.fromNodeId) && oldToNewNodeIdMap.has(edge.toNodeId))
      .map(edge => {
        const newEdgeId = `edge_${Date.now()}_${Math.random().toString(36).substring(2, 6)}_${Math.random().toString(36).substring(2, 4)}`;
        return {
          ...edge,
          id: newEdgeId,
          fromNodeId: oldToNewNodeIdMap.get(edge.fromNodeId)!,
          toNodeId: oldToNewNodeIdMap.get(edge.toNodeId)!,
        };
      });

    // 1 langkah history undo untuk seluruh item hasil paste
    pushState({
      ...schematic,
      nodes: [...nodes, ...newNodes],
      edges: [...edges, ...newEdges],
    });

    // Otomatis pilih item-item hasil paste
    setSelectedNodeIds(new Set(newNodes.map(n => n.id)));
    setSelectedEdgeIds(new Set(newEdges.map(e => e.id)));

    setClipboardNotice(`${newNodes.length} item ditempel`);
    setTimeout(() => setClipboardNotice(null), 1800);
  }, [schematic, nodes, edges, pushState, snap, snapGrid]);

  // ─── Duplicate (Ctrl+D: Copy + Paste dalam 1 langkah) ───
  const handleDuplicate = useCallback(() => {
    if (selectedNodeIds.size === 0) return;

    const nodesToCopy = nodes
      .filter(n => selectedNodeIds.has(n.id))
      .map(n => ({ ...n }));

    const copiedNodeIdSet = new Set(nodesToCopy.map(n => n.id));

    const edgesToCopy = edges
      .filter(e => copiedNodeIdSet.has(e.fromNodeId) && copiedNodeIdSet.has(e.toNodeId))
      .map(e => ({ ...e }));

    if (nodesToCopy.length === 0) return;

    const data = { nodes: nodesToCopy, edges: edgesToCopy };
    clipboardRef.current = data;
    setClipboard(data);
    pasteCountRef.current = 1;
    handlePaste(data);
  }, [nodes, edges, selectedNodeIds, handlePaste]);

  // Global Keyboard Shortcuts (Undo/Redo, Copy/Paste/Duplicate, Delete, Escape, Ctrl+A, Enter)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.isContentEditable
      ) {
        return;
      }

      // Copy: Ctrl+C / Cmd+C
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "c") {
        if (selectedNodeIds.size > 0) {
          e.preventDefault();
          handleCopy();
          return;
        }
      }

      // Paste: Ctrl+V / Cmd+V
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "v") {
        if (clipboardRef.current && clipboardRef.current.nodes.length > 0) {
          e.preventDefault();
          handlePaste();
          return;
        }
      }

      // Duplicate: Ctrl+D / Cmd+D
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "d") {
        if (selectedNodeIds.size > 0) {
          e.preventDefault();
          handleDuplicate();
          return;
        }
      }

      // Undo: Ctrl+Z / Cmd+Z
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
        return;
      }

      // Redo: Ctrl+Y / Ctrl+Shift+Z / Cmd+Shift+Z
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "z")
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }

      // Select All: Ctrl+A / Cmd+A
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        handleSelectAll();
        return;
      }

      // Enter: Selesaikan poligon aktif atau gambar jalan
      if (e.key === "Enter") {
        if (roadDraftPoints && roadDraftPoints.length >= 2) {
          e.preventDefault();
          handleFinishRoadDraft();
          return;
        }
        if (selectionShape && selectionShape.type === "polygon" && selectionShape.points.length >= 3) {
          e.preventDefault();
          completePolygonSelection(selectionShape.points);
          return;
        }
      }

      // Delete / Backspace: Hapus obstacle atau konfirmasi hapus node/edge
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedObstacleId) {
          e.preventDefault();
          pushState({
            ...schematic,
            obstacles: (schematic.obstacles || []).filter(o => o.id !== selectedObstacleId),
          });
          setSelectedObstacleId(null);
          return;
        }
        if (selectedNodeIds.size > 0 || selectedEdgeIds.size > 0) {
          e.preventDefault();
          setIsConfirmDeleteOpen(true);
        }
        return;
      }

      // Escape: batalkan mode seleksi / bersihkan pilihan / batalkan gambar jalan
      if (e.key === "Escape") {
        if (roadDraftPoints) {
          setRoadDraftPoints(null);
        }
        if (selectedObstacleId) {
          setSelectedObstacleId(null);
        }
        if (selectionShape) {
          setSelectionShape(null);
        } else if (selectedNodeIds.size > 0 || selectedEdgeIds.size > 0) {
          handleClearSelection();
        }
        setActiveTool("select");
        setCableStartNodeId(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleUndo, handleRedo, handleSelectAll, handleClearSelection, completePolygonSelection, handleCopy, handlePaste, handleDuplicate, selectionShape, selectedNodeIds, selectedEdgeIds, selectedObstacleId, roadDraftPoints, schematic, pushState]);

  // Single Item Selection Compatibility untuk Property Inspector di bawah
  const singleSelectedNodeId = selectedNodeIds.size === 1 && selectedEdgeIds.size === 0 && !selectedObstacleId ? Array.from(selectedNodeIds)[0] : null;
  const selectedNode = singleSelectedNodeId ? nodes.find(n => n.id === singleSelectedNodeId) : null;

  const singleSelectedEdgeId = selectedEdgeIds.size === 1 && selectedNodeIds.size === 0 && !selectedObstacleId ? Array.from(selectedEdgeIds)[0] : null;
  const selectedEdge = singleSelectedEdgeId ? edges.find(e => e.id === singleSelectedEdgeId) : null;

  const selectedObstacle = useMemo(() => (obstacles.find(o => o.id === selectedObstacleId) || null), [obstacles, selectedObstacleId]);

  const updateSelectedObstacle = useCallback((attrs: Partial<SchematicObstacle>) => {
    if (!selectedObstacleId) return;
    const newObstacles = (schematic.obstacles || []).map(o => o.id === selectedObstacleId ? { ...o, ...attrs } : o);
    pushState({
      ...schematic,
      obstacles: newObstacles,
    });
  }, [selectedObstacleId, schematic, pushState]);

  const handleFinishRoadDraft = useCallback(() => {
    if (!roadDraftPoints || roadDraftPoints.length < 2) return;
    const lineKind = getLineShapeKindForTool(activeTool);
    if (lineKind) {
      const newShape: SchematicObstacle = {
        id: newAnnotationId("obs_shape"),
        type: "obstacle",
        obstacleType: "shape",
        shapeKind: lineKind,
        x: roadDraftPoints[0].x,
        y: roadDraftPoints[0].y,
        points: roadDraftPoints,
        strokeColor: "#0f172a",
        strokeWidth: 2,
      };
      pushState({
        ...schematic,
        obstacles: [...(schematic.obstacles || []), newShape],
      });
      setRoadDraftPoints(null);
      setSelectedObstacleId(newShape.id);
      setActiveTool("select");
      return;
    }
    const isHighway = activeTool === "obstacle-road";
    const isFence = activeTool === "obstacle-fence";
    const newObs: SchematicObstacle = {
      id: `obs_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      type: "obstacle",
      obstacleType: isFence ? "fence" : isHighway ? "road" : "alley",
      x: 0,
      y: 0,
      points: roadDraftPoints,
      roadWidth: isFence ? 4 : isHighway ? 24 : 10,
      label: isFence ? "Pagar" : isHighway ? "Jalan Raya" : "Gang",
    };
    pushState({
      ...schematic,
      obstacles: [...(schematic.obstacles || []), newObs],
    });
    setRoadDraftPoints(null);
    setSelectedObstacleId(newObs.id);
    setActiveTool("select");
  }, [roadDraftPoints, activeTool, schematic, pushState]);

  // Update atribut single node terpilih
  const updateSelectedNode = (attrs: Partial<SchematicNode>) => {
    if (!singleSelectedNodeId) return;
    pushState({
      ...schematic,
      nodes: nodes.map(n => n.id === singleSelectedNodeId ? { ...n, ...attrs } : n),
    });
  };

  // Update atribut single edge terpilih
  const updateSelectedEdge = (attrs: Partial<SchematicEdge>) => {
    if (!singleSelectedEdgeId) return;
    pushState({
      ...schematic,
      edges: edges.map(e => e.id === singleSelectedEdgeId ? { ...e, ...attrs } : e),
    });
  };

  // Handler klik pada node (select node atau sambung kabel)
  const handleNodeClick = (node: SchematicNode, e: React.MouseEvent) => {
    e.stopPropagation();

    const isCableTool =
      activeTool === "kabel-sutm" ||
      activeTool === "kabel-skutr" ||
      activeTool === "kabel-existing" ||
      activeTool === "kabel-tm" ||
      activeTool === "kabel-tr" ||
      activeTool === "kabel-rencana";

    if (isCableTool) {
      if (!cableStartNodeId) {
        setCableStartNodeId(node.id);
      } else {
        if (cableStartNodeId === node.id) {
          setCableStartNodeId(null);
          return;
        }

        const startNode = nodes.find(n => n.id === cableStartNodeId);
        const distPx = startNode ? Math.hypot(node.x - startNode.x, node.y - startNode.y) : 100;
        const recommendedM = Math.max(10, Math.round(distPx * 0.5));

        const isTR = activeTool === "kabel-skutr" || activeTool === "kabel-tr";
        const isExist = activeTool === "kabel-existing";

        const newEdgeId = `edge_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        const newEdge: SchematicEdge = {
          id: newEdgeId,
          type: isExist ? "kabel-existing" : (isTR ? "kabel-tr" : "kabel-tm"),
          fromNodeId: cableStartNodeId,
          toNodeId: node.id,
          lengthM: recommendedM,
          jenisJaringan: isTR ? "SKUTR" : "SUTM",
          konduktorJenis: "AAAC/S",
          kondukturUkuran: 70,
        };

        pushState({
          ...schematic,
          edges: [...edges, newEdge],
        });
        setCableStartNodeId(null);
        setSelectedEdgeIds(new Set([newEdge.id]));
        setSelectedNodeIds(new Set());
      }
      return;
    }

    // Toggle jika shift key ditekan, sebaliknya ganti seleksi
    if (e.shiftKey) {
      const next = new Set(selectedNodeIds);
      if (next.has(node.id)) {
        next.delete(node.id);
      } else {
        next.add(node.id);
      }
      setSelectedNodeIds(next);
    } else {
      setSelectedNodeIds(new Set([node.id]));
      setSelectedEdgeIds(new Set());
    }
  };

  // Drag node start (mendukung multi-node dragging sekaligus)
  const handleNodeMouseDown = (node: SchematicNode, e: React.MouseEvent) => {
    if (activeTool !== "select") return;
    e.stopPropagation();

    let nextNodes = selectedNodeIds;
    if (!selectedNodeIds.has(node.id)) {
      if (e.shiftKey) {
        nextNodes = new Set([...selectedNodeIds, node.id]);
      } else {
        nextNodes = new Set([node.id]);
        setSelectedEdgeIds(new Set());
      }
      setSelectedNodeIds(nextNodes);
    }

    setDraggingNodeId(node.id);
    const snapshot = nodes
      .filter(n => nextNodes.has(n.id))
      .map(n => ({ id: n.id, x: n.x, y: n.y }));
    setDragStartSnapshot(snapshot);
    const coords = getCanvasCoords(e);
    setDragStartCoords(coords);
  };

  const handleGarduRotateMouseDown = (node: SchematicNode, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setRotatingGarduNodeId(node.id);
    setGarduRotateCenter({
      x: node.x + (node.offsetX || 0),
      y: node.y + (node.offsetY || 0),
    });
  };

  const handleGarduOffsetMouseDown = (node: SchematicNode, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setOffsettingGarduNodeId(node.id);
    const coords = getCanvasCoords(e);
    setOffsetDragStart({
      x: coords.x,
      y: coords.y,
      initX: node.offsetX || 0,
      initY: node.offsetY || 0,
    });
  };

  // ─── OBSTACLE HANDLERS & RENDERERS ───
  const handleObstacleClick = (obs: SchematicObstacle, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedObstacleId(obs.id);
    setSelectedNodeIds(new Set());
    setSelectedEdgeIds(new Set());
    setCableStartNodeId(null);
  };

  const handleObstacleMouseDown = (obs: SchematicObstacle, e: React.MouseEvent) => {
    if (activeTool !== "select") return;
    e.stopPropagation();
    setSelectedObstacleId(obs.id);
    setSelectedNodeIds(new Set());
    setSelectedEdgeIds(new Set());
    setCableStartNodeId(null);

    const coords = getCanvasCoords(e);
    setDraggingObstacleId(obs.id);
    setObstacleDragStartSnapshot({ ...obs });
    setObstacleDragStartCoords(coords);
  };

  const handleObstacleRotateMouseDown = (obs: SchematicObstacle, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const coords = getCanvasCoords(e);
    const curAngle = Math.atan2(coords.y - obs.y, coords.x - obs.x) * (180 / Math.PI);
    setRotatingObstacle({
      id: obs.id,
      centerX: obs.x,
      centerY: obs.y,
      initAngle: curAngle - (obs.rotationDeg || 0),
    });
  };

  const handleObstacleResizeMouseDown = (obs: SchematicObstacle, handle: string, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const coords = getCanvasCoords(e);
    setResizingObstacle({
      id: obs.id,
      handle,
      initW: obs.width || 80,
      initH: obs.height || 50,
      initX: obs.x,
      initY: obs.y,
      startMouseX: coords.x,
      startMouseY: coords.y,
    });
  };

  // Mulai geser satu titik jalur (vertex) pagar / garis / panah / jalan
  const handleVertexMouseDown = (obs: SchematicObstacle, idx: number, e: React.MouseEvent) => {
    if (activeTool !== "select") return;
    e.stopPropagation();
    e.preventDefault();
    // Simpan kondisi sebelum digeser agar Undo kembali ke posisi semula
    setPast(prev => [...prev.slice(-49), schematic]);
    setFuture([]);
    setSelectedObstacleId(obs.id);
    setDraggingVertex({ id: obs.id, idx });
  };

  const renderBuildingSvg = (obs: SchematicObstacle) => {
    const isSelected = selectedObstacleId === obs.id;
    const w = obs.width || 80;
    const h = obs.height || 50;
    const rot = obs.rotationDeg || 0;
    const baseColor = obs.color || "#ea580c";
    const colors = getRoofColors(baseColor);
    const ridgeInset = Math.min(18, w * 0.22);

    return (
      <g
        key={obs.id}
        transform={`translate(${obs.x}, ${obs.y}) rotate(${rot})`}
        onMouseDown={(e) => handleObstacleMouseDown(obs, e)}
        onClick={(e) => handleObstacleClick(obs, e)}
        className="cursor-move group select-none"
      >
        {/* Selection Glow / Bounding Box */}
        {isSelected && (
          <rect
            x={-w / 2 - 6}
            y={-h / 2 - 6}
            width={w + 12}
            height={h + 12}
            fill="none"
            stroke="#0284c7"
            strokeWidth={1.8}
            strokeDasharray="4 3"
            rx={4}
          />
        )}

        {/* Building Base Drop Shadow */}
        <rect
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          rx={3}
          fill="rgba(0,0,0,0.14)"
          transform="translate(0, 3)"
        />

        {/* 4 Facets of Hipped / Pelana Roof (Efek 3D Shading Ringan) */}
        {/* 1. Top slope (menerima cahaya terang) */}
        <polygon
          points={`${-w / 2},${-h / 2} ${w / 2},${-h / 2} ${w / 2 - ridgeInset},0 ${-w / 2 + ridgeInset},0`}
          fill={colors.top}
        />
        {/* 2. Bottom slope (bayangan / shading halus) */}
        <polygon
          points={`${-w / 2 + ridgeInset},0 ${w / 2 - ridgeInset},0 ${w / 2},${h / 2} ${-w / 2},${h / 2}`}
          fill={colors.bottom}
        />
        {/* 3. Left slope (medium) */}
        <polygon
          points={`${-w / 2},${-h / 2} ${-w / 2 + ridgeInset},0 ${-w / 2},${h / 2}`}
          fill={colors.left}
        />
        {/* 4. Right slope (medium dark) */}
        <polygon
          points={`${w / 2},${-h / 2} ${w / 2},${h / 2} ${w / 2 - ridgeInset},0`}
          fill={colors.right}
        />

        {/* Ridge Line (Garis Bubungan Tengah) */}
        <line
          x1={-w / 2 + ridgeInset}
          y1={0}
          x2={w / 2 - ridgeInset}
          y2={0}
          stroke="#ffffff"
          strokeWidth={2.5}
          strokeLinecap="round"
          opacity={0.7}
        />
        {/* Valley / Hip Lines ke Sudut-Sudut Atap */}
        <line x1={-w / 2 + ridgeInset} y1={0} x2={-w / 2} y2={-h / 2} stroke={colors.border} strokeWidth={1} opacity={0.35} />
        <line x1={-w / 2 + ridgeInset} y1={0} x2={-w / 2} y2={h / 2} stroke={colors.border} strokeWidth={1} opacity={0.35} />
        <line x1={w / 2 - ridgeInset} y1={0} x2={w / 2} y2={-h / 2} stroke={colors.border} strokeWidth={1} opacity={0.35} />
        <line x1={w / 2 - ridgeInset} y1={0} x2={w / 2} y2={h / 2} stroke={colors.border} strokeWidth={1} opacity={0.35} />

        {/* Roof Outer Eaves Border (Garis Tepi Atap) */}
        <rect
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          rx={3}
          fill="none"
          stroke={colors.border}
          strokeWidth={1.5}
        />

        {/* Label Text */}
        {obs.label && (
          <g transform="translate(0, 0)">
            <rect
              x={-(obs.label.length * 3.4 + 7)}
              y={-8}
              width={obs.label.length * 6.8 + 14}
              height={16}
              rx={3.5}
              fill="rgba(255, 255, 255, 0.92)"
              stroke="rgba(0,0,0,0.18)"
              strokeWidth={0.8}
            />
            <text
              x={0}
              y={3.5}
              textAnchor="middle"
              fontSize={9}
              fontWeight={800}
              fill="#0f172a"
              fontFamily="system-ui, -apple-system, sans-serif"
              className="select-none"
            >
              {obs.label}
            </text>
          </g>
        )}

        {/* Interactive Handles saat Ter-select */}
        {isSelected && (
          <>
            {/* Rotate Handle */}
            <g
              transform={`translate(0, ${-h / 2 - 20})`}
              onMouseDown={(e) => handleObstacleRotateMouseDown(obs, e)}
              className="cursor-grab active:cursor-grabbing"
            >
              <line x1={0} y1={0} x2={0} y2={16} stroke="#0284c7" strokeWidth={1.5} strokeDasharray="2 2" />
              <circle r={6.5} fill="#0284c7" stroke="#ffffff" strokeWidth={2} />
              <path
                d="M -3 -1 A 3 3 0 1 1 1 3"
                fill="none"
                stroke="#ffffff"
                strokeWidth={1.2}
                strokeLinecap="round"
              />
            </g>

            {/* Corner Resize Handles */}
            {/* NW */}
            <rect
              x={-w / 2 - 4}
              y={-h / 2 - 4}
              width={8}
              height={8}
              fill="#ffffff"
              stroke="#0284c7"
              strokeWidth={1.5}
              className="cursor-nwse-resize"
              onMouseDown={(e) => handleObstacleResizeMouseDown(obs, "nw", e)}
            />
            {/* NE */}
            <rect
              x={w / 2 - 4}
              y={-h / 2 - 4}
              width={8}
              height={8}
              fill="#ffffff"
              stroke="#0284c7"
              strokeWidth={1.5}
              className="cursor-nesw-resize"
              onMouseDown={(e) => handleObstacleResizeMouseDown(obs, "ne", e)}
            />
            {/* SE */}
            <rect
              x={w / 2 - 4}
              y={h / 2 - 4}
              width={8}
              height={8}
              fill="#ffffff"
              stroke="#0284c7"
              strokeWidth={1.5}
              className="cursor-nwse-resize"
              onMouseDown={(e) => handleObstacleResizeMouseDown(obs, "se", e)}
            />
            {/* SW */}
            <rect
              x={-w / 2 - 4}
              y={h / 2 - 4}
              width={8}
              height={8}
              fill="#ffffff"
              stroke="#0284c7"
              strokeWidth={1.5}
              className="cursor-nesw-resize"
              onMouseDown={(e) => handleObstacleResizeMouseDown(obs, "sw", e)}
            />
          </>
        )}
      </g>
    );
  };

  const renderRoadSvg = (obs: SchematicObstacle) => {
    const isSelected = selectedObstacleId === obs.id;
    const pts = obs.points || [];
    if (pts.length < 2) return null;
    const pathD = pts.reduce((acc, p, idx) => `${acc} ${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`, "");
    const isHighway = obs.obstacleType === "road";
    const isMapRoad = Boolean(obs.sourceId?.startsWith("map_road_"));
    const roadW = obs.roadWidth || (isMapRoad ? (isHighway ? 10 : 6) : (isHighway ? 24 : 10));

    // Titik tengah jalur jalan untuk label
    const midIdx = Math.floor((pts.length - 1) / 2);
    const pA = pts[midIdx];
    const pB = pts[midIdx + 1] || pA;
    const midX = (pA.x + pB.x) / 2;
    const midY = (pA.y + pB.y) / 2;

    const curbColor = isMapRoad ? (isHighway ? "#94a3b8" : "#cbd5e1") : (isHighway ? "#1e293b" : "#94a3b8");
    const surfaceColor = isMapRoad ? (isHighway ? "#e2e8f0" : "#f1f5f9") : (isHighway ? "#334155" : "#cbd5e1");
    const curbPad = isMapRoad ? (isHighway ? 2.2 : 1.4) : (isHighway ? 4 : 2);

    return (
      <g
        key={obs.id}
        onMouseDown={(e) => handleObstacleMouseDown(obs, e)}
        onClick={(e) => handleObstacleClick(obs, e)}
        className="cursor-pointer select-none"
      >
        {/* Selection Glow */}
        {isSelected && (
          <path
            d={pathD}
            fill="none"
            stroke="#0284c7"
            strokeWidth={roadW + 6}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.4}
          />
        )}

        {/* Outer Border / Curb */}
        <path
          d={pathD}
          fill="none"
          stroke={curbColor}
          strokeWidth={roadW + curbPad}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Road Surface */}
        <path
          d={pathD}
          fill="none"
          stroke={surfaceColor}
          strokeWidth={roadW}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Highway Center Marka Jalan Dashed Putih (hanya jika jalan cukup lebar) */}
        {isHighway && (!isMapRoad || roadW >= 10) && (
          <path
            d={pathD}
            fill="none"
            stroke="#ffffff"
            strokeWidth={isMapRoad ? 1.1 : 2.2}
            strokeDasharray={isMapRoad ? "6 5" : "9 7"}
            strokeLinecap="butt"
            strokeLinejoin="round"
            opacity={0.9}
          />
        )}

        {/* Label Badge */}
        {obs.label && (
          <g transform={`translate(${midX}, ${midY})`}>
            {isMapRoad ? (
              <text
                x={0}
                y={3}
                textAnchor="middle"
                fontSize={7.8}
                fontWeight={700}
                fill="#475569"
                stroke="#ffffff"
                strokeWidth={2.4}
                strokeLinejoin="round"
                paintOrder="stroke fill"
                fontFamily="system-ui, -apple-system, sans-serif"
                className="select-none"
              >
                {obs.label}
              </text>
            ) : (
              <>
                <rect
                  x={-(obs.label.length * 3.2 + 8)}
                  y={-8}
                  width={obs.label.length * 6.4 + 16}
                  height={16}
                  rx={4}
                  fill="rgba(255, 255, 255, 0.95)"
                  stroke="rgba(0,0,0,0.22)"
                  strokeWidth={0.8}
                />
                <text
                  x={0}
                  y={3.5}
                  textAnchor="middle"
                  fontSize={8.5}
                  fontWeight={800}
                  fill="#1e293b"
                  fontFamily="system-ui, -apple-system, sans-serif"
                  className="select-none"
                >
                  {obs.label}
                </text>
              </>
            )}
          </g>
        )}

        {/* Vertex Handles saat Ter-select (bisa digeser) */}
        {isSelected && renderVertexHandles(obs)}
      </g>
    );
  };

  // Handle titik jalur (vertex) yang bisa digeser untuk pagar, garis & panah
  const renderVertexHandles = (obs: SchematicObstacle) => {
    const pts = obs.points || [];
    return pts.map((pt, idx) => (
      <circle
        key={`vh-${idx}`}
        cx={pt.x}
        cy={pt.y}
        r={5}
        fill="#ffffff"
        stroke="#0284c7"
        strokeWidth={2}
        className="cursor-move"
        onMouseDown={(e) => handleVertexMouseDown(obs, idx, e)}
      />
    ));
  };

  // Bingkai seleksi + handle resize & rotasi untuk obstacle berbentuk kotak (kotak, elips)
  const renderBoxSelection = (obs: SchematicObstacle, w: number, h: number) => (
    <g transform={`translate(${obs.x}, ${obs.y}) rotate(${obs.rotationDeg || 0})`}>
      <rect x={-w / 2 - 6} y={-h / 2 - 6} width={w + 12} height={h + 12} fill="none" stroke="#0284c7" strokeWidth={1.8} strokeDasharray="4 3" rx={4} />
      <g
        transform={`translate(0, ${-h / 2 - 20})`}
        onMouseDown={(e) => handleObstacleRotateMouseDown(obs, e)}
        className="cursor-grab active:cursor-grabbing"
      >
        <line x1={0} y1={0} x2={0} y2={16} stroke="#0284c7" strokeWidth={1.5} strokeDasharray="2 2" />
        <circle r={6.5} fill="#0284c7" stroke="#ffffff" strokeWidth={2} />
        <path d="M -3 -1 A 3 3 0 1 1 1 3" fill="none" stroke="#ffffff" strokeWidth={1.2} strokeLinecap="round" />
      </g>
      {(["nw", "ne", "se", "sw"] as const).map((hd) => (
        <rect
          key={hd}
          x={(hd.includes("w") ? -w / 2 : w / 2) - 4}
          y={(hd.includes("n") ? -h / 2 : h / 2) - 4}
          width={8}
          height={8}
          fill="#ffffff"
          stroke="#0284c7"
          strokeWidth={1.5}
          className={hd === "nw" || hd === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}
          onMouseDown={(e) => handleObstacleResizeMouseDown(obs, hd, e)}
        />
      ))}
    </g>
  );

  const renderFenceSvg = (obs: SchematicObstacle) => {
    const isSelected = selectedObstacleId === obs.id;
    const pts = obs.points || [];
    if (pts.length < 2) return null;
    const pathD = pts.reduce((acc, p, idx) => `${acc} ${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`, "");
    const w = obs.roadWidth || 4;
    return (
      <g
        key={obs.id}
        onMouseDown={(e) => handleObstacleMouseDown(obs, e)}
        onClick={(e) => handleObstacleClick(obs, e)}
        className="cursor-pointer select-none"
      >
        {isSelected && (
          <path d={pathD} fill="none" stroke="#0284c7" strokeWidth={w + 8} strokeLinecap="round" strokeLinejoin="round" opacity={0.35} />
        )}
        <FenceSvg obs={obs} />
        {isSelected && renderVertexHandles(obs)}
      </g>
    );
  };

  const renderNoteSvg = (obs: SchematicObstacle) => {
    const isSelected = selectedObstacleId === obs.id;
    return (
      <g
        key={obs.id}
        onMouseDown={(e) => handleObstacleMouseDown(obs, e)}
        onClick={(e) => handleObstacleClick(obs, e)}
        onDoubleClick={(e) => { e.stopPropagation(); setSelectedObstacleId(obs.id); setTimeout(() => noteTextareaRef.current?.focus(), 0); }}
        className="cursor-move select-none"
      >
        <NoteSvg obs={obs} selected={isSelected} />
      </g>
    );
  };

  const renderShapeSvg = (obs: SchematicObstacle) => {
    const isSelected = selectedObstacleId === obs.id;
    const isLine = isLineShapeKind(obs.shapeKind);
    const pts = obs.points || [];
    if (isLine && pts.length < 2) return null;
    return (
      <g
        key={obs.id}
        onMouseDown={(e) => handleObstacleMouseDown(obs, e)}
        onClick={(e) => handleObstacleClick(obs, e)}
        className={isLine ? "cursor-pointer select-none" : "cursor-move select-none"}
      >
        {isSelected && isLine && (
          <path
            d={pts.reduce((acc, p, idx) => `${acc} ${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`, "")}
            fill="none"
            stroke="#0284c7"
            strokeWidth={(obs.strokeWidth || 2) + 8}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.3}
          />
        )}
        <ShapeSvg obs={obs} />
        {isSelected && (isLine ? renderVertexHandles(obs) : renderBoxSelection(obs, obs.width || 100, obs.height || 60))}
      </g>
    );
  };

  const renderRoadDraftPreview = () => {
    if (!roadDraftPoints || roadDraftPoints.length === 0) return null;
    const isHighway = activeTool === "obstacle-road";
    const isFence = activeTool === "obstacle-fence";
    const lineShapeKind = getLineShapeKindForTool(activeTool);
    const roadW = isFence ? 4 : isHighway ? 24 : 10;
    const allPts = currentHoverCoords ? [...roadDraftPoints, currentHoverCoords] : roadDraftPoints;
    const pathD = allPts.reduce((acc, p, idx) => `${acc} ${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`, "");

    if (lineShapeKind) {
      return (
        <g className="road-draft-preview pointer-events-none select-none" opacity={0.75}>
          {allPts.length >= 2 && (
            <ShapeSvg
              obs={{
                id: "draft",
                type: "obstacle",
                obstacleType: "shape",
                shapeKind: lineShapeKind,
                x: 0,
                y: 0,
                points: allPts,
                strokeColor: "#0284c7",
                strokeWidth: 2,
              }}
            />
          )}
          {roadDraftPoints.map((p, idx) => (
            <circle key={idx} cx={p.x} cy={p.y} r={4} fill="#0284c7" stroke="#ffffff" strokeWidth={1.5} />
          ))}
        </g>
      );
    }

    return (
      <g className="road-draft-preview pointer-events-none select-none">
        <path
          d={pathD}
          fill="none"
          stroke={isFence ? "#92400e" : isHighway ? "#334155" : "#cbd5e1"}
          strokeWidth={roadW}
          strokeDasharray={isFence ? "6 3" : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.7}
        />
        {isHighway && (
          <path
            d={pathD}
            fill="none"
            stroke="#ffffff"
            strokeWidth={2}
            strokeDasharray="8 6"
            opacity={0.8}
          />
        )}
        {roadDraftPoints.map((p, idx) => (
          <circle key={idx} cx={p.x} cy={p.y} r={4} fill="#0284c7" stroke="#ffffff" strokeWidth={1.5} />
        ))}
        {currentHoverCoords && (
          <circle cx={currentHoverCoords.x} cy={currentHoverCoords.y} r={5} fill="#ef4444" stroke="#ffffff" strokeWidth={2} />
        )}
      </g>
    );
  };

  // Mouse move on canvas (drag nodes/obstacles, panning, atau rubberband selection)
  const handleMouseMove = (e: React.MouseEvent) => {
    const coords = getCanvasCoords(e);
    setCurrentHoverCoords(coords);

    // Page boundary dragging
    if (draggingPageNumber !== null && pageDragStart) {
      const dx = Math.round(coords.x - pageDragStart.mouseX);
      const dy = Math.round(coords.y - pageDragStart.mouseY);
      const currentFrames =
        schematic.surveyForm?.manualPageFrames ||
        pagination.pages.map((p) => ({
          id: p.id,
          pageIndex: p.pageIndex,
          x: p.x,
          y: p.y,
          width: p.width,
          height: p.height,
          nodeIds: p.nodeIds,
          referenceNodeIds: p.referenceNodeIds,
          edgeIds: p.edgeIds,
          obstacleIds: p.obstacleIds,
        }));

      const updatedFrames = currentFrames.map((f: PageBoundary) => {
        if (f.pageIndex === draggingPageNumber) {
          return {
            ...f,
            x: pageDragStart.initialX + dx,
            y: pageDragStart.initialY + dy,
          };
        }
        return f;
      });

      onChange({
        ...schematic,
        surveyForm: {
          ...schematic.surveyForm,
          manualPageFrames: updatedFrames,
        } as any,
      });
      return;
    }

    // Geser titik jalur (vertex)
    if (draggingVertex) {
      const nx = Math.round(coords.x);
      const ny = Math.round(coords.y);
      onChange({
        ...schematic,
        obstacles: (schematic.obstacles || []).map(o => {
          if (o.id !== draggingVertex.id || !o.points) return o;
          const pts = o.points.map((p, i) => (i === draggingVertex.idx ? { x: nx, y: ny } : p));
          return { ...o, points: pts };
        }),
      });
      return;
    }

    // Obstacle resizing
    if (resizingObstacle) {
      const rawDx = coords.x - resizingObstacle.startMouseX;
      const rawDy = coords.y - resizingObstacle.startMouseY;
      const obs = obstacles.find(o => o.id === resizingObstacle.id);
      if (obs) {
        const rad = ((obs.rotationDeg || 0) * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const localDx = rawDx * cos + rawDy * sin;
        const localDy = -rawDx * sin + rawDy * cos;

        let newW = resizingObstacle.initW;
        let newH = resizingObstacle.initH;

        if (resizingObstacle.handle.includes("e")) newW = Math.max(30, Math.round(resizingObstacle.initW + localDx * 2));
        if (resizingObstacle.handle.includes("w")) newW = Math.max(30, Math.round(resizingObstacle.initW - localDx * 2));
        if (resizingObstacle.handle.includes("s")) newH = Math.max(20, Math.round(resizingObstacle.initH + localDy * 2));
        if (resizingObstacle.handle.includes("n")) newH = Math.max(20, Math.round(resizingObstacle.initH - localDy * 2));

        onChange({
          ...schematic,
          obstacles: (schematic.obstacles || []).map(o => o.id === obs.id ? { ...o, width: newW, height: newH } : o),
        });
      }
      return;
    }

    // Obstacle rotating
    if (rotatingObstacle) {
      const curAngle = Math.atan2(coords.y - rotatingObstacle.centerY, coords.x - rotatingObstacle.centerX) * (180 / Math.PI);
      let deg = Math.round(curAngle - rotatingObstacle.initAngle);
      deg = ((deg % 360) + 360) % 360;
      const step = e.shiftKey ? 1 : 5;
      const snapped = Math.round(deg / step) * step;
      onChange({
        ...schematic,
        obstacles: (schematic.obstacles || []).map(o => o.id === rotatingObstacle.id ? { ...o, rotationDeg: snapped } : o),
      });
      return;
    }

    // Obstacle dragging
    if (draggingObstacleId && obstacleDragStartSnapshot && obstacleDragStartCoords) {
      const rawDx = coords.x - obstacleDragStartCoords.x;
      const rawDy = coords.y - obstacleDragStartCoords.y;
      const bypass = e.altKey || (e.shiftKey && !e.ctrlKey);
      const dx = bypass ? rawDx : snap(rawDx);
      const dy = bypass ? rawDy : snap(rawDy);

      onChange({
        ...schematic,
        obstacles: (schematic.obstacles || []).map(o => {
          if (o.id !== draggingObstacleId) return o;
          if (isBoxObstacle(o)) {
            return {
              ...o,
              x: Math.round(obstacleDragStartSnapshot.x + dx),
              y: Math.round(obstacleDragStartSnapshot.y + dy),
            };
          } else {
            const origPts = obstacleDragStartSnapshot.points || [];
            return {
              ...o,
              points: origPts.map(p => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) })),
            };
          }
        }),
      });
      return;
    }

    // Gardu on-canvas rotation dragging
    if (rotatingGarduNodeId && garduRotateCenter) {
      const dx = coords.x - garduRotateCenter.x;
      const dy = coords.y - garduRotateCenter.y;
      const rawAngle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
      const step = e.shiftKey ? 1 : 5;
      const snapped = Math.round(((rawAngle % 360) + 360) % 360 / step) * step % 360;
      onChange({
        ...schematic,
        nodes: nodes.map(n => n.id === rotatingGarduNodeId ? { ...n, rotationDeg: snapped } : n),
      });
      return;
    }

    // Gardu on-canvas offset dragging
    if (offsettingGarduNodeId && offsetDragStart) {
      const bypass = e.altKey || (e.shiftKey && !e.ctrlKey);
      const dx = bypass ? (coords.x - offsetDragStart.x) : snap(coords.x - offsetDragStart.x);
      const dy = bypass ? (coords.y - offsetDragStart.y) : snap(coords.y - offsetDragStart.y);
      onChange({
        ...schematic,
        nodes: nodes.map(n => n.id === offsettingGarduNodeId ? {
          ...n,
          offsetX: Math.round(offsetDragStart.initX + dx),
          offsetY: Math.round(offsetDragStart.initY + dy),
        } : n),
      });
      return;
    }

    // Multi-node dragging dengan Smart Alignment Guides & Finer Snap
    if (draggingNodeId && dragStartSnapshot && dragStartCoords) {
      const rawDx = coords.x - dragStartCoords.x;
      const rawDy = coords.y - dragStartCoords.y;
      const bypassSnap = e.altKey || (e.shiftKey && !e.ctrlKey);

      const primaryOrig = dragStartSnapshot.find(s => s.id === draggingNodeId) || dragStartSnapshot[0];
      const targetX = primaryOrig.x + rawDx;
      const targetY = primaryOrig.y + rawDy;

      let finalX = targetX;
      let finalY = targetY;
      const newGuides: SmartGuide[] = [];

      if (bypassSnap) {
        // Bebas total sub-pixel saat menahan Alt / Shift
        finalX = targetX;
        finalY = targetY;
      } else {
        let snappedByRoad = false;
        let snappedByGuideX = false;
        let snappedByGuideY = false;

        if (smartGuides) {
          // 1. Cek snapping ke garis jalan / gang (Obstacle road & alley)
          if (schematic.obstacles && showObstacles) {
            let closestRoadDist = Infinity;
            let closestRoadSnap: {
              projX: number;
              projY: number;
              p1: { x: number; y: number };
              p2: { x: number; y: number };
              name: string;
            } | null = null;
            const roadThreshold = Math.max(8, 14 / zoom);

            for (const obs of schematic.obstacles) {
              if ((obs.obstacleType === "road" || obs.obstacleType === "alley") && obs.points && obs.points.length >= 2) {
                for (let i = 0; i < obs.points.length - 1; i++) {
                  const p1 = obs.points[i];
                  const p2 = obs.points[i + 1];
                  const segDx = p2.x - p1.x;
                  const segDy = p2.y - p1.y;
                  const lenSq = segDx * segDx + segDy * segDy;
                  if (lenSq > 0) {
                    let t = ((targetX - p1.x) * segDx + (targetY - p1.y) * segDy) / lenSq;
                    t = Math.max(0, Math.min(1, t));
                    const projX = p1.x + t * segDx;
                    const projY = p1.y + t * segDy;
                    const dist = Math.hypot(targetX - projX, targetY - projY);
                    if (dist <= roadThreshold && dist < closestRoadDist) {
                      closestRoadDist = dist;
                      closestRoadSnap = {
                        projX: Math.round(projX),
                        projY: Math.round(projY),
                        p1,
                        p2,
                        name: obs.label || (obs.obstacleType === "road" ? "Jalan" : "Gang"),
                      };
                    }
                  }
                }
              }
            }

            if (closestRoadSnap) {
              finalX = closestRoadSnap.projX;
              finalY = closestRoadSnap.projY;
              snappedByRoad = true;
              newGuides.push({
                id: "road-align",
                type: "road",
                roadSegment: {
                  x1: closestRoadSnap.p1.x,
                  y1: closestRoadSnap.p1.y,
                  x2: closestRoadSnap.p2.x,
                  y2: closestRoadSnap.p2.y,
                },
                projX: closestRoadSnap.projX,
                projY: closestRoadSnap.projY,
                roadName: closestRoadSnap.name,
              });
            }
          }

          // 2. Cek snapping sejajar X dan Y dengan node lain di canvas
          if (!snappedByRoad) {
            const staticNodes = nodes.filter(n => !dragStartSnapshot.some(s => s.id === n.id));
            const alignThreshold = Math.max(5, 8 / zoom);

            // Vertikal (X sama)
            let closestXDiff = Infinity;
            let closestRefX: SchematicNode | null = null;
            for (const n of staticNodes) {
              const diff = Math.abs(n.x - targetX);
              if (diff <= alignThreshold && diff < closestXDiff) {
                closestXDiff = diff;
                closestRefX = n;
              }
            }
            if (closestRefX) {
              finalX = closestRefX.x;
              snappedByGuideX = true;
              const minY = Math.min(closestRefX.y, targetY) - 50;
              const maxY = Math.max(closestRefX.y, targetY) + 50;
              newGuides.push({
                id: `guide-x-${closestRefX.id}`,
                type: "x",
                x: closestRefX.x,
                y1: minY,
                y2: maxY,
                refY1: closestRefX.y,
                refY2: targetY,
                dist: Math.round(Math.abs(closestRefX.y - targetY)),
              });
            }

            // Horizontal (Y sama)
            let closestYDiff = Infinity;
            let closestRefY: SchematicNode | null = null;
            for (const n of staticNodes) {
              const diff = Math.abs(n.y - targetY);
              if (diff <= alignThreshold && diff < closestYDiff) {
                closestYDiff = diff;
                closestRefY = n;
              }
            }
            if (closestRefY) {
              finalY = closestRefY.y;
              snappedByGuideY = true;
              const minX = Math.min(closestRefY.x, targetX) - 50;
              const maxX = Math.max(closestRefY.x, targetX) + 50;
              newGuides.push({
                id: `guide-y-${closestRefY.id}`,
                type: "y",
                y: closestRefY.y,
                x1: minX,
                x2: maxX,
                refX1: closestRefY.x,
                refX2: targetX,
                dist: Math.round(Math.abs(closestRefY.x - targetX)),
              });
            }
          }
        }

        // 3. Fallback ke grid snap jika belum disnap oleh smart guide
        if (!snappedByRoad) {
          if (!snappedByGuideX) {
            finalX = snapGrid ? Math.round(targetX / gridSize) * gridSize : Math.round(targetX);
          }
          if (!snappedByGuideY) {
            finalY = snapGrid ? Math.round(targetY / gridSize) * gridSize : Math.round(targetY);
          }
        }
      }

      setActiveGuides(newGuides);

      const dx = finalX - primaryOrig.x;
      const dy = finalY - primaryOrig.y;

      onChange({
        ...schematic,
        nodes: nodes.map(n => {
          const orig = dragStartSnapshot.find(s => s.id === n.id);
          return orig ? { ...n, x: orig.x + dx, y: orig.y + dy } : n;
        }),
      });
      return;
    }

    if (isPanning) {
      setPan({
        x: e.clientX - panStart.x,
        y: e.clientY - panStart.y,
      });
      return;
    }

    // Active Selection drawing preview
    if (selectionShape) {
      if (selectionShape.type === "rect") {
        setSelectionShape({ ...selectionShape, currentX: coords.x, currentY: coords.y });
      } else if (selectionShape.type === "circle") {
        setSelectionShape({ ...selectionShape, currentX: coords.x, currentY: coords.y });
      } else if (selectionShape.type === "lasso") {
        const last = selectionShape.points[selectionShape.points.length - 1];
        if (Math.hypot(coords.x - last.x, coords.y - last.y) > 4) {
          setSelectionShape({ ...selectionShape, points: [...selectionShape.points, coords] });
        }
      } else if (selectionShape.type === "polygon") {
        setSelectionShape({ ...selectionShape, currentPoint: coords });
      }
    }
  };

  // Drag end: commit history jika node berpindah atau seleksi selesai
  const handleMouseUp = () => {
    setActiveGuides([]);
    if (draggingVertex) {
      setDraggingVertex(null);
    }
    if (resizingObstacle) {
      pushState(schematic);
      setResizingObstacle(null);
    }
    if (rotatingObstacle) {
      pushState(schematic);
      setRotatingObstacle(null);
    }
    if (draggingPageNumber !== null) {
      pushState(schematic);
      setDraggingPageNumber(null);
      setPageDragStart(null);
    }
    if (draggingObstacleId) {
      pushState(schematic);
      setDraggingObstacleId(null);
      setObstacleDragStartSnapshot(null);
      setObstacleDragStartCoords(null);
    }

    if (rotatingGarduNodeId) {
      pushState(schematic);
      setRotatingGarduNodeId(null);
      setGarduRotateCenter(null);
    }
    if (offsettingGarduNodeId) {
      pushState(schematic);
      setOffsettingGarduNodeId(null);
      setOffsetDragStart(null);
    }

    // Multi-node drag commit
    if (draggingNodeId && dragStartSnapshot) {
      let hasMoved = false;
      for (const snapNode of dragStartSnapshot) {
        const current = nodes.find(n => n.id === snapNode.id);
        if (current && (current.x !== snapNode.x || current.y !== snapNode.y)) {
          hasMoved = true;
          break;
        }
      }

      if (hasMoved) {
        const prevNodes = nodes.map(n => {
          const snapNode = dragStartSnapshot.find(s => s.id === n.id);
          return snapNode ? { ...n, x: snapNode.x, y: snapNode.y } : n;
        });
        setPast(prev => [...prev.slice(-49), { ...schematic, nodes: prevNodes }]);
        setFuture([]);
      }
    }

    setDraggingNodeId(null);
    setDragStartSnapshot(null);
    setDragStartCoords(null);
    setIsPanning(false);

    // Evaluasi seleksi Rectangle, Circle, atau Lasso saat mouse up
    if (selectionShape) {
      if (selectionShape.type === "rect") {
        const minX = Math.min(selectionShape.startX, selectionShape.currentX);
        const maxX = Math.max(selectionShape.startX, selectionShape.currentX);
        const minY = Math.min(selectionShape.startY, selectionShape.currentY);
        const maxY = Math.max(selectionShape.startY, selectionShape.currentY);

        if (Math.abs(maxX - minX) > 4 || Math.abs(maxY - minY) > 4) {
          const hitNodes = nodes.filter(n => isPointInRect(n, minX, maxX, minY, maxY)).map(n => n.id);
          const hitEdges = edges.filter(e => {
            const fn = nodes.find(n => n.id === e.fromNodeId);
            const tn = nodes.find(n => n.id === e.toNodeId);
            return fn && tn && isLineInRect(fn, tn, minX, maxX, minY, maxY);
          }).map(e => e.id);

          setSelectedNodeIds(new Set(hitNodes));
          setSelectedEdgeIds(new Set(hitEdges));
          hasSelectedJustFinishedRef.current = true;
        }
        setSelectionShape(null);
      } else if (selectionShape.type === "circle") {
        const r = Math.hypot(selectionShape.currentX - selectionShape.cx, selectionShape.currentY - selectionShape.cy);
        if (r > 4) {
          const hitNodes = nodes.filter(n => isPointInCircle(n, selectionShape.cx, selectionShape.cy, r)).map(n => n.id);
          const hitEdges = edges.filter(e => {
            const fn = nodes.find(n => n.id === e.fromNodeId);
            const tn = nodes.find(n => n.id === e.toNodeId);
            return fn && tn && isLineInCircle(fn, tn, selectionShape.cx, selectionShape.cy, r);
          }).map(e => e.id);

          setSelectedNodeIds(new Set(hitNodes));
          setSelectedEdgeIds(new Set(hitEdges));
          hasSelectedJustFinishedRef.current = true;
        }
        setSelectionShape(null);
      } else if (selectionShape.type === "lasso") {
        if (selectionShape.points.length >= 3) {
          const hitNodes = nodes.filter(n => pointInPolygon(n, selectionShape.points)).map(n => n.id);
          const hitEdges = edges.filter(e => {
            const fn = nodes.find(n => n.id === e.fromNodeId);
            const tn = nodes.find(n => n.id === e.toNodeId);
            return fn && tn && isLineInPolygon(fn, tn, selectionShape.points);
          }).map(e => e.id);

          setSelectedNodeIds(new Set(hitNodes));
          setSelectedEdgeIds(new Set(hitEdges));
          hasSelectedJustFinishedRef.current = true;
        }
        setSelectionShape(null);
      }
    }
  };

  // Dynamic canvas cursor
  const canvasCursorClass = useMemo(() => {
    if (isSpacePressed || activeTool === "hand") {
      return isPanning ? "cursor-grabbing" : "cursor-grab";
    }
    if (activeTool === "select") return "cursor-default";
    if (
      activeTool === "select-rect" ||
      activeTool === "select-polygon" ||
      activeTool === "select-lasso" ||
      activeTool === "select-circle"
    ) {
      return "cursor-crosshair";
    }
    return "cursor-crosshair";
  }, [isSpacePressed, activeTool, isPanning]);

  // Mouse down pada canvas untuk memulai shape seleksi atau panning
  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if (e.button === 1 || e.altKey || isSpacePressedRef.current || activeTool === "hand") {
      setIsPanning(true);
      setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
      return;
    }

    const coords = getCanvasCoords(e);

    if (activeTool === "select-rect") {
      setSelectionShape({
        type: "rect",
        startX: coords.x,
        startY: coords.y,
        currentX: coords.x,
        currentY: coords.y,
      });
    } else if (activeTool === "select-circle") {
      setSelectionShape({
        type: "circle",
        cx: coords.x,
        cy: coords.y,
        currentX: coords.x,
        currentY: coords.y,
      });
    } else if (activeTool === "select-lasso") {
      setSelectionShape({
        type: "lasso",
        points: [coords],
      });
    }
  };

  // Handler klik pada kanvas (tambah node, clear selection, atau polygon vertex)
  const handleCanvasClick = (e: React.MouseEvent) => {
    if (isPanning || activeTool === "hand") return;

    // Abaikan klik jika baru saja menyelesaikan drag seleksi (lasso/rect/circle)
    if (hasSelectedJustFinishedRef.current) {
      hasSelectedJustFinishedRef.current = false;
      return;
    }

    const coords = getCanvasCoords(e);
    const snappedX = snap(coords.x);
    const snappedY = snap(coords.y);

    // Mode Polygon: klik tiap sudut, klik dekat titik awal untuk menutup
    if (activeTool === "select-polygon") {
      if (!selectionShape || selectionShape.type !== "polygon") {
        setSelectionShape({
          type: "polygon",
          points: [coords],
          currentPoint: coords,
        });
      } else {
        const first = selectionShape.points[0];
        const dist = Math.hypot(coords.x - first.x, coords.y - first.y);
        if (dist < 15 && selectionShape.points.length >= 3) {
          completePolygonSelection(selectionShape.points);
        } else {
          setSelectionShape({
            type: "polygon",
            points: [...selectionShape.points, coords],
            currentPoint: coords,
          });
        }
      }
      return;
    }

    // Jika mode select pointer / tool seleksi lainnya diklik tanpa drag, bersihkan seleksi
    if (activeTool === "select" || activeTool === "select-rect" || activeTool === "select-circle" || activeTool === "select-lasso") {
      setSelectedNodeIds(new Set());
      setSelectedEdgeIds(new Set());
      setSelectedObstacleId(null);
      setCableStartNodeId(null);
      return;
    }

    // ─── OBSTACLE CREATION (MURNI VISUAL / KONTEKS LINGKUNGAN) ───
    // 1. Simbol Bangunan / Atap
    if (activeTool === "obstacle-building") {
      const idx = obstacles.filter(o => o.obstacleType === "building").length + 1;
      const newObs: SchematicObstacle = {
        id: `obs_bld_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        type: "obstacle",
        obstacleType: "building",
        x: snappedX,
        y: snappedY,
        width: 80,
        height: 50,
        rotationDeg: 0,
        label: `Bangunan ${idx}`,
        color: "#ea580c",
      };
      pushState({
        ...schematic,
        obstacles: [...(schematic.obstacles || []), newObs],
      });
      setSelectedObstacleId(newObs.id);
      setSelectedNodeIds(new Set());
      setSelectedEdgeIds(new Set());
      setActiveTool("select");
      return;
    }

    // 1b. Box Catatan Teks Bebas
    if (activeTool === "obstacle-note") {
      const newNote: SchematicObstacle = {
        id: `obs_note_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        type: "obstacle",
        obstacleType: "note",
        x: snappedX,
        y: snappedY,
        width: 120,
        height: 60,
        text: "Catatan...",
        color: "#fde047",
      };
      pushState({
        ...schematic,
        obstacles: [...(schematic.obstacles || []), newNote],
      });
      setSelectedObstacleId(newNote.id);
      setSelectedNodeIds(new Set());
      setSelectedEdgeIds(new Set());
      setActiveTool("select");
      return;
    }

    // 1c. Simbol Kotak & Elips (gaya Draw.io)
    if (activeTool === "shape-rect" || activeTool === "shape-ellipse") {
      const newShape: SchematicObstacle = {
        id: newAnnotationId("obs_shape"),
        type: "obstacle",
        obstacleType: "shape",
        shapeKind: activeTool === "shape-rect" ? "rect" : "ellipse",
        x: snappedX,
        y: snappedY,
        width: 100,
        height: 60,
        rotationDeg: 0,
        strokeColor: "#0f172a",
        strokeWidth: 2,
        fillColor: "none",
      };
      pushState({
        ...schematic,
        obstacles: [...(schematic.obstacles || []), newShape],
      });
      setSelectedObstacleId(newShape.id);
      setSelectedNodeIds(new Set());
      setSelectedEdgeIds(new Set());
      setActiveTool("select");
      return;
    }

    // 2. Simbol Jalan Raya, Gang, Pagar, Garis & Panah (Multi-titik)
    if (isPolylineDrawTool(activeTool)) {
      const lineKind = getLineShapeKindForTool(activeTool);
      if (!roadDraftPoints || roadDraftPoints.length === 0) {
        setRoadDraftPoints([{ x: snappedX, y: snappedY }]);
      } else {
        const last = roadDraftPoints[roadDraftPoints.length - 1];
        if (Math.hypot(snappedX - last.x, snappedY - last.y) > 8) {
          const nextPts = [...roadDraftPoints, { x: snappedX, y: snappedY }];
          // Garis/panah: klik kedua langsung selesai (tahan Shift untuk menambah titik belok)
          if (lineKind && !e.shiftKey) {
            const newShape: SchematicObstacle = {
              id: newAnnotationId("obs_shape"),
              type: "obstacle",
              obstacleType: "shape",
              shapeKind: lineKind,
              x: nextPts[0].x,
              y: nextPts[0].y,
              points: nextPts,
              strokeColor: "#0f172a",
              strokeWidth: 2,
            };
            pushState({
              ...schematic,
              obstacles: [...(schematic.obstacles || []), newShape],
            });
            setRoadDraftPoints(null);
            setSelectedObstacleId(newShape.id);
            setActiveTool("select");
            return;
          }
          setRoadDraftPoints(nextPts);
        }
      }
      return;
    }

    // Jika tool kabel, klik kanvas kosong membatalkan penarikan kabel
    const isCableTool =
      activeTool === "kabel-sutm" ||
      activeTool === "kabel-skutr" ||
      activeTool === "kabel-existing" ||
      activeTool === "kabel-tm" ||
      activeTool === "kabel-tr" ||
      activeTool === "kabel-rencana";

    if (isCableTool) {
      setCableStartNodeId(null);
      return;
    }

    // Tambah node baru
    const newNodeId = `node_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    let newNode: SchematicNode;

    if (activeTool === "tiang-tm" || activeTool === "tiang-rencana") {
      const idx = nodes.filter(n => n.type === "tiang-tm" || n.type === "tiang-rencana").length + 1;
      newNode = {
        id: newNodeId,
        type: "tiang-tm",
        kategori: "TM",
        x: snappedX,
        y: snappedY,
        label: `T.${idx}`,
        materialTiang: "Beton",
        tinggiTiang: 12,
        kekuatanTiang: 200,
        posisiTiang: "Tumpu",
        konstruksi: "C1",
      };
    } else if (activeTool === "tiang-baja") {
      const idx = nodes.filter(n => n.materialTiang === "Baja").length + 1;
      newNode = {
        id: newNodeId,
        type: "tiang-tm",
        kategori: "TM",
        x: snappedX,
        y: snappedY,
        label: `TB.${idx}`,
        materialTiang: "Baja",
        tinggiTiang: 12,
        kekuatanTiang: 200,
        posisiTiang: "Tumpu",
        konstruksi: "C1",
      };
    } else if (activeTool === "tiang-existing") {
      const idx = nodes.filter(n => n.type === "tiang-existing").length + 1;
      newNode = {
        id: newNodeId,
        type: "tiang-existing",
        x: snappedX,
        y: snappedY,
        label: `E.${idx}`,
        materialTiang: "Beton",
        tinggiTiang: 12,
        kekuatanTiang: 200,
        posisiTiang: "Tumpu",
      };
    } else if (activeTool === "gardu-portal" || activeTool === "gardu") {
      newNode = {
        id: newNodeId,
        type: "gardu",
        x: snappedX,
        y: snappedY,
        label: "Gardu Portal 100kVA",
        garduJenis: "Portal",
        trafoKva: 100,
        fasa: "3 phs",
      };
    } else if (activeTool === "gardu-cantol") {
      newNode = {
        id: newNodeId,
        type: "gardu",
        x: snappedX,
        y: snappedY,
        label: "Gardu Cantol 100kVA",
        garduJenis: "Cantol",
        trafoKva: 100,
        fasa: "3 phs",
      };
    } else if (activeTool === "treck-schoor") {
      newNode = {
        id: newNodeId,
        type: "treck-schoor",
        x: snappedX,
        y: snappedY,
        label: "Treck Schoor",
        schoor: { jenis: "Treck", tipe: "Standar", rotation: 0 },
      };
    } else if (activeTool === "druck-schoor") {
      newNode = {
        id: newNodeId,
        type: "druck-schoor",
        x: snappedX,
        y: snappedY,
        label: "Druck Schoor",
        schoor: { jenis: "Druck", rotation: 0 },
      };
    } else if (activeTool === "kontramast") {
      newNode = {
        id: newNodeId,
        type: "kontramast",
        x: snappedX,
        y: snappedY,
        label: "KM-01",
        kontramastTipe: "Standar",
        schoor: { jenis: "Kontramast", rotation: 0 },
      };
    } else if (activeTool === "box-app") {
      newNode = {
        id: newNodeId,
        type: "box-app",
        x: snappedX,
        y: snappedY,
        label: "APP 197kVA",
        boxKva: 197,
      };
    } else {
      return;
    }

    pushState({
      ...schematic,
      nodes: [...nodes, newNode],
    });
    setSelectedNodeIds(new Set([newNodeId]));
    setSelectedEdgeIds(new Set());
  };

  // Handler klik ganda pada canvas untuk menyelesaikan polygon
  const handleCanvasDoubleClick = (e: React.MouseEvent) => {
    if (roadDraftPoints && roadDraftPoints.length >= 2 && isPolylineDrawTool(activeTool)) {
      e.stopPropagation();
      handleFinishRoadDraft();
      return;
    }
    if (activeTool === "select-polygon" && selectionShape?.type === "polygon") {
      e.stopPropagation();
      completePolygonSelection(selectionShape.points);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-white select-none">
      {/* ─── Toolbar Atas Kanvas ─── */}
      {!isPrinting && (
        <div className="bg-slate-900 border-b border-slate-800 p-2 flex items-center justify-between gap-2 z-10 flex-wrap">
          {/* Tool Palette */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* ── Group Tool Seleksi Multi (ArcGIS style) ── */}
            <div className="flex items-center bg-slate-800/90 rounded-lg p-0.5 border border-slate-700">
              <button
                onClick={() => { setActiveTool("select"); setCableStartNodeId(null); setSelectionShape(null); }}
                className={`px-2 py-1 rounded text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                  activeTool === "select" ? "bg-blue-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
                title="Pilih & Pindah Simbol (Klik & Geser)"
              >
                <span>👆</span>
                <span className="hidden xl:inline">Pilih</span>
              </button>

              <button
                onClick={() => { setActiveTool("hand"); setCableStartNodeId(null); setSelectionShape(null); }}
                className={`px-2 py-1 rounded text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                  activeTool === "hand" ? "bg-amber-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
                title="Hand Tool: Geser / Pan Kanvas (Bisa juga tahan Space + drag, atau drag tombol tengah mouse)"
              >
                <span>✋</span>
                <span className="hidden xl:inline">Hand</span>
              </button>

              <button
                onClick={() => { setActiveTool("select-rect"); setCableStartNodeId(null); setSelectionShape(null); }}
                className={`px-2 py-1 rounded text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                  activeTool === "select-rect" ? "bg-cyan-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
                title="Rectangle Select: Klik & drag membentuk kotak seleksi"
              >
                <span>⬚</span>
                <span className="hidden xl:inline">Kotak</span>
              </button>

              <button
                onClick={() => { setActiveTool("select-polygon"); setCableStartNodeId(null); setSelectionShape(null); }}
                className={`px-2 py-1 rounded text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                  activeTool === "select-polygon" ? "bg-cyan-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
                title="Polygon Select: Klik beberapa titik, klik ganda atau Enter untuk menutup"
              >
                <span>⬡</span>
                <span className="hidden xl:inline">Poligon</span>
              </button>

              <button
                onClick={() => { setActiveTool("select-lasso"); setCableStartNodeId(null); setSelectionShape(null); }}
                className={`px-2 py-1 rounded text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                  activeTool === "select-lasso" ? "bg-cyan-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
                title="Lasso Select: Klik tahan dan gerakkan bebas (freehand)"
              >
                <span>➰</span>
                <span className="hidden xl:inline">Lasso</span>
              </button>

              <button
                onClick={() => { setActiveTool("select-circle"); setCableStartNodeId(null); setSelectionShape(null); }}
                className={`px-2 py-1 rounded text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                  activeTool === "select-circle" ? "bg-cyan-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
                title="Circle Select: Klik titik pusat dan drag untuk radius lingkaran"
              >
                <span>◯</span>
                <span className="hidden xl:inline">Lingkaran</span>
              </button>
            </div>

            {/* Tombol Select All & Clear */}
            <div className="flex items-center gap-1">
              <button
                onClick={handleSelectAll}
                className="px-2 py-1 rounded text-xs font-bold bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 border border-slate-700 transition cursor-pointer"
                title="Pilih Semua Item (Ctrl+A)"
              >
                Semua
              </button>
              {totalSelectedCount > 0 && (
                <button
                  onClick={handleClearSelection}
                  className="px-2 py-1 rounded text-xs font-bold bg-slate-800 text-amber-400 hover:text-amber-300 hover:bg-slate-700 border border-slate-700 transition cursor-pointer"
                  title="Batal Seleksi (Esc)"
                >
                  Batal
                </button>
              )}
            </div>

            <div className="h-5 w-px bg-slate-700 mx-1" />

            {/* Simbol Tiang Beton (Putih Lingkaran Hijau - Skema Baru SPARK) */}
            <button
              onClick={() => setActiveTool("tiang-tm")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "tiang-tm"
                  ? "bg-emerald-800 text-white shadow-sm ring-2 ring-emerald-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Tiang Beton (Lingkaran Putih Border Hijau)"
            >
              <div className="w-3.5 h-3.5 rounded-full bg-white border-2 border-[#16a34a]" />
              <span>Tiang Beton</span>
            </button>

            {/* Simbol Tiang Baja (Putih Lingkaran Abu-abu - Skema Baru SPARK) */}
            <button
              onClick={() => setActiveTool("tiang-baja")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "tiang-baja"
                  ? "bg-slate-700 text-white shadow-sm ring-2 ring-slate-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Tiang Baja (Lingkaran Putih Border Abu-abu)"
            >
              <div className="w-3.5 h-3.5 rounded-full bg-white border-2 border-[#9ca3af]" />
              <span>Tiang Baja</span>
            </button>

            {/* Simbol Tiang Exist (Hitam solid border hijau) */}
            <button
              onClick={() => setActiveTool("tiang-existing")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "tiang-existing"
                  ? "bg-slate-700 text-white border border-slate-500 shadow-sm"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Tiang Existing (Hitam Border Hijau)"
            >
              <div className="w-3.5 h-3.5 rounded-full bg-black border-2 border-[#16a34a]" />
              <span>Tiang Exist</span>
            </button>

            <div className="h-5 w-px bg-slate-700 mx-1" />

            {/* Gardu Portal (2 Tiang + Trafo Segitiga Ungu) */}
            <button
              onClick={() => setActiveTool("gardu-portal")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "gardu-portal"
                  ? "bg-purple-700 text-white shadow-sm ring-2 ring-purple-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Gardu Portal (2 Tiang Trafo Ungu - Persis SparkMap.tsx)"
            >
              <div className="w-4 h-4 flex items-center justify-center">
                <svg width="14" height="14" viewBox="-14 -20 28 28">
                  <circle cx="-6" cy="0" r="4" fill="white" stroke="#000" strokeWidth="1.5" />
                  <circle cx="6" cy="0" r="4" fill="white" stroke="#000" strokeWidth="1.5" />
                  <polygon points="0,-16 10,-4 -10,-4" fill={SPARK_ASSET_COLORS.GARDU.fill} stroke={SPARK_ASSET_COLORS.GARDU.stroke} strokeWidth="2" strokeLinejoin="round" />
                </svg>
              </div>
              <span>Gardu Portal</span>
            </button>

            {/* Gardu Cantol (1 Tiang + Trafo Segitiga Ungu) */}
            <button
              onClick={() => setActiveTool("gardu-cantol")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "gardu-cantol"
                  ? "bg-purple-700 text-white shadow-sm ring-2 ring-purple-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Gardu Cantol (1 Tiang Trafo Ungu)"
            >
              <div className="w-4 h-4 flex items-center justify-center">
                <svg width="12" height="14" viewBox="-10 -20 20 28">
                  <circle cx="0" cy="0" r="4" fill="white" stroke="#000" strokeWidth="1.5" />
                  <polygon points="0,-16 7,-4 -7,-4" fill={SPARK_ASSET_COLORS.GARDU.fill} stroke={SPARK_ASSET_COLORS.GARDU.stroke} strokeWidth="2" strokeLinejoin="round" />
                </svg>
              </div>
              <span>Gardu Cantol</span>
            </button>

            <div className="h-5 w-px bg-slate-700 mx-1" />

            {/* Treckschoor Standar */}
            <button
              onClick={() => setActiveTool("treck-schoor")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "treck-schoor"
                  ? "bg-red-700 text-white shadow-sm ring-2 ring-red-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Treckschoor (Panah Merah Tarik Keluar - svgUtils.ts)"
            >
              <div className="w-3.5 h-3.5 flex items-center justify-center">
                <svg width="12" height="12" viewBox="-25 -25 50 50">
                  <line x1="0" y1="6" x2="0" y2="-20" stroke={SPARK_ASSET_COLORS.SCHOOR.treck} strokeWidth="3.5" strokeLinecap="round" />
                  <polygon points="-5,-12 0,-20 5,-12" fill={SPARK_ASSET_COLORS.SCHOOR.treck} />
                </svg>
              </div>
              <span>Treck</span>
            </button>

            {/* Drukschoor */}
            <button
              onClick={() => setActiveTool("druck-schoor")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "druck-schoor"
                  ? "bg-blue-700 text-white shadow-sm ring-2 ring-blue-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Drukschoor (Panah Biru Dorong ke Dalam - svgUtils.ts)"
            >
              <div className="w-3.5 h-3.5 flex items-center justify-center">
                <svg width="12" height="12" viewBox="-25 -25 50 50">
                  <line x1="0" y1="-20" x2="0" y2="-4" stroke={SPARK_ASSET_COLORS.SCHOOR.druck} strokeWidth="3.5" strokeLinecap="round" />
                  <polygon points="-5,-12 0,-4 5,-12" fill={SPARK_ASSET_COLORS.SCHOOR.druck} />
                </svg>
              </div>
              <span>Druck</span>
            </button>

            {/* Kontramast */}
            <button
              onClick={() => setActiveTool("kontramast")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "kontramast"
                  ? "bg-emerald-700 text-white shadow-sm ring-2 ring-emerald-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Kontramast (Tiang Jangkar Seberang - svgUtils.ts)"
            >
              <div className="w-3.5 h-3.5 flex items-center justify-center">
                <svg width="12" height="12" viewBox="-15 -35 30 50">
                  <line x1="0" y1="-4" x2="0" y2="-18" stroke={SPARK_ASSET_COLORS.SCHOOR.kontramast} strokeWidth="2" strokeDasharray="3 2" />
                  <circle cx="0" cy="-21" r="4" fill="white" stroke={SPARK_ASSET_COLORS.SCHOOR.kontramast} strokeWidth="2.5" />
                  <line x1="0" y1="-25" x2="0" y2="-34" stroke={SPARK_ASSET_COLORS.SCHOOR.kontramast} strokeWidth="2.5" />
                  <polygon points="-4,-28 0,-34 4,-28" fill={SPARK_ASSET_COLORS.SCHOOR.kontramast} />
                </svg>
              </div>
              <span>Kontramast</span>
            </button>

            {/* Box APP */}
            <button
              onClick={() => setActiveTool("box-app")}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "box-app"
                  ? "bg-indigo-700 text-white shadow-sm ring-2 ring-indigo-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Box APP kWh Meter PLN"
            >
              <div className="w-3.5 h-3.5 bg-blue-100 border border-blue-600 rounded-xs flex items-center justify-center text-[7px] font-black text-blue-900">
                A
              </div>
              <span>Box APP</span>
            </button>

            <div className="h-5 w-px bg-slate-700 mx-1" />

            {/* Kabel SUTM */}
            <button
              onClick={() => { setActiveTool("kabel-sutm"); setCableStartNodeId(null); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "kabel-sutm"
                  ? "bg-blue-700 text-white shadow-sm ring-2 ring-blue-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Kabel SUTM (Biru Solid)"
            >
              <div className="w-4 h-1 bg-blue-500 rounded-full" />
              <span>SUTM</span>
            </button>

            {/* Kabel SKUTR */}
            <button
              onClick={() => { setActiveTool("kabel-skutr"); setCableStartNodeId(null); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "kabel-skutr"
                  ? "bg-emerald-700 text-white shadow-sm ring-2 ring-emerald-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Kabel SKUTR (Hijau Dashed)"
            >
              <div className="w-4 border-b-2 border-dashed border-green-400" />
              <span>SKUTR</span>
            </button>

            {/* Kabel Exist */}
            <button
              onClick={() => { setActiveTool("kabel-existing"); setCableStartNodeId(null); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "kabel-existing"
                  ? "bg-slate-700 text-white shadow-sm"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Kabel Existing (Hitam Dashed)"
            >
              <div className="w-4 h-0.5 bg-slate-300 rounded-full" />
              <span>Exist</span>
            </button>

            <div className="h-5 w-px bg-slate-700 mx-1" />

            {/* ── Group Tool Obstacle (Konteks Lingkungan: Bangunan & Jalan) ── */}
            <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider px-1 hidden md:inline">
              Obstacle:
            </span>

            {/* 1. Bangunan */}
            <button
              onClick={() => { setActiveTool("obstacle-building"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "obstacle-building"
                  ? "bg-amber-600 text-white shadow-sm ring-2 ring-amber-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Bangunan / Atap Rumah & Ruko (Tampak Atas 3D Shading)"
            >
              <span>🏠</span>
              <span>Bangunan</span>
            </button>

            {/* 2. Jalan Raya */}
            <button
              onClick={() => { setActiveTool("obstacle-road"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "obstacle-road"
                  ? "bg-slate-600 text-white shadow-sm ring-2 ring-slate-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Jalan Raya (Jalur Aspal Lebar dengan Marka Putih)"
            >
              <div className="w-4 h-2.5 bg-slate-700 border border-slate-600 rounded-xs flex items-center justify-center">
                <div className="w-2.5 border-b border-dashed border-white" />
              </div>
              <span>Jalan Raya</span>
            </button>

            {/* 3. Gang */}
            <button
              onClick={() => { setActiveTool("obstacle-alley"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "obstacle-alley"
                  ? "bg-slate-600 text-white shadow-sm ring-2 ring-slate-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Gang / Jalan Kecil (Jalur Sempit Abu-abu)"
            >
              <div className="w-4 h-1 bg-slate-400 rounded-full" />
              <span>Gang</span>
            </button>

            {/* 3b. Pagar */}
            <button
              onClick={() => { setActiveTool("obstacle-fence"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "obstacle-fence"
                  ? "bg-amber-700 text-white shadow-sm ring-2 ring-amber-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Pagar (garis putus-putus bertanda silang)"
            >
              <span>🚧</span>
              <span>Pagar</span>
            </button>

            {/* 3c. Catatan */}
            <button
              onClick={() => { setActiveTool("obstacle-note"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                activeTool === "obstacle-note"
                  ? "bg-yellow-500 text-slate-900 shadow-sm ring-2 ring-yellow-300/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Box Catatan Teks"
            >
              <span>📝</span>
              <span>Catatan</span>
            </button>

            <div className="h-5 w-px bg-slate-700 mx-1" />

            {/* ── Group Simbol Pendukung (gaya Draw.io: garis, panah, kotak, elips) ── */}
            <span className="text-[10px] font-bold text-sky-400 uppercase tracking-wider px-1 hidden md:inline">
              Simbol:
            </span>
            <button
              onClick={() => { setActiveTool("shape-line"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                activeTool === "shape-line"
                  ? "bg-sky-600 text-white shadow-sm ring-2 ring-sky-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Garis lurus: klik titik awal lalu titik akhir (tahan Shift untuk titik belok)"
            >
              <svg width="16" height="12" viewBox="0 0 16 12"><line x1="2" y1="10" x2="14" y2="2" stroke="currentColor" strokeWidth="1.8" /></svg>
              <span className="hidden lg:inline">Garis</span>
            </button>
            <button
              onClick={() => { setActiveTool("shape-arrow"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                activeTool === "shape-arrow"
                  ? "bg-sky-600 text-white shadow-sm ring-2 ring-sky-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Panah: klik titik awal lalu titik akhir (tahan Shift untuk titik belok)"
            >
              <svg width="16" height="12" viewBox="0 0 16 12"><line x1="2" y1="10" x2="11" y2="4" stroke="currentColor" strokeWidth="1.8" /><polygon points="14,2 8.5,3.2 11.5,7.4" fill="currentColor" /></svg>
              <span className="hidden lg:inline">Panah</span>
            </button>
            <button
              onClick={() => { setActiveTool("shape-double-arrow"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                activeTool === "shape-double-arrow"
                  ? "bg-sky-600 text-white shadow-sm ring-2 ring-sky-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Panah 2 arah / garis ukur: klik titik awal lalu titik akhir"
            >
              <svg width="16" height="12" viewBox="0 0 16 12"><line x1="5" y1="8" x2="11" y2="4" stroke="currentColor" strokeWidth="1.8" /><polygon points="14,2 8.5,3.2 11.5,7.4" fill="currentColor" /><polygon points="2,10 7.5,8.8 4.5,4.6" fill="currentColor" /></svg>
              <span className="hidden lg:inline">2 Arah</span>
            </button>
            <button
              onClick={() => { setActiveTool("shape-rect"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                activeTool === "shape-rect"
                  ? "bg-sky-600 text-white shadow-sm ring-2 ring-sky-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Kotak: klik untuk menaruh, tarik sudut untuk ubah ukuran"
            >
              <svg width="16" height="12" viewBox="0 0 16 12"><rect x="2" y="2" width="12" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
              <span className="hidden lg:inline">Kotak</span>
            </button>
            <button
              onClick={() => { setActiveTool("shape-ellipse"); setCableStartNodeId(null); setRoadDraftPoints(null); }}
              className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                activeTool === "shape-ellipse"
                  ? "bg-sky-600 text-white shadow-sm ring-2 ring-sky-400/50"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Elips / lingkaran: klik untuk menaruh, tarik sudut untuk ubah ukuran"
            >
              <svg width="16" height="12" viewBox="0 0 16 12"><ellipse cx="8" cy="6" rx="6" ry="4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
              <span className="hidden lg:inline">Elips</span>
            </button>

            {/* 4. Toggle Tampilkan / Sembunyikan Obstacle */}
            <button
              onClick={() => setShowObstacles(prev => !prev)}
              className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 border transition cursor-pointer ${
                showObstacles
                  ? "bg-slate-800 text-emerald-400 border-slate-700 hover:bg-slate-700"
                  : "bg-slate-800 text-slate-500 border-slate-700 hover:bg-slate-700 line-through"
              }`}
              title={showObstacles ? "Klik untuk Sembunyikan Obstacle" : "Klik untuk Tampilkan Obstacle"}
            >
              <span>{showObstacles ? "👁️" : "🙈"}</span>
              <span className="hidden xl:inline">Obstacle {showObstacles ? "ON" : "OFF"}</span>
            </button>
          </div>

          {/* Undo, Redo, Zoom & Action Controls */}
          <div className="flex items-center gap-2">
            {/* Undo Button */}
            <button
              onClick={handleUndo}
              disabled={past.length === 0}
              className="px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-700 transition cursor-pointer"
              title="Undo (Ctrl+Z)"
            >
              <span>↩️</span>
              <span className="hidden sm:inline">Undo</span>
            </button>

            {/* Redo Button */}
            <button
              onClick={handleRedo}
              disabled={future.length === 0}
              className="px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-700 transition cursor-pointer"
              title="Redo (Ctrl+Y)"
            >
              <span>↪️</span>
              <span className="hidden sm:inline">Redo</span>
            </button>

            <div className="h-5 w-px bg-slate-700 mx-0.5" />

            {/* Grid Snap Toggle & Size */}
            <div className="flex items-center bg-slate-800 rounded-lg border border-slate-700 p-0.5">
              <button
                onClick={() => setSnapGrid(v => !v)}
                className={`px-2 py-1 rounded-md text-xs font-bold transition cursor-pointer ${
                  snapGrid
                    ? "bg-slate-700/80 text-emerald-400"
                    : "text-slate-400 hover:text-slate-200"
                }`}
                title="Toggle Snap Grid (Tahan Alt saat drag untuk bypass snap)"
              >
                Grid {snapGrid ? "ON" : "OFF"}
              </button>
              {snapGrid && (
                <select
                  value={gridSize}
                  onChange={(e) => setGridSize(Number(e.target.value))}
                  className="bg-slate-900 text-slate-300 text-[11px] font-semibold px-1 py-0.5 rounded ml-1 border border-slate-700 outline-none hover:border-slate-600 cursor-pointer"
                  title="Ukuran interval snap grid"
                >
                  <option value={5}>5px</option>
                  <option value={8}>8px</option>
                  <option value={10}>10px</option>
                  <option value={20}>20px</option>
                </select>
              )}
            </div>

            {/* Smart Alignment Guides Toggle (Figma / Visio Style) */}
            <button
              onClick={() => setSmartGuides(v => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center gap-1 ${
                smartGuides
                  ? "bg-slate-800 text-pink-400 border-pink-500/40 shadow-xs"
                  : "bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200"
              }`}
              title="Smart Alignment Guides (Figma/Visio style). Snap magnetik sejajar Tiang & Garis Jalan. Tahan Alt saat drag untuk gerak bebas."
            >
              <span>🧲</span>
              <span>Guide {smartGuides ? "ON" : "OFF"}</span>
            </button>

            {/* Toggle Garis Batas Halaman (Multi-Page Overlay) */}
            <button
              onClick={() => setShowPageOverlay(v => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                showPageOverlay
                  ? "bg-sky-950/80 text-sky-300 border-sky-500/60 shadow-xs"
                  : "bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200"
              }`}
              title="Tampilkan / Sembunyikan garis batas halaman cetak A2. Membantu melihat letak pemotongan halaman sebelum export."
            >
              <span>📄</span>
              <span>Batas Hal. {pagination.totalPages > 1 ? `(${pagination.totalPages}) ` : ""}{showPageOverlay ? "ON" : "OFF"}</span>
            </button>

            {/* Quick Actions untuk Lembar Manual */}
            {showPageOverlay && pagination.totalPages > 1 && (
              <div className="flex items-center gap-1 bg-slate-800/80 p-0.5 rounded-lg border border-slate-700">
                <button
                  onClick={handleAddPageFrame}
                  className="px-2 py-1 text-[11px] text-sky-300 hover:text-white hover:bg-slate-700 rounded transition cursor-pointer font-semibold"
                  title="Tambah 1 bingkai halaman cetak A2 baru"
                >
                  + Lembar
                </button>
                {schematic.surveyForm?.manualPageFrames && schematic.surveyForm.manualPageFrames.length > 0 && (
                  <button
                    onClick={handleResetPageFrames}
                    className="px-2 py-1 text-[11px] text-amber-300 hover:text-white hover:bg-slate-700 rounded transition cursor-pointer font-semibold"
                    title="Reset posisi bingkai halaman kembali ke pembagian otomatis"
                  >
                    Reset Auto
                  </button>
                )}
              </div>
            )}

            {/* Zoom Controls */}
            <div className="flex items-center bg-slate-800 rounded-lg p-0.5 border border-slate-700">
              <button
                onClick={() => setZoom(z => Math.max(0.4, Number((z - 0.1).toFixed(1))))}
                className="w-7 h-7 flex items-center justify-center text-slate-300 hover:text-white font-bold text-sm cursor-pointer"
                title="Zoom Out"
              >
                -
              </button>
              <span className="text-[11px] font-mono font-bold px-1 text-slate-200">
                {Math.round(zoom * 100)}%
              </span>
              <button
                onClick={() => setZoom(z => Math.min(2.5, Number((z + 0.1).toFixed(1))))}
                className="w-7 h-7 flex items-center justify-center text-slate-300 hover:text-white font-bold text-sm cursor-pointer"
                title="Zoom In"
              >
                +
              </button>
            </div>

            {/* Fit to Content & Reset View */}
            <button
              id="btn-fit-konten"
              onClick={handleFitToContent}
              className="px-2 py-1 text-xs text-amber-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded border border-amber-500/50 cursor-pointer flex items-center gap-1 font-bold shadow-xs transition"
              title="Fit ke Konten (Atur zoom & posisi agar semua objek terlihat)"
            >
              <span>🎯</span>
              <span className="hidden xl:inline">Fit Konten</span>
            </button>
            <button
              onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
              className="px-2 py-1 text-xs text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded border border-slate-700 cursor-pointer flex items-center gap-1 transition"
              title="Reset Zoom & Pan (100%)"
            >
              <span>🔄</span>
              <span className="hidden xl:inline">100%</span>
            </button>
          </div>
        </div>
      )}

      {/* ─── Canvas Workspace Area ─── */}
      <div className="flex-1 flex flex-col relative overflow-hidden bg-slate-100">
        <div
          ref={canvasContainerRef}
          className={`flex-1 w-full h-full relative overflow-hidden ${canvasCursorClass}`}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onClick={handleCanvasClick}
          onDoubleClick={handleCanvasDoubleClick}
          onMouseLeave={() => { if (activeGuides.length > 0) setActiveGuides([]); }}
        >
          {/* Petunjuk aktif */}
          {!isPrinting && (
            <div className="absolute top-2 left-2 z-10 pointer-events-none bg-slate-900/85 backdrop-blur-xs text-white text-[11px] px-2.5 py-1 rounded-lg shadow border border-slate-700/60 font-medium max-w-md">
              {cableStartNodeId ? (
                <span className="text-amber-300 font-bold animate-pulse">
                  ⚡ Klik tiang/gardu tujuan untuk menyambungkan kabel...
                </span>
              ) : activeTool === "select-rect" ? (
                <span className="text-cyan-300 font-semibold">
                  ⬚ Mode Kotak: Klik & seret untuk memilih area kotak persegi.
                </span>
              ) : activeTool === "select-polygon" ? (
                <span className="text-cyan-300 font-semibold">
                  ⬡ Mode Poligon: Klik titik-titik sudut. Klik titik awal, dobel-klik, atau tekan [Enter] untuk menutup area.
                </span>
              ) : activeTool === "select-lasso" ? (
                <span className="text-cyan-300 font-semibold">
                  ➰ Mode Lasso: Klik tahan & gerakkan bebas mengelilingi simbol dan kabel yang ingin dipilih.
                </span>
              ) : activeTool === "select-circle" ? (
                <span className="text-cyan-300 font-semibold">
                  ◯ Mode Lingkaran: Klik titik pusat dan seret keluar untuk menentukan radius seleksi.
                </span>
              ) : activeTool === "obstacle-building" ? (
                <span className="text-amber-300 font-semibold">
                  🏠 Mode Bangunan: Klik pada kanvas untuk menaruh simbol bangunan/atap. Drag sudut untuk resize, handle atas untuk rotasi.
                </span>
              ) : activeTool === "obstacle-road" ? (
                <span className="text-amber-300 font-semibold">
                  🛣️ Mode Jalan Raya: Klik beberapa titik untuk membuat jalur jalan. Dobel klik atau tekan [Enter] untuk selesai.
                </span>
              ) : activeTool === "obstacle-fence" ? (
                <span className="text-amber-300 font-semibold">
                  🚧 Mode Pagar: Klik beberapa titik untuk menarik garis pagar. Dobel klik atau tekan [Enter] untuk selesai.
                </span>
              ) : activeTool === "obstacle-note" ? (
                <span className="text-yellow-300 font-semibold">
                  📝 Mode Catatan: Klik pada kanvas untuk menaruh box catatan, lalu isi teks di panel atribut.
                </span>
              ) : getLineShapeKindForTool(activeTool) ? (
                <span className="text-sky-300 font-semibold">
                  ➜ Mode {activeTool === "shape-line" ? "Garis" : activeTool === "shape-arrow" ? "Panah" : "Panah 2 Arah"}: Klik titik awal lalu titik akhir. Tahan [Shift] saat klik untuk menambah titik belok, lalu [Enter] / dobel klik untuk selesai.
                </span>
              ) : activeTool === "shape-rect" || activeTool === "shape-ellipse" ? (
                <span className="text-sky-300 font-semibold">
                  ▭ Mode {activeTool === "shape-rect" ? "Kotak" : "Elips"}: Klik pada kanvas untuk menaruh simbol. Tarik sudut untuk ubah ukuran, handle atas untuk rotasi, isi teks di panel atribut.
                </span>
              ) : activeTool === "obstacle-alley" ? (
                <span className="text-amber-300 font-semibold">
                  🛣️ Mode Gang: Klik beberapa titik untuk membuat gang/jalan sempit. Dobel klik atau tekan [Enter] untuk selesai.
                </span>
              ) : activeTool === "select" ? (
                <span>
                  Mode Pilih: Klik simbol/kabel untuk pilih. [Shift]: multi-pilih. [Ctrl+C]/[Ctrl+V]: Salin, [Ctrl+D]: Duplikat, [Del]: Hapus, [Ctrl+A]: Semua.
                </span>
              ) : (
                <span>Mode Tambah: Klik di area gambar untuk meletakkan simbol.</span>
              )}
            </div>
          )}

          {/* Floating Road Drafting Toolbar */}
          {roadDraftPoints && roadDraftPoints.length > 0 && (
            <div className="absolute top-12 left-1/2 -translate-x-1/2 z-30 bg-slate-900/95 text-white border border-amber-500/60 px-4 py-2 rounded-xl text-xs font-bold shadow-2xl flex items-center gap-3 backdrop-blur-sm animate-in fade-in slide-in-from-top-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping" />
              <span>
                Menggambar {activeTool === "obstacle-road" ? "Jalan Raya" : activeTool === "obstacle-fence" ? "Pagar" : activeTool === "shape-line" ? "Garis" : activeTool === "shape-arrow" ? "Panah" : activeTool === "shape-double-arrow" ? "Panah 2 Arah" : "Gang"} ({roadDraftPoints.length} titik)
              </span>
              <button
                onClick={handleFinishRoadDraft}
                disabled={roadDraftPoints.length < 2}
                className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white rounded-lg text-xs font-bold transition cursor-pointer shadow-sm"
              >
                Selesai (Enter)
              </button>
              <button
                onClick={() => { setRoadDraftPoints(null); setActiveTool("select"); }}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-bold transition cursor-pointer border border-slate-700"
              >
                Batal (Esc)
              </button>
            </div>
          )}

          {/* Toast Notifikasi Clipboard */}
          {clipboardNotice && (
            <div className="absolute top-12 left-1/2 -translate-x-1/2 z-30 bg-slate-900/95 text-cyan-300 border border-cyan-500/50 px-3.5 py-1.5 rounded-full text-xs font-bold shadow-xl flex items-center gap-2 animate-in fade-in slide-in-from-top-2 pointer-events-none">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
              <span>{clipboardNotice}</span>
            </div>
          )}

          {/* Floating Pagination & Multi-sheet Status Info */}
          {pagination.totalPages > 1 && !isPrinting && (
            <div className="absolute top-12 left-1/2 -translate-x-1/2 z-30 bg-sky-950/95 text-sky-200 border border-sky-500/80 px-4 py-2 rounded-xl text-xs font-bold shadow-2xl flex items-center gap-3 backdrop-blur-sm animate-in fade-in slide-in-from-top-2">
              <span className="text-base">📄</span>
              <span>
                Paginasi A2 ({schematic.surveyForm?.orientation || "landscape"}): Terbagi {pagination.totalPages} Halaman ({pagination.effectiveScale.toFixed(2)}x skala).
              </span>
              {hasOutsideNodes && (
                <span className="text-amber-400 font-semibold">
                  ⚠️ {nodesOutsideFrame.length} aset di luar seluruh lembar.
                </span>
              )}
              {schematic.surveyForm?.manualPageFrames && schematic.surveyForm.manualPageFrames.length > 0 && (
                <button
                  onClick={handleResetPageFrames}
                  className="px-2 py-0.5 bg-amber-600 hover:bg-amber-500 text-white rounded text-[11px] font-bold transition cursor-pointer shadow-sm"
                  title="Kembalikan posisi bingkai halaman ke pembagian otomatis"
                >
                  Reset Auto
                </button>
              )}
            </div>
          )}

          {/* Info opsional: aset di luar area panduan 1200x500 (tetap ikut export otomatis) */}
          {pagination.totalPages <= 1 && hasOutsideNodes && !isPrinting && (
            <div className="absolute top-12 left-1/2 -translate-x-1/2 z-30 bg-slate-900/90 text-slate-200 border border-sky-500/50 px-3.5 py-1.5 rounded-xl text-xs font-medium shadow-xl flex items-center gap-3 backdrop-blur-sm animate-in fade-in slide-in-from-top-2">
              <span className="text-sky-400">ℹ️</span>
              <span>
                {nodesOutsideFrame.length} aset di luar panduan awal (akan otomatis di-fit saat export PDF).
              </span>
              <button
                onClick={handleFitNodesIntoFrame}
                className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold transition cursor-pointer shadow-sm"
                title="Menskalakan dan memusatkan seluruh aset agar pas di dalam frame panduan 1200x500"
              >
                Pusatkan ke Panduan
              </button>
            </div>
          )}

          {/* ─── Floating Selection Info & Action Panel ─── */}
          {!isPrinting && totalSelectedCount > 0 && (
            <div className="absolute top-3 right-3 z-20 bg-slate-900/95 backdrop-blur-md border border-slate-700/80 rounded-xl p-3 shadow-2xl text-white max-w-sm w-80 animate-in fade-in slide-in-from-top-2">
              {/* Header */}
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
                  <span className="font-extrabold text-xs text-cyan-300 uppercase tracking-wide">
                    {totalSelectedCount} Item Terpilih
                  </span>
                </div>
                <button
                  onClick={handleClearSelection}
                  className="text-slate-400 hover:text-white text-xs font-bold px-1.5 py-0.5 rounded hover:bg-slate-800 transition cursor-pointer"
                  title="Batal Seleksi (Esc)"
                >
                  ✕
                </button>
              </div>

              {/* Breakdown Badges */}
              <div className="flex items-center gap-1.5 flex-wrap py-2 border-b border-slate-800/80 text-[11px]">
                {breakdown.tiangCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold border border-amber-500/40">
                    {breakdown.tiangCount} Tiang
                  </span>
                )}
                {breakdown.garduCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-bold border border-purple-500/40">
                    {breakdown.garduCount} Gardu
                  </span>
                )}
                {breakdown.schoorCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-red-500/20 text-red-300 font-bold border border-red-500/40">
                    {breakdown.schoorCount} Penopang
                  </span>
                )}
                {breakdown.boxCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-bold border border-indigo-500/40">
                    {breakdown.boxCount} Box APP
                  </span>
                )}
                {breakdown.cableCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 font-bold border border-blue-500/40">
                    {breakdown.cableCount} Kabel ({breakdown.cableTotalM} m)
                  </span>
                )}
              </div>

              {/* Subset RAB Estimation */}
              <div className="py-2.5 flex items-center justify-between bg-slate-950/70 rounded-lg px-2.5 my-2 border border-slate-800">
                <div className="flex flex-col">
                  <span className="text-[10px] text-slate-400 font-medium">Estimasi RAB Terpilih:</span>
                  <span className="text-sm font-black text-emerald-400 font-mono tracking-tight">
                    {formatRupiah(selectedRabTotal)}
                  </span>
                </div>
                <span className="text-xl">📊</span>
              </div>

              {/* Bulk Actions Buttons */}
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  onClick={() => setIsBulkEditOpen(true)}
                  className="flex-1 py-1.5 px-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-sm"
                >
                  <span>✏️</span>
                  <span>Edit Massal</span>
                </button>
                <button
                  onClick={handleDuplicate}
                  className="py-1.5 px-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-sm"
                  title="Duplikat Terpilih (Ctrl+D)"
                >
                  <span>📋</span>
                  <span>Duplikat</span>
                </button>
                <button
                  onClick={() => setIsConfirmDeleteOpen(true)}
                  className="py-1.5 px-3 bg-red-600/90 hover:bg-red-600 text-white rounded-lg text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shadow-sm"
                  title="Hapus Terpilih (Del)"
                >
                  <span>🗑️</span>
                  <span>Hapus</span>
                </button>
              </div>
            </div>
          )}

          {/* SVG Canvas Board */}
          <svg
            ref={svgRef}
            className="w-full h-full bg-white select-none block"
            style={{ touchAction: "none" }}
          >
            <defs>
              {/* Pola grid dinamis sesuai gridSize */}
              <pattern id="grid-pattern" width={gridSize} height={gridSize} patternUnits="userSpaceOnUse">
                <circle cx={gridSize} cy={gridSize} r="1" fill="#CBD5E1" />
              </pattern>
            </defs>

            {/* Transform Layer for Zoom & Pan */}
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {/* Background Grid yang luas agar bisa dieksplorasi bebas */}
              {snapGrid && (
                <rect
                  x={-10000}
                  y={-10000}
                  width={20000}
                  height={20000}
                  fill="url(#grid-pattern)"
                  pointerEvents="none"
                />
              )}

              {/* ─── Batas Area Frame Paginasi Lembar Cetak A2 ─── */}
              {showPageOverlay && (
                <g id="layer-frame-boundary">
                  {pagination.totalPages > 1 ? (
                    pagination.pages.map((p) => {
                      const isDraggingThis = draggingPageNumber === p.pageIndex;
                      return (
                        <g key={`page-frame-${p.pageIndex}`} id={`page-frame-${p.pageIndex}`}>
                          {/* Bingkai Garis Putus-putus Halaman */}
                          <rect
                            x={p.x}
                            y={p.y}
                            width={p.width}
                            height={p.height}
                            fill="#0284C7"
                            fillOpacity={0.03}
                            stroke={isDraggingThis ? "#38BDF8" : "#0284C7"}
                            strokeWidth={isDraggingThis ? 2.5 : 1.8}
                            strokeDasharray="10 6"
                            rx={4}
                            pointerEvents="none"
                          />

                          {/* Interactive Page Badge & Drag Handle */}
                          <g
                            transform={`translate(${p.x + 8}, ${p.y + 8})`}
                            className="cursor-move select-none"
                            onMouseDown={(e) => handleStartPageDrag(e, p)}
                          >
                            <rect
                              x={0}
                              y={0}
                              width={240}
                              height={28}
                              rx={6}
                              fill="#0F172A"
                              fillOpacity={0.92}
                              stroke="#0284C7"
                              strokeWidth={1.2}
                            />
                            <text
                              x={10}
                              y={18}
                              fontSize="11"
                              fontFamily="sans-serif"
                              fontWeight="bold"
                              fill="#38BDF8"
                              pointerEvents="none"
                            >
                              📄 Lembar A2 (Hal. {p.pageIndex} / {pagination.totalPages})
                            </text>
                            <text
                              x={180}
                              y={18}
                              fontSize="10"
                              fontFamily="sans-serif"
                              fill="#94A3B8"
                              pointerEvents="none"
                            >
                              ✥ Geser
                            </text>
                            {/* Delete manual page button */}
                            {schematic.surveyForm?.manualPageFrames && pagination.totalPages > 1 && (
                              <g
                                transform="translate(216, 6)"
                                className="cursor-pointer hover:opacity-80"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeletePageFrame(p.pageIndex);
                                }}
                              >
                                <rect x={0} y={0} width={16} height={16} rx={3} fill="#EF4444" />
                                <text
                                  x={4}
                                  y={12}
                                  fontSize="11"
                                  fontWeight="bold"
                                  fill="#FFFFFF"
                                  fontFamily="sans-serif"
                                >
                                  ×
                                </text>
                              </g>
                            )}
                          </g>

                          {/* Dimensi & Skala Info di Pojok Kanan Bawah Bingkai */}
                          <text
                            x={p.x + p.width - 12}
                            y={p.y + p.height - 12}
                            textAnchor="end"
                            fontSize="10"
                            fontFamily="sans-serif"
                            fontWeight="bold"
                            fill="#64748B"
                            pointerEvents="none"
                          >
                            {Math.round(p.width)} × {Math.round(p.height)} px ({pagination.effectiveScale.toFixed(2)}x)
                          </text>
                        </g>
                      );
                    })
                  ) : (
                    <g pointerEvents="none">
                      <rect
                        x={0}
                        y={0}
                        width={DRAWING_FRAME.WIDTH}
                        height={DRAWING_FRAME.HEIGHT}
                        fill="#FFFFFF"
                        fillOpacity={0.6}
                        stroke={hasOutsideNodes ? "#38BDF8" : "#94A3B8"}
                        strokeWidth={1.5}
                        strokeDasharray={hasOutsideNodes ? "8 5" : "none"}
                      />
                      <text
                        x={DRAWING_FRAME.WIDTH - 12}
                        y={18}
                        textAnchor="end"
                        fontSize="10"
                        fontFamily="sans-serif"
                        fontWeight="bold"
                        fill={hasOutsideNodes ? "#0284C7" : "#94A3B8"}
                      >
                        {hasOutsideNodes
                          ? `PANDUAN KANVAS (OTOMATIS FIT SAAT EXPORT • ${nodesOutsideFrame.length} ASET DI LUAR PANDUAN)`
                          : "BATAS AREA GAMBAR CETAK (1200 × 500) — 1 HALAMAN"}
                      </text>
                    </g>
                  )}
                </g>
              )}

              {/* ─── Layer 0: Obstacles (Layer Paling Bawah / Background) ─── */}
              {showObstacles && (
                <g id="layer-obstacles" className="obstacles-layer">
                  {/* 1. Roads & Alleys (Garis Jalan di Bawah Bangunan) */}
                  {obstacles
                    .filter(o => o.obstacleType === "road" || o.obstacleType === "alley")
                    .map(renderRoadSvg)}

                  {/* 2. Buildings (Atap Bangunan Tampak Atas 3D Shading) */}
                  {obstacles
                    .filter(o => o.obstacleType === "building")
                    .map(renderBuildingSvg)}

                  {/* 3. Pagar */}
                  {obstacles.filter(o => o.obstacleType === "fence").map(renderFenceSvg)}
                </g>
              )}

              {/* ─── Render Edges (Garis Kabel) ─── */}
              {edges.map(edge => {
                const fromNode = nodes.find(n => n.id === edge.fromNodeId);
                const toNode = nodes.find(n => n.id === edge.toNodeId);
                if (!fromNode || !toNode) return null;
                // Ujung kabel di Gardu Portal bisa keluar dari Tiang 2 (pilihan di peta, tampilan saja)
                const fromPt = schematicEdgeEndPoint(fromNode, edge.fromGarduTiang2);
                const toPt = schematicEdgeEndPoint(toNode, edge.toGarduTiang2);

                const isSelected = selectedEdgeIds.has(edge.id);
                const isExist = edge.type === "kabel-existing";
                const cableStyle = getCableStyle(
                  edge.jenisJaringan || "SUTM",
                  isExist,
                  edge.statusJaringan
                );

                const strokeColor = isSelected ? "#0284c7" : cableStyle.stroke;
                const strokeWidth = isSelected ? 4.5 : cableStyle.strokeWidth;
                const strokeDasharray = cableStyle.strokeDasharray;

                const midX = (fromPt.x + toPt.x) / 2;
                const midY = (fromPt.y + toPt.y) / 2;

                return (
                  <g
                    key={edge.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.shiftKey) {
                        const next = new Set(selectedEdgeIds);
                        if (next.has(edge.id)) {
                          next.delete(edge.id);
                        } else {
                          next.add(edge.id);
                        }
                        setSelectedEdgeIds(next);
                      } else {
                        setSelectedEdgeIds(new Set([edge.id]));
                        setSelectedNodeIds(new Set());
                      }
                    }}
                    className="cursor-pointer group"
                  >
                    {/* Invisible line for easier tap target */}
                    <line
                      x1={fromPt.x}
                      y1={fromPt.y}
                      x2={toPt.x}
                      y2={toPt.y}
                      stroke="transparent"
                      strokeWidth={18}
                    />

                    {/* Outer Glow Outline for Selected Cable */}
                    {isSelected && (
                      <line
                        x1={fromPt.x}
                        y1={fromPt.y}
                        x2={toPt.x}
                        y2={toPt.y}
                        stroke="#38bdf8"
                        strokeWidth={7}
                        opacity={0.6}
                        strokeLinecap="round"
                      />
                    )}

                    {/* Visible Cable Line */}
                    <line
                      x1={fromPt.x}
                      y1={fromPt.y}
                      x2={toPt.x}
                      y2={toPt.y}
                      stroke={strokeColor}
                      strokeWidth={strokeWidth}
                      strokeDasharray={strokeDasharray}
                      strokeLinecap="round"
                    />

                    {/* Cable Length Tag (Meter) - Di atas atau bawah kabel, sejajar kabel */}
                    {(() => {
                      const dx = toPt.x - fromPt.x;
                      const dy = toPt.y - fromPt.y;
                      let angle = +(Math.atan2(dy, dx) * (180 / Math.PI)).toFixed(1);
                      if (angle > 90) angle -= 180;
                      else if (angle < -90) angle += 180;

                      // Jarak offset di atas garis kabel
                      const offsetDist = 14;
                      const rad = (angle * Math.PI) / 180;
                      const aboveWorldY = midY - Math.cos(rad) * offsetDist;
                      const isTooCloseToTop = aboveWorldY < 25;
                      const offsetY = isTooCloseToTop ? offsetDist : -offsetDist;

                      return (
                        <g transform={`translate(${midX}, ${midY}) rotate(${angle})`}>
                          <rect
                            x={-20}
                            y={offsetY - 7}
                            width={40}
                            height={14}
                            rx={4}
                            fill="white"
                            stroke={isSelected ? "#0284c7" : "#CBD5E1"}
                            strokeWidth={isSelected ? 1.8 : 1}
                            className="shadow-xs"
                          />
                          <text
                            x={0}
                            y={offsetY + 3.5}
                            textAnchor="middle"
                            fontSize="9"
                            fontWeight="800"
                            fill={isSelected ? "#0284c7" : "#1D4ED8"}
                            fontFamily="system-ui, -apple-system, sans-serif"
                            className="select-none"
                          >
                            {edge.lengthM} m
                          </text>
                        </g>
                      );
                    })()}
                  </g>
                );
              })}

              {/* ─── Render Nodes ─── */}
              {nodes.map(node => {
                const isSelected = selectedNodeIds.has(node.id);
                const isCableStart = cableStartNodeId === node.id;

                const isPole =
                  node.type === "tiang-tm" ||
                  node.type === "tiang-tr" ||
                  node.type === "tiang-rencana" ||
                  node.type === "tiang-existing";

                const lblConfig = getNodeLabelConfig(node);
                const offset = labelOffsets[node.id] || { dx: 0, dy: 16 };

                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={(e) => handleNodeClick(node, e)}
                    onMouseDown={(e) => handleNodeMouseDown(node, e)}
                    className="cursor-move group select-none"
                  >
                    {/* Visual Highlight Outline / Glow */}
                    {(isSelected || isCableStart) && (
                      <>
                        <circle
                          r={16}
                          fill={isCableStart ? "rgba(239, 68, 68, 0.2)" : "rgba(14, 165, 233, 0.2)"}
                          stroke={isCableStart ? "#EF4444" : "#0284c7"}
                          strokeWidth={2}
                          strokeDasharray={isCableStart ? "3,2" : undefined}
                        />
                        {/* Checkmark Badge for Selected Item */}
                        {isSelected && (
                          <g transform="translate(10, -10)">
                            <circle r={6.5} fill="#0284c7" stroke="#ffffff" strokeWidth={1.5} />
                            <path
                              d="M-3.5 0 L-1 2.5 L3.5 -2"
                              fill="none"
                              stroke="#ffffff"
                              strokeWidth={1.5}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </g>
                        )}
                        {/* Penanda Titik Pengambilan (Start) */}
                        {node.isStartPoint && (
                          <circle
                            r={13}
                            fill="none"
                            stroke="#059669"
                            strokeWidth={2}
                            strokeDasharray="3,2"
                            pointerEvents="none"
                          />
                        )}
                      </>
                    )}

                    {node.isStartPoint && !isSelected && !isCableStart && (
                      <circle
                        r={13}
                        fill="none"
                        stroke="#059669"
                        strokeWidth={2}
                        strokeDasharray="3,2"
                        pointerEvents="none"
                      />
                    )}

                    {/* Penanda node di luar frame dihapus karena export otomatis melakukan fit seluruh kanvas */}

                    {/* Render Schoor jika terpasang pada tiang ini */}
                    {node.schoor && (
                      renderSchoorSvg({
                        jenis: node.schoor.jenis,
                        tipe: node.schoor.tipe,
                        rot: node.schoor.rotation || 0,
                        poleSize: 17,
                      })
                    )}

                    {/* 1. Tiang (Beton vs Baja / Existing) */}
                    {isPole && (
                      renderPoleSvg({
                        material: node.materialTiang || "Beton",
                        isExisting: node.type === "tiang-existing",
                        isLast: node.posisiTiang === "Ujung",
                        isSelected,
                        size: 17,
                      })
                    )}

                    {/* 2. Gardu Distribusi (Cantol / Portal / Eksisting / Uprating) */}
                    {node.type === "gardu" && (
                      renderGarduSvg({
                        jenis: node.garduJenis || "Portal",
                        status: node.garduStatus || "Baru",
                        uprating: Boolean(node.upratingTrafo),
                        isPoleExisting: Boolean(node.isPoleExisting),
                        trafoKva: node.trafoKva || 100,
                        poleSize: 17,
                        renderMainPole: true,
                        rotationDeg: node.rotationDeg || 0,
                        offsetX: node.offsetX || 0,
                        offsetY: node.offsetY || 0,
                        isSelected,
                        showHandles: isSelected,
                        onRotateMouseDown: (e) => handleGarduRotateMouseDown(node, e),
                        onOffsetMouseDown: (e) => handleGarduOffsetMouseDown(node, e),
                      })
                    )}

                    {/* 3. Schoor Mandiri di Kanvas */}
                    {node.type === "treck-schoor" && (
                      renderSchoorSvg({
                        jenis: "Treck",
                        tipe: node.kontramastTipe || "Standar",
                        rot: node.schoor?.rotation || 0,
                        poleSize: 17,
                      })
                    )}

                    {node.type === "druck-schoor" && (
                      renderSchoorSvg({
                        jenis: "Druck",
                        rot: node.schoor?.rotation || 0,
                        poleSize: 17,
                      })
                    )}

                    {node.type === "kontramast" && (
                      renderSchoorSvg({
                        jenis: "Kontramast",
                        rot: node.schoor?.rotation || 0,
                        poleSize: 17,
                      })
                    )}

                    {/* 4. Box APP (kWh Meter) */}
                    {node.type === "box-app" && (
                      renderBoxAppSvg({
                        boxKva: node.boxKva || 197,
                        size: 18,
                        boxStatus: node.boxStatus,
                      })
                    )}

                    {/* ── Label Multi-baris ── */}
                    <g
                      transform={`translate(${offset.dx}, ${offset.dy})`}
                      pointerEvents="none"
                      className="select-none"
                    >
                      {/* Badge Baris Atas: Titik Pengambilan (Start) */}
                      {lblConfig.startText && (
                        <text
                          x={0}
                          y={-12}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight="900"
                          fill="#047857"
                          stroke="#ffffff"
                          strokeWidth={3}
                          strokeLinejoin="round"
                          paintOrder="stroke fill"
                          fontFamily="system-ui, -apple-system, sans-serif"
                        >
                          {lblConfig.startText}
                        </text>
                      )}

                      {/* Line 1: Konstruksi / Kode Utama */}
                      <text
                        x={0}
                        y={0}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="900"
                        fill={lblConfig.primaryColor}
                        stroke="#ffffff"
                        strokeWidth={3}
                        strokeLinejoin="round"
                        paintOrder="stroke fill"
                        fontFamily="system-ui, -apple-system, sans-serif"
                      >
                        {lblConfig.primarySegments ? (
                          lblConfig.primarySegments.map((seg, idx) => (
                            <tspan key={idx} fill={seg.color}>
                              {seg.text}
                            </tspan>
                          ))
                        ) : (
                          lblConfig.primaryText
                        )}
                      </text>

                      {/* Line 2 (Gardu Jenis) */}
                      {lblConfig.garduText && (
                        <text
                          x={0}
                          y={12}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight="800"
                          fill={lblConfig.garduColor || "#7e22ce"}
                          stroke="#ffffff"
                          strokeWidth={2.5}
                          strokeLinejoin="round"
                          paintOrder="stroke fill"
                          fontFamily="system-ui, -apple-system, sans-serif"
                        >
                          {lblConfig.garduText}
                        </text>
                      )}

                      {/* Line 3 (Trafo kVA) */}
                      {lblConfig.trafoText && (
                        <text
                          x={0}
                          y={lblConfig.garduText ? 23 : 12}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight="900"
                          fill={lblConfig.garduText ? lblConfig.garduColor || "#7e22ce" : lblConfig.primaryColor || "#1e3a8a"}
                          stroke="#ffffff"
                          strokeWidth={2.5}
                          strokeLinejoin="round"
                          paintOrder="stroke fill"
                          fontFamily="system-ui, -apple-system, sans-serif"
                        >
                          {lblConfig.trafoText}
                        </text>
                      )}

                      {/* Line 2 (Secondary Tiang) */}
                      {lblConfig.secondaryText && !lblConfig.garduText && (
                        <text
                          x={0}
                          y={11}
                          textAnchor="middle"
                          fontSize="9"
                          fontWeight="700"
                          fill="#334155"
                          stroke="#ffffff"
                          strokeWidth={2.5}
                          strokeLinejoin="round"
                          paintOrder="stroke fill"
                          fontFamily="system-ui, -apple-system, sans-serif"
                        >
                          {lblConfig.secondaryText}
                        </text>
                      )}
                    </g>
                  </g>
                );
              })}

              {/* ─── Render Area Seleksi Sementara (Preview Rubberband) ─── */}
              {selectionShape && (
                <g className="pointer-events-none select-none">
                  {selectionShape.type === "rect" && (
                    <rect
                      x={Math.min(selectionShape.startX, selectionShape.currentX)}
                      y={Math.min(selectionShape.startY, selectionShape.currentY)}
                      width={Math.abs(selectionShape.currentX - selectionShape.startX)}
                      height={Math.abs(selectionShape.currentY - selectionShape.startY)}
                      fill="rgba(2, 132, 199, 0.18)"
                      stroke="#0284c7"
                      strokeWidth={1.5 / zoom}
                      strokeDasharray="4,3"
                    />
                  )}

                  {selectionShape.type === "circle" && (
                    <circle
                      cx={selectionShape.cx}
                      cy={selectionShape.cy}
                      r={Math.hypot(selectionShape.currentX - selectionShape.cx, selectionShape.currentY - selectionShape.cy)}
                      fill="rgba(2, 132, 199, 0.18)"
                      stroke="#0284c7"
                      strokeWidth={1.5 / zoom}
                      strokeDasharray="4,3"
                    />
                  )}

                  {selectionShape.type === "lasso" && selectionShape.points.length >= 2 && (
                    <polygon
                      points={selectionShape.points.map(p => `${p.x},${p.y}`).join(" ")}
                      fill="rgba(2, 132, 199, 0.18)"
                      stroke="#0284c7"
                      strokeWidth={1.5 / zoom}
                      strokeDasharray="4,3"
                    />
                  )}

                  {selectionShape.type === "polygon" && selectionShape.points.length > 0 && (
                    <>
                      {/* Polygon fill preview jika sudah >= 3 titik */}
                      {selectionShape.points.length >= 3 && (
                        <polygon
                          points={selectionShape.points.map(p => `${p.x},${p.y}`).join(" ")}
                          fill="rgba(2, 132, 199, 0.14)"
                          stroke="#0284c7"
                          strokeWidth={1.2 / zoom}
                          strokeDasharray="4,3"
                        />
                      )}

                      {/* Garis segmen polygon yang sudah ditarik */}
                      <polyline
                        points={selectionShape.points.map(p => `${p.x},${p.y}`).join(" ")}
                        fill="none"
                        stroke="#0284c7"
                        strokeWidth={1.8 / zoom}
                      />

                      {/* Garis rubberband ke posisi kursor saat ini */}
                      {selectionShape.currentPoint && (
                        <line
                          x1={selectionShape.points[selectionShape.points.length - 1].x}
                          y1={selectionShape.points[selectionShape.points.length - 1].y}
                          x2={selectionShape.currentPoint.x}
                          y2={selectionShape.currentPoint.y}
                          stroke="#0284c7"
                          strokeWidth={1.5 / zoom}
                          strokeDasharray="3,3"
                        />
                      )}

                      {/* Vertex Handles */}
                      {selectionShape.points.map((pt, idx) => (
                        <circle
                          key={idx}
                          cx={pt.x}
                          cy={pt.y}
                          r={idx === 0 ? 5 / zoom : 3.5 / zoom}
                          fill={idx === 0 ? "#22c55e" : "#0284c7"}
                          stroke="#ffffff"
                          strokeWidth={1.5 / zoom}
                        />
                      ))}
                    </>
                  )}
                </g>
              )}

              {/* ─── Layer 3b: Simbol Pendukung (Draw.io) & Box Catatan — selalu di atas kabel/tiang ─── */}
              <g id="layer-annotations">
                {obstacles.filter(o => o.obstacleType === "shape").map(renderShapeSvg)}
                {obstacles.filter(o => o.obstacleType === "note").map(renderNoteSvg)}
                {/* Pratinjau jalur yang sedang digambar (jalan, gang, pagar, garis, panah) */}
                {roadDraftPoints && roadDraftPoints.length > 0 && renderRoadDraftPreview()}
              </g>

              {/* ─── Layer 4: Smart Alignment Guides (Visio / Figma Style) ─── */}
              {activeGuides.length > 0 && (
                <g id="layer-smart-guides" pointerEvents="none">
                  {activeGuides.map((g) => {
                    if (g.type === "x" && g.x !== undefined && g.y1 !== undefined && g.y2 !== undefined) {
                      return (
                        <g key={g.id}>
                          {/* Garis vertikal putus-putus */}
                          <line
                            x1={g.x}
                            y1={g.y1}
                            x2={g.x}
                            y2={g.y2}
                            stroke="#ec4899"
                            strokeWidth={1.5 / zoom}
                            strokeDasharray={`${5 / zoom},${3 / zoom}`}
                          />
                          {/* Titik jangkar pada node referensi & node aktif */}
                          {g.refY1 !== undefined && (
                            <circle cx={g.x} cy={g.refY1} r={3.5 / zoom} fill="#ec4899" stroke="#ffffff" strokeWidth={1 / zoom} />
                          )}
                          {g.refY2 !== undefined && (
                            <circle cx={g.x} cy={g.refY2} r={3.5 / zoom} fill="#ec4899" stroke="#ffffff" strokeWidth={1 / zoom} />
                          )}
                          {/* Badge Jarak jika jarak cukup signifikan */}
                          {g.dist !== undefined && g.dist > 25 && (
                            <g transform={`translate(${g.x + 6 / zoom}, ${(g.y1 + g.y2) / 2})`}>
                              <rect
                                x={0}
                                y={-8 / zoom}
                                width={46 / zoom}
                                height={16 / zoom}
                                rx={3 / zoom}
                                fill="#831843"
                                opacity={0.9}
                              />
                              <text
                                x={23 / zoom}
                                y={3.5 / zoom}
                                fill="#fbcfe8"
                                fontSize={9 / zoom}
                                fontWeight="bold"
                                textAnchor="middle"
                                fontFamily="sans-serif"
                              >
                                ↕ {g.dist}px
                              </text>
                            </g>
                          )}
                        </g>
                      );
                    }

                    if (g.type === "y" && g.y !== undefined && g.x1 !== undefined && g.x2 !== undefined) {
                      return (
                        <g key={g.id}>
                          {/* Garis horizontal putus-putus */}
                          <line
                            x1={g.x1}
                            y1={g.y}
                            x2={g.x2}
                            y2={g.y}
                            stroke="#ec4899"
                            strokeWidth={1.5 / zoom}
                            strokeDasharray={`${5 / zoom},${3 / zoom}`}
                          />
                          {/* Titik jangkar pada node referensi & node aktif */}
                          {g.refX1 !== undefined && (
                            <circle cx={g.refX1} cy={g.y} r={3.5 / zoom} fill="#ec4899" stroke="#ffffff" strokeWidth={1 / zoom} />
                          )}
                          {g.refX2 !== undefined && (
                            <circle cx={g.refX2} cy={g.y} r={3.5 / zoom} fill="#ec4899" stroke="#ffffff" strokeWidth={1 / zoom} />
                          )}
                          {/* Badge Jarak jika jarak cukup signifikan */}
                          {g.dist !== undefined && g.dist > 25 && (
                            <g transform={`translate(${(g.x1 + g.x2) / 2}, ${g.y - 10 / zoom})`}>
                              <rect
                                x={-23 / zoom}
                                y={-8 / zoom}
                                width={46 / zoom}
                                height={16 / zoom}
                                rx={3 / zoom}
                                fill="#831843"
                                opacity={0.9}
                              />
                              <text
                                x={0}
                                y={3.5 / zoom}
                                fill="#fbcfe8"
                                fontSize={9 / zoom}
                                fontWeight="bold"
                                textAnchor="middle"
                                fontFamily="sans-serif"
                              >
                                ↔ {g.dist}px
                              </text>
                            </g>
                          )}
                        </g>
                      );
                    }

                    if (g.type === "road" && g.roadSegment && g.projX !== undefined && g.projY !== undefined) {
                      return (
                        <g key={g.id}>
                          {/* Highlight segmen jalan yang sejajar */}
                          <line
                            x1={g.roadSegment.x1}
                            y1={g.roadSegment.y1}
                            x2={g.roadSegment.x2}
                            y2={g.roadSegment.y2}
                            stroke="#ec4899"
                            strokeWidth={4 / zoom}
                            strokeDasharray={`${8 / zoom},${4 / zoom}`}
                            strokeLinecap="round"
                            opacity={0.85}
                          />
                          {/* Titik magnet snap pada garis jalan */}
                          <circle
                            cx={g.projX}
                            cy={g.projY}
                            r={6 / zoom}
                            fill="#ec4899"
                            stroke="#ffffff"
                            strokeWidth={2 / zoom}
                          />
                          {/* Badge keterangan Align to Road */}
                          <g transform={`translate(${g.projX + 10 / zoom}, ${g.projY - 10 / zoom})`}>
                            <rect
                              x={0}
                              y={-8 / zoom}
                              width={96 / zoom}
                              height={16 / zoom}
                              rx={4 / zoom}
                              fill="#ec4899"
                            />
                            <text
                              x={48 / zoom}
                              y={3.5 / zoom}
                              fill="#ffffff"
                              fontSize={9 / zoom}
                              fontWeight="bold"
                              textAnchor="middle"
                              fontFamily="sans-serif"
                            >
                              📍 Align to {g.roadName || "Jalan"}
                            </text>
                          </g>
                        </g>
                      );
                    }

                    return null;
                  })}
                </g>
              )}
            </g>
          </svg>
        </div>

        {/* ─── Bottom Property Inspector Panel (Single Item Selected) ─── */}
        {!isPrinting && (((selectedNode || selectedEdge) && totalSelectedCount === 1) || selectedObstacle) && (
          <div className="bg-white border-t-2 border-slate-300 p-2.5 px-4 flex items-center justify-between gap-4 z-10 shadow-lg animate-in slide-in-from-bottom-2">
            {/* INSPECTOR UNTUK SIMBOL (NODE) */}
            {selectedNode && (
              <div className="flex items-center gap-4 flex-wrap flex-1 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-black text-slate-800 uppercase tracking-tight">
                    {selectedNode.type.replace("-", " ").toUpperCase()}:
                  </span>
                  <input
                    type="text"
                    value={selectedNode.label || ""}
                    onChange={(e) => updateSelectedNode({ label: e.target.value })}
                    placeholder="Label Tiang"
                    className="px-2 py-1 border border-slate-300 rounded font-bold text-xs w-24 outline-none focus:border-blue-500"
                  />
                  <label className={`flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-bold cursor-pointer transition-colors ${selectedNode.isStartPoint ? "bg-emerald-50 border-emerald-300 text-emerald-700" : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"}`}>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedNode.isStartPoint)}
                      onChange={(e) => updateSelectedNode({ isStartPoint: e.target.checked })}
                      className="rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                    />
                    Titik Pengambilan
                  </label>
                </div>

                {/* Atribut Tiang (Beton / Baja / Material / Tinggi / Posisi) */}
                {(selectedNode.type.startsWith("tiang")) && (
                  <>
                    <TiangCascadingSelects
                      idPrefix="schematic-inspector"
                      material={selectedNode.materialTiang || "Beton"}
                      tinggi={selectedNode.tinggiTiang || 12}
                      kekuatan={selectedNode.kekuatanTiang || 200}
                      onChange={(vals) => {
                        updateSelectedNode({
                          materialTiang: vals.material,
                          tinggiTiang: vals.tinggi,
                          kekuatanTiang: vals.kekuatan,
                        });
                      }}
                      layout="inline"
                    />

                    {/* Pasang Penopang Schoor langsung pada tiang */}
                    <div className="flex items-center gap-1.5 bg-slate-50 px-2 py-1 rounded border border-slate-200">
                      <span className="text-slate-700 font-bold">Schoor:</span>
                      <select
                        value={selectedNode.schoor ? selectedNode.schoor.jenis : "None"}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === "None") {
                            updateSelectedNode({ schoor: undefined });
                          } else {
                            updateSelectedNode({
                              schoor: {
                                jenis: val as any,
                                tipe: selectedNode.schoor?.tipe || "Standar",
                                rotation: selectedNode.schoor?.rotation || 0,
                              },
                            });
                          }
                        }}
                        className="px-1.5 py-0.5 border border-slate-300 rounded font-semibold text-xs outline-none"
                      >
                        <option value="None">Tanpa Schoor</option>
                        <option value="Treck">Treckschoor (Tarik)</option>
                        <option value="Druck">Drukschoor (Dorong)</option>
                        <option value="Kontramast">Kontramast</option>
                      </select>

                      {selectedNode.schoor && (
                        <>
                          {selectedNode.schoor.jenis === "Treck" && (
                            <select
                              value={selectedNode.schoor.tipe || "Standar"}
                              onChange={(e) => updateSelectedNode({
                                schoor: { ...selectedNode.schoor!, tipe: e.target.value as any }
                              })}
                              className="px-1 py-0.5 border border-slate-300 rounded font-semibold text-xs outline-none"
                            >
                              <option value="Standar">Standar</option>
                              <option value="Tolak Pinggang">Tolak Pinggang</option>
                            </select>
                          )}
                          <span className="text-slate-500 font-bold ml-1">Rot:</span>
                          <input
                            type="number"
                            min={0}
                            max={360}
                            step={15}
                            value={selectedNode.schoor.rotation || 0}
                            onChange={(e) => updateSelectedNode({
                              schoor: { ...selectedNode.schoor!, rotation: parseInt(e.target.value) || 0 }
                            })}
                            className="w-14 px-1 py-0.5 border border-slate-300 rounded font-mono font-bold text-xs"
                          />
                          <span>°</span>
                        </>
                      )}
                    </div>
                  </>
                )}

                {/* Atribut Gardu */}
                {selectedNode.type === "gardu" && (
                  <>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Status:</span>
                      <select
                        value={selectedNode.garduStatus || "Baru"}
                        onChange={(e) => updateSelectedNode({ garduStatus: e.target.value as "Baru" | "Existing" })}
                        className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                      >
                        <option value="Baru">Gardu Baru (RAB)</option>
                        <option value="Existing">Gardu Eksisting</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Nama:</span>
                      <input
                        type="text"
                        value={selectedNode.namaGardu || ""}
                        onChange={(e) => updateSelectedNode({ namaGardu: e.target.value })}
                        placeholder="GD. KPG-..."
                        className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs w-28 outline-none focus:border-purple-500"
                      />
                    </div>

                    {selectedNode.garduStatus === "Existing" && (
                      <>
                        <label className="flex items-center gap-1 px-2 py-1 rounded border border-sky-200 bg-sky-50 text-[11px] font-bold text-sky-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedNode.upratingTrafo)}
                            onChange={(e) =>
                              updateSelectedNode({
                                upratingTrafo: e.target.checked,
                                trafoLamaKva: selectedNode.trafoLamaKva || 50,
                              })
                            }
                            className="accent-sky-600"
                          />
                          <span>Uprating</span>
                        </label>
                        {selectedNode.upratingTrafo && (
                          <div className="flex items-center gap-1.5">
                            <span className="text-sky-700 font-bold">Lama:</span>
                            <select
                              value={selectedNode.trafoLamaKva || 50}
                              onChange={(e) => updateSelectedNode({ trafoLamaKva: parseInt(e.target.value) })}
                              className="px-2 py-1 border border-sky-300 bg-sky-50 rounded font-semibold text-xs outline-none"
                            >
                              {getValidTrafoOptions(selectedNode.garduJenis || "Portal").map((opt) => {
                                const kvaNum = parseKva(opt);
                                return (
                                  <option key={opt} value={kvaNum}>
                                    {kvaNum} kVA
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                        )}
                      </>
                    )}

                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Jenis:</span>
                      <select
                        value={selectedNode.garduJenis || "Portal"}
                        onChange={(e) => {
                          const newJenis = e.target.value as any;
                          const curKva = selectedNode.trafoKva || 100;
                          const newKva = newJenis === "Cantol" && curKva > CANTOL_MAX_KVA ? 100 : curKva;
                          updateSelectedNode({ garduJenis: newJenis, trafoKva: newKva });
                        }}
                        className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                      >
                        <option value="Portal">Portal (2 Tiang)</option>
                        <option value="Cantol">Cantol (1 Tiang)</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Konst. T1:</span>
                      <select
                        value={selectedNode.konstruksi || "A1"}
                        onChange={(e) => updateSelectedNode({ konstruksi: e.target.value })}
                        className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                      >
                        {["A1", "A2", "A3", "A3 Pole", "A3 Branch", "B3", "2xA3", "FDE", "S", "LA", "BDL+DE", "Exist"].map((k) => (
                          <option key={k} value={k}>{k}</option>
                        ))}
                      </select>
                    </div>

                    {(selectedNode.garduJenis || "Portal") === "Portal" && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500 font-bold">Konst. T2:</span>
                        <select
                          value={selectedNode.garduPole2Konstruksi || ""}
                          onChange={(e) => updateSelectedNode({ garduPole2Konstruksi: e.target.value || undefined })}
                          className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                        >
                          <option value="">(Ikuti T1)</option>
                          {["A1", "A2", "A3", "A3 Pole", "A3 Branch", "B3", "2xA3", "FDE", "S", "LA", "BDL+DE"].map((k) => (
                            <option key={k} value={k}>{k}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Kapasitas Trafo:</span>
                      <select
                        value={selectedNode.trafoKva || 100}
                        onChange={(e) => updateSelectedNode({ trafoKva: parseInt(e.target.value) })}
                        className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                      >
                        {getValidTrafoOptions(selectedNode.garduJenis || "Portal").map((opt) => {
                          const kvaNum = parseKva(opt);
                          return (
                            <option key={opt} value={kvaNum}>
                              {kvaNum} kVA {kvaNum === 100 ? "(Standar)" : ""}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div className="flex items-center gap-1">
                      <span className="text-slate-500 font-bold ml-1">Rot:</span>
                      <input
                        type="number"
                        min={0}
                        max={360}
                        step={15}
                        value={Math.round(selectedNode.rotationDeg || 0)}
                        onChange={(e) => updateSelectedNode({ rotationDeg: parseInt(e.target.value) || 0 })}
                        className="w-14 px-1 py-0.5 border border-slate-300 rounded font-mono font-bold text-xs"
                      />
                      <span className="text-slate-500 font-bold">°</span>
                      <button
                        type="button"
                        onClick={() => updateSelectedNode({ rotationDeg: 0 })}
                        className="px-1.5 py-0.5 text-[10px] font-bold bg-slate-100 hover:bg-slate-200 rounded"
                        title="Set 0° (Horizontal)"
                      >
                        0°
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSelectedNode({ rotationDeg: 90 })}
                        className="px-1.5 py-0.5 text-[10px] font-bold bg-slate-100 hover:bg-slate-200 rounded"
                        title="Set 90° (Vertikal)"
                      >
                        90°
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <span className="text-slate-500 font-bold ml-1">Offset:</span>
                      <span className="text-[10px] text-slate-400">X</span>
                      <input
                        type="number"
                        value={selectedNode.offsetX || 0}
                        onChange={(e) => updateSelectedNode({ offsetX: parseInt(e.target.value) || 0 })}
                        className="w-12 px-1 py-0.5 border border-slate-300 rounded font-mono font-bold text-xs"
                      />
                      <span className="text-[10px] text-slate-400">Y</span>
                      <input
                        type="number"
                        value={selectedNode.offsetY || 0}
                        onChange={(e) => updateSelectedNode({ offsetY: parseInt(e.target.value) || 0 })}
                        className="w-12 px-1 py-0.5 border border-slate-300 rounded font-mono font-bold text-xs"
                      />
                      {(selectedNode.offsetX || selectedNode.offsetY) ? (
                        <button
                          type="button"
                          onClick={() => updateSelectedNode({ offsetX: 0, offsetY: 0 })}
                          className="px-1.5 py-0.5 text-[10px] font-bold text-purple-700 hover:bg-purple-100 rounded"
                          title="Reset ke titik pusat tiang"
                        >
                          Reset
                        </button>
                      ) : null}
                    </div>
                  </>
                )}

                {/* Atribut Box APP */}
                {selectedNode.type === "box-app" && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-slate-500 font-bold">Status:</span>
                    <select
                      value={selectedNode.boxStatus || "Baru"}
                      onChange={(e) => {
                        const st = e.target.value as "Baru" | "Existing" | "Perubahan Daya";
                        updateSelectedNode({
                          boxStatus: st,
                          ...(st === "Perubahan Daya"
                            ? {
                                boxOldKva: selectedNode.boxOldKva || 23,
                                boxOldType: selectedNode.boxOldType || "Langsung Tanpa MCB (23-41.5 kVA)",
                                boxOldDudukan: selectedNode.boxOldDudukan || selectedNode.boxDudukan || "Tiang",
                                boxBongkarRangkaLama: selectedNode.boxBongkarRangkaLama !== false,
                                boxPasangRangkaBaru: selectedNode.boxPasangRangkaBaru !== false,
                              }
                            : {}),
                        });
                      }}
                      className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                    >
                      <option value="Baru">Pasang Baru</option>
                      <option value="Perubahan Daya">Perubahan Daya (PD)</option>
                      <option value="Existing">Eksisting</option>
                    </select>
                    {selectedNode.boxStatus === "Perubahan Daya" && (
                      <>
                        <span className="text-amber-700 font-bold ml-1">Daya Lama:</span>
                        <select
                          value={selectedNode.boxOldKva || 23}
                          onChange={(e) => {
                            const kv = parseFloat(e.target.value);
                            const tp =
                              kv >= 200
                                ? "Pengukuran TM"
                                : kv >= 53
                                ? "Tidak Langsung MCCB (53-197 kVA)"
                                : Math.abs(kv - 41.5) < 0.01
                                ? "Langsung MCCB 41.5 kVA"
                                : "Langsung Tanpa MCB (23-41.5 kVA)";
                            updateSelectedNode({ boxOldKva: kv, boxOldType: tp });
                          }}
                          className="px-2 py-1 border border-amber-300 bg-amber-50 rounded font-semibold text-xs outline-none"
                        >
                          <option value={23}>23 s/d 41,5 kVA (Tanpa MCB)</option>
                          <option value={41.5}>41,5 kVA (MCCB)</option>
                          <option value={197}>53 s/d 197 kVA (Tidak Langsung MCCB)</option>
                          <option value={240}>Pengukuran TM</option>
                        </select>
                      </>
                    )}
                    <span className="text-slate-500 font-bold ml-1">
                      {selectedNode.boxStatus === "Perubahan Daya" ? "Daya Baru:" : "Daya APP:"}
                    </span>
                    <select
                      value={selectedNode.boxKva || 41.5}
                      onChange={(e) => {
                        const kv = parseFloat(e.target.value);
                        const tp =
                          kv >= 200
                            ? "Pengukuran TM"
                            : kv >= 53
                            ? "Tidak Langsung MCCB (53-197 kVA)"
                            : Math.abs(kv - 41.5) < 0.01
                            ? "Langsung MCCB 41.5 kVA"
                            : "Langsung Tanpa MCB (23-41.5 kVA)";
                        updateSelectedNode({ boxKva: kv, boxType: tp });
                      }}
                      className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                    >
                      <option value={23}>23 s/d 41,5 kVA (Tanpa MCB)</option>
                      <option value={41.5}>41,5 kVA (MCCB)</option>
                      <option value={197}>53 s/d 197 kVA (Tidak Langsung MCCB)</option>
                      <option value={240}>Pengukuran TM</option>
                    </select>
                    <span className="text-slate-500 font-bold ml-1">Dudukan:</span>
                    <select
                      value={selectedNode.boxDudukan || "Tiang"}
                      onChange={(e) => updateSelectedNode({ boxDudukan: e.target.value as "Tiang" | "Tembok" | "Tanpa Rangka" })}
                      className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                    >
                      <option value="Tiang">Tiang</option>
                      <option value="Tembok">Tembok</option>
                      <option value="Tanpa Rangka">Tanpa Rangka</option>
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* INSPECTOR UNTUK KABEL (EDGE) */}
            {selectedEdge && (
              <div className="flex items-center gap-4 flex-wrap flex-1 text-xs">
                <span className="font-black text-slate-800 uppercase tracking-tight">
                  Atribut {selectedEdge.type === "kabel-existing" ? "Kabel Exist" : selectedEdge.jenisJaringan || "SUTM"}:
                </span>

                <div className="flex items-center gap-1.5 bg-emerald-50 px-2 py-1 rounded border border-emerald-200">
                  <span className="text-emerald-800 font-bold">Panjang (Meter):</span>
                  <input
                    type="number"
                    min={1}
                    value={selectedEdge.lengthM || 0}
                    onChange={(e) => updateSelectedEdge({ lengthM: parseFloat(e.target.value) || 0, geoLengthM: undefined })}
                    className="px-2 py-0.5 border border-emerald-300 rounded font-mono font-bold text-xs w-20 outline-none"
                  />
                  <span className="font-bold text-emerald-800">m</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 font-bold">Jaringan:</span>
                  <select
                    value={selectedEdge.jenisJaringan || "SUTM"}
                    onChange={(e) => updateSelectedEdge({ jenisJaringan: e.target.value })}
                    className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                  >
                    <option value="SUTM">SUTM (Saluran Udara TM)</option>
                    <option value="SKUTR">SKUTR (Saluran Kabel Udara TR)</option>
                    <option value="SKUTM">SKUTM (Kabel Udara TM / MVTIC)</option>
                    <option value="SKTM">SKTM (Kabel Tanah TM)</option>
                    <option value="SKTR">SKTR (Kabel Tanah TR)</option>
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 font-bold">Konduktor:</span>
                  <select
                    value={selectedEdge.konduktorJenis || "AAAC/S"}
                    onChange={(e) => updateSelectedEdge({ konduktorJenis: e.target.value as any })}
                    className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                  >
                    <option value="AAAC/S">AAAC/S (Semi Isolasi)</option>
                    <option value="AAAC">AAAC (Telanjang)</option>
                    <option value="MVTIC">MVTIC (SKUTM Udara)</option>
                    <option value="NA2XSEYBY">NA2XSEYBY (Kabel Tanah)</option>
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 font-bold">Ukuran:</span>
                  <select
                    value={selectedEdge.kondukturUkuran || 70}
                    onChange={(e) => updateSelectedEdge({ kondukturUkuran: parseInt(e.target.value) })}
                    className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs outline-none"
                  >
                    <option value={70}>70 mm² (Standar KHS)</option>
                    <option value={150}>150 mm²</option>
                    <option value={240}>240 mm²</option>
                    <option value={50}>50 mm²</option>
                    <option value={95}>95 mm²</option>
                    <option value={120}>120 mm²</option>
                  </select>
                </div>
              </div>
            )}

            {/* INSPECTOR UNTUK OBSTACLE (BANGUNAN & JALAN) */}
            {selectedObstacle && (
              <div className="flex items-center gap-3 flex-wrap flex-1 text-xs">
                <span className="font-black text-amber-900 uppercase tracking-tight flex items-center gap-1.5">
                  <span>{selectedObstacle.obstacleType === "building" ? "🏠" : selectedObstacle.obstacleType === "fence" ? "🚧" : selectedObstacle.obstacleType === "note" ? "📝" : selectedObstacle.obstacleType === "shape" ? "✏️" : "🛣️"}</span>
                  Atribut {selectedObstacle.obstacleType === "building" ? "Bangunan" : (selectedObstacle.obstacleType === "road" ? "Jalan Raya" : selectedObstacle.obstacleType === "fence" ? "Pagar" : selectedObstacle.obstacleType === "note" ? "Catatan" : selectedObstacle.obstacleType === "shape" ? `Simbol ${SHAPE_KIND_LABELS[selectedObstacle.shapeKind || "arrow"]}` : "Gang")}:
                </span>

                {selectedObstacle.obstacleType === "note" ? (
                  <div className="flex items-start gap-1.5">
                    <span className="text-slate-500 font-bold mt-1">Isi Catatan:</span>
                    <textarea
                      ref={noteTextareaRef}
                      value={selectedObstacle.text || ""}
                      onChange={(e) => updateSelectedObstacle({ text: e.target.value })}
                      placeholder="Tulis catatan..."
                      rows={3}
                      className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs w-56 outline-none focus:border-amber-500"
                    />
                    <div className="flex items-center gap-1 mt-1">
                      {NOTE_BG_COLORS.map(({ color: c, label }) => (
                        <button
                          key={c}
                          title={label}
                          onClick={() => updateSelectedObstacle({ color: c })}
                          className={`w-4 h-4 rounded-full border-2 cursor-pointer flex items-center justify-center text-[8px] font-black text-slate-500 ${(selectedObstacle.color || "#fde047") === c ? "border-slate-900" : "border-slate-300"}`}
                          style={{ backgroundColor: c === "none" ? "#ffffff" : c }}
                        >
                          {c === "none" ? "T" : ""}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : selectedObstacle.obstacleType === "shape" ? (
                  <>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Teks:</span>
                      <input
                        type="text"
                        value={selectedObstacle.label || ""}
                        onChange={(e) => updateSelectedObstacle({ label: e.target.value })}
                        placeholder={isLineShapeKind(selectedObstacle.shapeKind) ? "e.g. Arah ke Gardu, ±35 m" : "e.g. Area Rencana, Lahan Warga"}
                        className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs w-44 outline-none focus:border-sky-500"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Garis:</span>
                      <div className="flex items-center gap-1">
                        {ANNOTATION_STROKE_COLORS.map((c) => (
                          <button
                            key={c}
                            onClick={() => updateSelectedObstacle({ strokeColor: c })}
                            className={`w-4 h-4 rounded-full border-2 cursor-pointer ${(selectedObstacle.strokeColor || "#0f172a") === c ? "border-amber-400 scale-125" : "border-white"}`}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                      <select
                        value={selectedObstacle.strokeWidth || 2}
                        onChange={(e) => updateSelectedObstacle({ strokeWidth: parseFloat(e.target.value) || 2 })}
                        className="px-1 py-0.5 border border-slate-300 rounded text-xs font-bold"
                        title="Tebal garis"
                      >
                        {[1, 1.5, 2, 3, 4, 6].map((w) => (
                          <option key={w} value={w}>{w}px</option>
                        ))}
                      </select>
                      <label className="flex items-center gap-1 cursor-pointer font-bold text-slate-600">
                        <input
                          type="checkbox"
                          checked={!!selectedObstacle.dashed}
                          onChange={(e) => updateSelectedObstacle({ dashed: e.target.checked })}
                        />
                        Putus-putus
                      </label>
                    </div>
                    {isLineShapeKind(selectedObstacle.shapeKind) ? (
                      <div className="flex items-center gap-1">
                        <select
                          value={selectedObstacle.shapeKind}
                          onChange={(e) => updateSelectedObstacle({ shapeKind: e.target.value as AnnotationShapeKind })}
                          className="px-1 py-0.5 border border-slate-300 rounded text-xs font-bold"
                          title="Jenis ujung garis"
                        >
                          <option value="line">Garis</option>
                          <option value="arrow">Panah</option>
                          <option value="double-arrow">Panah 2 Arah</option>
                        </select>
                        <button
                          onClick={() => updateSelectedObstacle({ points: [...(selectedObstacle.points || [])].reverse() })}
                          className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-xs font-bold cursor-pointer"
                          title="Balik arah panah"
                        >
                          ⇄ Balik Arah
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500 font-bold">Isi:</span>
                        <div className="flex items-center gap-1">
                          {ANNOTATION_FILL_COLORS.map((c) => (
                            <button
                              key={c}
                              title={c === "none" ? "Transparan" : c}
                              onClick={() => updateSelectedObstacle({ fillColor: c })}
                              className={`w-4 h-4 rounded border-2 cursor-pointer text-[8px] font-black text-red-500 flex items-center justify-center ${(selectedObstacle.fillColor || "none") === c ? "border-amber-400 scale-125" : "border-slate-300"}`}
                              style={{ backgroundColor: c === "none" ? "#ffffff" : c }}
                            >
                              {c === "none" ? "∅" : ""}
                            </button>
                          ))}
                        </div>
                        <select
                          value={selectedObstacle.shapeKind}
                          onChange={(e) => updateSelectedObstacle({ shapeKind: e.target.value as AnnotationShapeKind })}
                          className="px-1 py-0.5 border border-slate-300 rounded text-xs font-bold"
                        >
                          <option value="rect">Kotak</option>
                          <option value="ellipse">Elips</option>
                        </select>
                      </div>
                    )}
                  </>
                ) : (
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 font-bold">Nama/Label:</span>
                  <input
                    type="text"
                    value={selectedObstacle.label || ""}
                    onChange={(e) => updateSelectedObstacle({ label: e.target.value })}
                    placeholder="e.g. Rumah Warga, Ruko, Gudang"
                    className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs w-40 outline-none focus:border-amber-500"
                  />
                </div>
                )}

                {/* Bangunan (Warna Atap, Ukuran P x L, Rotasi) */}
                {selectedObstacle.obstacleType === "building" && (
                  <>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Warna Atap:</span>
                      <div className="flex items-center gap-1">
                        {[
                          { label: "Oranye / Terakota", color: "#ea580c" },
                          { label: "Coklat Bata", color: "#b45309" },
                          { label: "Abu-abu Slate", color: "#475569" },
                          { label: "Biru Genteng", color: "#0284c7" },
                          { label: "Hijau Atap", color: "#15803d" },
                        ].map(p => (
                          <button
                            key={p.color}
                            type="button"
                            onClick={() => updateSelectedObstacle({ color: p.color })}
                            className={`w-4 h-4 rounded-full border-2 transition cursor-pointer ${
                              (selectedObstacle.color || "#ea580c") === p.color ? "border-slate-900 scale-125 shadow-xs ring-1 ring-amber-400" : "border-white hover:scale-110"
                            }`}
                            style={{ backgroundColor: p.color }}
                            title={p.label}
                          />
                        ))}
                        <input
                          type="color"
                          value={selectedObstacle.color || "#ea580c"}
                          onChange={(e) => updateSelectedObstacle({ color: e.target.value })}
                          className="w-5 h-5 p-0 border-0 rounded cursor-pointer ml-1"
                          title="Warna Kustom"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Ukuran:</span>
                      <span className="text-[10px] text-slate-400 font-bold">P</span>
                      <input
                        type="number"
                        min={20}
                        max={600}
                        step={5}
                        value={selectedObstacle.width || 80}
                        onChange={(e) => updateSelectedObstacle({ width: Math.max(20, parseInt(e.target.value) || 80) })}
                        className="w-12 px-1.5 py-0.5 border border-slate-300 rounded font-mono font-bold text-xs"
                      />
                      <span className="text-[10px] text-slate-400 font-bold">L</span>
                      <input
                        type="number"
                        min={20}
                        max={600}
                        step={5}
                        value={selectedObstacle.height || 50}
                        onChange={(e) => updateSelectedObstacle({ height: Math.max(20, parseInt(e.target.value) || 50) })}
                        className="w-12 px-1.5 py-0.5 border border-slate-300 rounded font-mono font-bold text-xs"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 font-bold">Rotasi:</span>
                      <input
                        type="number"
                        min={0}
                        max={360}
                        step={15}
                        value={Math.round(selectedObstacle.rotationDeg || 0)}
                        onChange={(e) => updateSelectedObstacle({ rotationDeg: parseInt(e.target.value) || 0 })}
                        className="w-14 px-1.5 py-0.5 border border-slate-300 rounded font-mono font-bold text-xs"
                      />
                      <span className="text-slate-500 font-bold">°</span>
                      <button
                        type="button"
                        onClick={() => updateSelectedObstacle({ rotationDeg: 0 })}
                        className="px-1.5 py-0.5 text-[10px] font-bold bg-slate-100 hover:bg-slate-200 rounded"
                        title="Set 0°"
                      >
                        0°
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSelectedObstacle({ rotationDeg: 90 })}
                        className="px-1.5 py-0.5 text-[10px] font-bold bg-slate-100 hover:bg-slate-200 rounded"
                        title="Set 90°"
                      >
                        90°
                      </button>
                    </div>
                  </>
                )}

                {/* Jalan Raya & Gang (Lebar Jalur) */}
                {(selectedObstacle.obstacleType === "road" || selectedObstacle.obstacleType === "alley" || selectedObstacle.obstacleType === "fence") && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-500 font-bold">Lebar Jalur:</span>
                    <input
                      type="number"
                      min={5}
                      max={60}
                      value={selectedObstacle.roadWidth || (selectedObstacle.obstacleType === "road" ? 24 : 10)}
                      onChange={(e) => updateSelectedObstacle({ roadWidth: Math.max(5, parseInt(e.target.value) || 10) })}
                      className="w-14 px-1.5 py-0.5 border border-slate-300 rounded font-mono font-bold text-xs"
                    />
                    <span className="text-slate-400">px</span>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={() => {
                  if (selectedObstacleId) {
                    pushState({
                      ...schematic,
                      obstacles: (schematic.obstacles || []).filter(o => o.id !== selectedObstacleId),
                    });
                    setSelectedObstacleId(null);
                  } else {
                    setIsConfirmDeleteOpen(true);
                  }
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-bold text-red-600 hover:bg-red-50 border border-red-200 transition cursor-pointer"
              >
                Hapus
              </button>
              <button
                onClick={handleClearSelection}
                className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-100 border border-slate-300 transition cursor-pointer"
              >
                Selesai
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ─── Modal Konfirmasi Bulk Delete ─── */}
      {isConfirmDeleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center text-xl mx-auto mb-3 font-bold">
              ⚠️
            </div>
            <h3 className="text-base font-black text-slate-900 text-center mb-1">
              Hapus {totalSelectedCount} Item Terpilih?
            </h3>
            <p className="text-xs text-slate-600 text-center mb-4 leading-relaxed">
              {selectedNodes.length > 0 && <span>{selectedNodes.length} simbol</span>}
              {selectedNodes.length > 0 && selectedEdges.length > 0 && <span> dan </span>}
              {selectedEdges.length > 0 && <span>{selectedEdges.length} segmen kabel</span>}
              {" akan dihapus dari kanvas skematik. Aksi ini dapat di-Undo (Ctrl+Z) dalam 1 langkah."}
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsConfirmDeleteOpen(false)}
                className="flex-1 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                onClick={handleExecuteBulkDelete}
                className="flex-1 py-2 rounded-xl text-xs font-bold text-white bg-red-600 hover:bg-red-700 transition cursor-pointer shadow-md"
              >
                Ya, Hapus Semua
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal Bulk Edit Atribut ─── */}
      {isBulkEditOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl p-5 max-w-md w-full shadow-2xl border border-slate-200 animate-in zoom-in-95 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <div className="flex items-center gap-2">
                <span className="text-lg">✏️</span>
                <div>
                  <h3 className="text-sm font-black text-slate-900">Edit Atribut Massal</h3>
                  <p className="text-[11px] text-slate-500">{totalSelectedCount} item terpilih akan diperbarui sekaligus</p>
                </div>
              </div>
              <button
                onClick={() => setIsBulkEditOpen(false)}
                className="text-slate-400 hover:text-slate-700 font-bold text-sm p-1"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              {/* Form Atribut Tiang (jika ada tiang terselect) */}
              {breakdown.tiangCount > 0 && (
                <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-amber-900 uppercase tracking-tight flex items-center gap-1.5">
                      <span>🏷️</span> Atribut Tiang ({breakdown.tiangCount} item)
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label htmlFor="bulk-material-select" className="block text-[10px] font-bold text-slate-600 mb-1">Material Tiang:</label>
                      <select
                        id="bulk-material-select"
                        value={bulkForm.materialTiang}
                        onChange={(e) => {
                          const newMat = e.target.value;
                          if (!newMat) {
                            setBulkForm({ ...bulkForm, materialTiang: "" });
                          } else {
                            const curH = bulkForm.tinggiTiang ? parseInt(bulkForm.tinggiTiang) : undefined;
                            const curK = bulkForm.kekuatanTiang ? parseInt(bulkForm.kekuatanTiang) : undefined;
                            const valid = handleTiangMaterialChange(newMat, curH, curK);
                            setBulkForm({
                              ...bulkForm,
                              materialTiang: newMat,
                              tinggiTiang: curH ? String(valid.tinggi) : bulkForm.tinggiTiang,
                              kekuatanTiang: curK ? String(valid.kekuatan) : bulkForm.kekuatanTiang,
                            });
                          }
                        }}
                        className="w-full px-2 py-1.5 bg-white border border-amber-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Biarkan Tidak Diubah)</option>
                        <option value="Beton">Tiang Beton</option>
                        <option value="Baja">Tiang Baja</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="bulk-tinggi-select" className="block text-[10px] font-bold text-slate-600 mb-1">Tinggi Tiang:</label>
                      <select
                        id="bulk-tinggi-select"
                        value={bulkForm.tinggiTiang}
                        onChange={(e) => {
                          const newHStr = e.target.value;
                          if (!newHStr) {
                            setBulkForm({ ...bulkForm, tinggiTiang: "" });
                          } else {
                            const newH = parseInt(newHStr);
                            const mat = bulkForm.materialTiang || "Beton";
                            const curK = bulkForm.kekuatanTiang ? parseInt(bulkForm.kekuatanTiang) : undefined;
                            const valid = handleTiangTinggiChange(newH, mat, curK);
                            setBulkForm({
                              ...bulkForm,
                              tinggiTiang: newHStr,
                              kekuatanTiang: curK ? String(valid.kekuatan) : bulkForm.kekuatanTiang,
                            });
                          }
                        }}
                        className="w-full px-2 py-1.5 bg-white border border-amber-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Biarkan Tidak Diubah)</option>
                        {getValidTinggiTiang(bulkForm.materialTiang || "Beton").map(h => (
                          <option key={h} value={String(h)}>{h} Meter</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="bulk-kekuatan-select" className="block text-[10px] font-bold text-slate-600 mb-1">Kekuatan (daN):</label>
                      <select
                        id="bulk-kekuatan-select"
                        value={bulkForm.kekuatanTiang}
                        onChange={(e) => setBulkForm({ ...bulkForm, kekuatanTiang: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-amber-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Biarkan Tidak Diubah)</option>
                        {getValidKekuatanTiang(
                          bulkForm.materialTiang || "Beton",
                          bulkForm.tinggiTiang ? parseInt(bulkForm.tinggiTiang) : 12
                        ).map(k => (
                          <option key={k} value={String(k)}>{k} daN</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Posisi Tiang:</label>
                      <select
                        value={bulkForm.posisiTiang}
                        onChange={(e) => setBulkForm({ ...bulkForm, posisiTiang: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-amber-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Biarkan Tidak Diubah)</option>
                        <option value="Tumpu">Tumpu</option>
                        <option value="Sudut">Sudut</option>
                        <option value="Awal">Awal</option>
                        <option value="Akhir">Akhir</option>
                        <option value="Penegang">Penegang</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Form Atribut Gardu (jika ada gardu terselect) */}
              {breakdown.garduCount > 0 && (
                <div className="bg-purple-50/70 border border-purple-200/80 rounded-xl p-3 space-y-2.5">
                  <span className="text-xs font-black text-purple-900 uppercase tracking-tight flex items-center gap-1.5">
                    <span>⚡</span> Atribut Gardu ({breakdown.garduCount} item)
                  </span>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Jenis Gardu:</label>
                      <select
                        value={bulkForm.garduJenis}
                        onChange={(e) => setBulkForm({ ...bulkForm, garduJenis: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-purple-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Biarkan Tidak Diubah)</option>
                        <option value="Portal">Portal (2 Tiang)</option>
                        <option value="Cantol">Cantol (1 Tiang)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Kapasitas Trafo:</label>
                      <select
                        value={bulkForm.trafoKva}
                        onChange={(e) => setBulkForm({ ...bulkForm, trafoKva: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-purple-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Biarkan Tidak Diubah)</option>
                        <option value="25">25 kVA</option>
                        <option value="50">50 kVA</option>
                        <option value="100">100 kVA (Standar)</option>
                        <option value="160">160 kVA</option>
                        <option value="200">200 kVA</option>
                        <option value="250">250 kVA</option>
                        <option value="400">400 kVA</option>
                        <option value="630">630 kVA</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Form Atribut Kabel (jika ada kabel terselect) */}
              {breakdown.cableCount > 0 && (
                <div className="bg-blue-50/70 border border-blue-200/80 rounded-xl p-3 space-y-2.5">
                  <span className="text-xs font-black text-blue-900 uppercase tracking-tight flex items-center gap-1.5">
                    <span>🔌</span> Atribut Kabel ({breakdown.cableCount} segmen)
                  </span>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Jaringan:</label>
                      <select
                        value={bulkForm.jenisJaringan}
                        onChange={(e) => setBulkForm({ ...bulkForm, jenisJaringan: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-blue-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Tidak Diubah)</option>
                        <option value="SUTM">SUTM (Saluran Udara TM)</option>
                        <option value="SKUTR">SKUTR (Saluran Kabel Udara TR)</option>
                        <option value="SKUTM">SKUTM (Kabel Udara TM / MVTIC)</option>
                        <option value="SKTM">SKTM (Kabel Tanah TM)</option>
                        <option value="SKTR">SKTR (Kabel Tanah TR)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Konduktor:</label>
                      <select
                        value={bulkForm.konduktorJenis}
                        onChange={(e) => setBulkForm({ ...bulkForm, konduktorJenis: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-blue-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Tidak Diubah)</option>
                        <option value="AAAC/S">AAAC/S</option>
                        <option value="AAAC">AAAC</option>
                        <option value="MVTIC">MVTIC</option>
                        <option value="NA2XSEYBY">NA2XSEYBY</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Ukuran:</label>
                      <select
                        value={bulkForm.kondukturUkuran}
                        onChange={(e) => setBulkForm({ ...bulkForm, kondukturUkuran: e.target.value })}
                        className="w-full px-2 py-1.5 bg-white border border-blue-300 rounded-lg text-xs font-medium outline-none"
                      >
                        <option value="">(Tidak Diubah)</option>
                        <option value="70">70 mm²</option>
                        <option value="150">150 mm²</option>
                        <option value="240">240 mm²</option>
                        <option value="50">50 mm²</option>
                        <option value="95">95 mm²</option>
                        <option value="120">120 mm²</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 pt-4 mt-4 border-t border-slate-200">
              <button
                onClick={() => setIsBulkEditOpen(false)}
                className="flex-1 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                onClick={handleExecuteBulkEdit}
                className="flex-1 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition cursor-pointer shadow-md"
              >
                Terapkan Perubahan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default SchematicCanvas;
