"use client";

import { Fragment, useEffect, useRef } from "react";
import { Marker, useMap } from "react-leaflet";
import L from "leaflet";
import type { MapNote } from "../../types/spark";
import { DEFAULT_NOTE_OFFSET, getMapNoteStyle, getMapNoteWorkMeta } from "../../lib/mapNoteStyles";
import { formatMapNoteSummaryLine, sanitizeNoteTargetLabel } from "../../lib/rab/specialWorkRab";

interface Props {
  notes: MapNote[];
  visible: boolean;
  editMode: string | null;
  connectMode: boolean;
  onSelectNote: (noteId: string) => void;
  onDeleteNote: (noteId: string) => void;
  onStartDragOffset: (noteId: string) => void;
  onDragNoteOffset: (noteId: string, offsetX: number, offsetY: number) => void;
  onMoveNoteAnchor: (noteId: string, lat: number, lng: number) => void;
}

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface DragBoxState {
  noteId: string;
  pointerId: number;
  startX: number;
  startY: number;
  initOffX: number;
  initOffY: number;
  moved: boolean;
  committedHistory: boolean;
  isDeleteBtn: boolean;
}

export default function MapNotesRenderer({
  notes,
  visible,
  editMode,
  connectMode,
  onSelectNote,
  onDeleteNote,
  onStartDragOffset,
  onDragNoteOffset,
  onMoveNoteAnchor,
}: Props) {
  const map = useMap();
  const notesRef = useRef(notes);
  const callbacksRef = useRef({
    onSelectNote,
    onDeleteNote,
    onStartDragOffset,
    onDragNoteOffset,
  });

  useEffect(() => {
    notesRef.current = notes;
    callbacksRef.current = {
      onSelectNote,
      onDeleteNote,
      onStartDragOffset,
      onDragNoteOffset,
    };
  }, [notes, onSelectNote, onDeleteNote, onStartDragOffset, onDragNoteOffset]);

  const dragStateRef = useRef<DragBoxState | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const onPointerMove = (ev: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state || ev.pointerId !== state.pointerId) return;

      const dx = ev.clientX - state.startX;
      const dy = ev.clientY - state.startY;
      if (!state.moved && Math.hypot(dx, dy) < 5) return;

      if (!state.moved) {
        state.moved = true;
        if (!state.committedHistory) {
          state.committedHistory = true;
          callbacksRef.current.onStartDragOffset(state.noteId);
        }
        map.getContainer().style.cursor = "grabbing";
      }

      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      const nextX = Math.round(state.initOffX + dx);
      const nextY = Math.round(state.initOffY + dy);
      rafRef.current = requestAnimationFrame(() => {
        callbacksRef.current.onDragNoteOffset(state.noteId, nextX, nextY);
      });
    };

    const finishPointer = (ev: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state || ev.pointerId !== state.pointerId) return;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);

      dragStateRef.current = null;
      map.dragging.enable();
      map.getContainer().style.cursor = "";

      if (!state.moved) {
        if (state.isDeleteBtn) {
          callbacksRef.current.onDeleteNote(state.noteId);
        } else {
          callbacksRef.current.onSelectNote(state.noteId);
        }
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finishPointer);
    window.addEventListener("pointercancel", finishPointer);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finishPointer);
      window.removeEventListener("pointercancel", finishPointer);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [map]);

  const bindBoxMarkerElement = (marker: L.Marker | null, noteId: string) => {
    if (!marker) return;
    const el = marker.getElement();
    if (!el) return;
    el.dataset.noteId = noteId;
    if (el.dataset.sparkNoteBound === "1") return;
    el.dataset.sparkNoteBound = "1";

    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);

    el.addEventListener("pointerdown", (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      const boxCard = target?.closest(".note-box-card");
      if (!boxCard || ev.button !== 0) return;

      const currentNoteId = el.dataset.noteId;
      if (!currentNoteId) return;
      const currentNote = notesRef.current.find((n) => n.id === currentNoteId);
      if (!currentNote) return;

      ev.preventDefault();
      ev.stopPropagation();
      map.dragging.disable();

      dragStateRef.current = {
        noteId: currentNoteId,
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        initOffX: currentNote.offsetX ?? DEFAULT_NOTE_OFFSET.offsetX,
        initOffY: currentNote.offsetY ?? DEFAULT_NOTE_OFFSET.offsetY,
        moved: false,
        committedHistory: false,
        isDeleteBtn: Boolean(target?.closest(".note-delete-btn")),
      };
    });
  };

  if (!visible || notes.length === 0) return null;

  const isAnchorDraggable = !connectMode && editMode !== "delete";

  return (
    <>
      {notes.map((note) => {
        const style = getMapNoteStyle(note.color);
        const offX = note.offsetX ?? DEFAULT_NOTE_OFFSET.offsetX;
        const offY = note.offsetY ?? DEFAULT_NOTE_OFFSET.offsetY;

        // Hitung vektor garis panah dari box (offX, offY) menuju titik jangkar (0, 0)
        const dist = Math.hypot(offX, offY);
        const ux = dist > 1 ? offX / dist : 0.707;
        const uy = dist > 1 ? offY / dist : -0.707;
        const px = -uy;
        const py = ux;

        const tipDist = 7;
        const baseDist = 14;
        const tipX = ux * tipDist;
        const tipY = uy * tipDist;
        const baseX = ux * baseDist;
        const baseY = uy * baseDist;
        const wingHalf = 4.2;
        const w1x = baseX + px * wingHalf;
        const w1y = baseY + py * wingHalf;
        const w2x = baseX - px * wingHalf;
        const w2y = baseY - py * wingHalf;

        const leaderSvg =
          dist > 14
            ? `<svg width="2" height="2" viewBox="-1 -1 2 2" style="position:absolute;left:0;top:0;width:2px;height:2px;overflow:visible;pointer-events:none;z-index:1;">
                 <line x1="${offX}" y1="${offY}" x2="${baseX.toFixed(1)}" y2="${baseY.toFixed(1)}" stroke="#ffffff" stroke-width="4.2" stroke-linecap="round" stroke-opacity="0.92" />
                 <line x1="${offX}" y1="${offY}" x2="${baseX.toFixed(1)}" y2="${baseY.toFixed(1)}" stroke="${style.borderHex}" stroke-width="2.2" stroke-linecap="round" />
                 <polygon points="${tipX.toFixed(1)},${tipY.toFixed(1)} ${w1x.toFixed(1)},${w1y.toFixed(1)} ${w2x.toFixed(1)},${w2y.toFixed(1)}" fill="${style.borderHex}" stroke="#ffffff" stroke-width="1" stroke-linejoin="round" />
               </svg>`
            : "";

        const safeText = escapeHtml(note.text);
        const cleanTarget = sanitizeNoteTargetLabel(note.targetLabel);
        const safeTarget = cleanTarget ? escapeHtml(cleanTarget) : "";

        const boxIcon = L.divIcon({
          className: "spark-note-interactive bg-transparent border-0",
          html: `
            <div style="position:relative;width:0;height:0;overflow:visible;">
              ${leaderSvg}
              <div
                class="spark-note-interactive note-box-card"
                title="Drag untuk geser box • Klik untuk edit catatan"
                style="
                  position:absolute;
                  left:${offX}px;
                  top:${offY}px;
                  transform:translate(-50%,-50%);
                  z-index:5;
                  min-width:130px;
                  max-width:230px;
                  width:max-content;
                  background:${style.bgHex};
                  border:2px solid ${style.borderHex};
                  color:${style.textHex};
                  border-radius:10px;
                  padding:6px 9px 7px 9px;
                  box-shadow:0 6px 18px rgba(15,23,42,0.28), 0 0 0 1px rgba(255,255,255,0.65);
                  cursor:grab;
                  pointer-events:auto;
                  user-select:none;
                  touch-action:none;
                  font-family:system-ui,-apple-system,sans-serif;
                "
              >
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
                  <span style="
                    display:inline-flex;
                    align-items:center;
                    gap:4px;
                    background:${style.badgeBgHex};
                    color:${style.badgeTextHex};
                    font-size:9px;
                    font-weight:800;
                    letter-spacing:0.05em;
                    padding:1px 6px;
                    border-radius:9999px;
                    line-height:1.4;
                  ">
                    ${note.workType === "outlet-baru" ? "⚡ OUTLET BARU" : note.workType === "rehab-inlet" ? "🔧 REHAB INLET" : note.workType === "rehab-phbtr" ? "🔩 REHAB PHB TR" : `📝 ${style.shortLabel}`}
                  </span>
                  <button
                    type="button"
                    class="note-delete-btn"
                    title="Hapus catatan"
                    style="
                      width:16px;
                      height:16px;
                      border-radius:9999px;
                      border:none;
                      background:rgba(15,23,42,0.1);
                      color:${style.textHex};
                      font-size:10px;
                      font-weight:800;
                      display:inline-flex;
                      align-items:center;
                      justify-content:center;
                      cursor:pointer;
                      line-height:1;
                      flex-shrink:0;
                    "
                  >✕</button>
                </div>
                ${
                  safeTarget
                    ? `<div style="font-size:9.5px;font-weight:700;color:${style.accentHex};margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:205px;">📍 ${safeTarget}</div>`
                    : ""
                }
                <div style="
                  font-size:11.5px;
                  font-weight:700;
                  line-height:1.35;
                  white-space:pre-wrap;
                  word-break:break-word;
                  color:#0f172a;
                ">${safeText}</div>
                ${(() => {
                  const summary = formatMapNoteSummaryLine(note);
                  if (!summary) return "";
                  const safeSum = escapeHtml(summary);
                  return `<div style="margin-top:3px;padding:2px 5px;border-radius:4px;background:rgba(255,255,255,0.72);font-size:9.5px;font-weight:800;color:${style.textHex};line-height:1.3;">📊 RAB: ${safeSum}</div>`;
                })()}
              </div>
            </div>
          `,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });

        const workMeta = getMapNoteWorkMeta(note.workType);
        const isSpecialWork =
          note.workType === "outlet-baru" || note.workType === "rehab-inlet" || note.workType === "rehab-phbtr";
        const symbolIcon =
          note.workType === "outlet-baru" ? "⚡" : note.workType === "rehab-inlet" ? "🔧" : note.workType === "rehab-phbtr" ? "🔩" : "";
        const anchorIcon = L.divIcon({
          className: "spark-note-interactive bg-transparent border-0",
          html: isSpecialWork
            ? `
            <div
              class="spark-note-interactive"
              title="${workMeta.badge} (Drag untuk pindahkan titik, klik untuk edit)"
              style="
                position:relative;
                width:22px;
                height:22px;
                border-radius:6px;
                background:${style.badgeBgHex};
                border:2px solid #ffffff;
                box-shadow:0 0 0 2px ${style.borderHex}, 0 2px 6px rgba(0,0,0,0.45);
                display:flex;
                align-items:center;
                justify-content:center;
                color:#ffffff;
                font-size:11px;
                font-weight:900;
                cursor:${isAnchorDraggable ? "move" : "pointer"};
              "
            >${symbolIcon}</div>`
            : `
            <div
              class="spark-note-interactive"
              title="Titik Catatan (Drag untuk pindahkan titik, klik untuk edit)"
              style="
                position:relative;
                width:14px;
                height:14px;
                border-radius:50%;
                background:${style.badgeBgHex};
                border:2.5px solid #ffffff;
                box-shadow:0 0 0 2px ${style.borderHex}, 0 2px 6px rgba(0,0,0,0.45);
                cursor:${isAnchorDraggable ? "move" : "pointer"};
              "
            ></div>
          `,
          iconSize: isSpecialWork ? [22, 22] : [14, 14],
          iconAnchor: isSpecialWork ? [11, 11] : [7, 7],
        });

        return (
          <Fragment key={note.id}>
            <Marker
              position={[note.lat, note.lng]}
              icon={boxIcon}
              draggable={false}
              zIndexOffset={720}
              ref={(marker) => bindBoxMarkerElement(marker, note.id)}
            />
            <Marker
              position={[note.lat, note.lng]}
              icon={anchorIcon}
              draggable={isAnchorDraggable}
              zIndexOffset={680}
              eventHandlers={{
                click: (e) => {
                  L.DomEvent.stopPropagation(e.originalEvent);
                  onSelectNote(note.id);
                },
                dragend: (e) => {
                  const ll = e.target.getLatLng();
                  onMoveNoteAnchor(note.id, ll.lat, ll.lng);
                },
              }}
            />
          </Fragment>
        );
      })}
    </>
  );
}
