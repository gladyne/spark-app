"use client";
import { useMapEvents } from "react-leaflet";

interface Props {
  mode: "start" | "end" | null;
  setMode: (m: "start" | "end" | null) => void;
  editMode: string | null;
  handleMapClickForInsert: (latlng: { lat: number; lng: number }) => void;
  handleMapClickForNote?: (latlng: { lat: number; lng: number }) => void;
  handleMapClickForBoxApp?: (latlng: { lat: number; lng: number }) => void;
  handleMapClickForSpecialWork?: (workType: "outlet-baru" | "rehab-inlet" | "rehab-phbtr", latlng: { lat: number; lng: number }) => void;
  onSnapClick: (lat: number, lng: number, which: "start" | "end") => void;
}

export default function MapClickHandler({
  mode,
  setMode,
  editMode,
  handleMapClickForInsert,
  handleMapClickForNote,
  handleMapClickForBoxApp,
  handleMapClickForSpecialWork,
  onSnapClick,
}: Props) {
  useMapEvents({
    click(e) {
      const targetEl = e.originalEvent?.target as HTMLElement | null;
      if (targetEl?.closest(".spark-note-interactive")) return;
      if (mode === "start") { onSnapClick(e.latlng.lat, e.latlng.lng, "start"); setMode(null); }
      else if (mode === "end") { onSnapClick(e.latlng.lat, e.latlng.lng, "end"); setMode(null); }
      else if (editMode === "insert") { handleMapClickForInsert(e.latlng); }
      else if (editMode === "note" && handleMapClickForNote) { handleMapClickForNote(e.latlng); }
      else if (editMode === "box-app" && handleMapClickForBoxApp) { handleMapClickForBoxApp(e.latlng); }
      else if ((editMode === "outlet-baru" || editMode === "rehab-inlet" || editMode === "rehab-phbtr") && handleMapClickForSpecialWork) {
        handleMapClickForSpecialWork(editMode, e.latlng);
      }
    },
  });
  return null;
}
