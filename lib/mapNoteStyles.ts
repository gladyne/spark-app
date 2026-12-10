import type { MapNoteColor, MapNoteWorkType } from "../types/spark";

export interface MapNoteStyleSpec {
  key: MapNoteColor;
  label: string;
  shortLabel: string;
  bgHex: string;
  borderHex: string;
  textHex: string;
  badgeBgHex: string;
  badgeTextHex: string;
  accentHex: string;
}

export const MAP_NOTE_STYLES: Record<MapNoteColor, MapNoteStyleSpec> = {
  amber: {
    key: "amber",
    label: "Catatan",
    shortLabel: "CATATAN",
    bgHex: "#fef3c7",
    borderHex: "#d97706",
    textHex: "#78350f",
    badgeBgHex: "#f59e0b",
    badgeTextHex: "#ffffff",
    accentHex: "#b45309",
  },
  red: {
    key: "red",
    label: "Penting / Tindakan",
    shortLabel: "PENTING",
    bgHex: "#fee2e2",
    borderHex: "#dc2626",
    textHex: "#7f1d1d",
    badgeBgHex: "#ef4444",
    badgeTextHex: "#ffffff",
    accentHex: "#b91c1c",
  },
  blue: {
    key: "blue",
    label: "Info Teknis",
    shortLabel: "INFO",
    bgHex: "#dbeafe",
    borderHex: "#2563eb",
    textHex: "#1e3a8a",
    badgeBgHex: "#3b82f6",
    badgeTextHex: "#ffffff",
    accentHex: "#1d4ed8",
  },
  emerald: {
    key: "emerald",
    label: "Arahan / Tambah",
    shortLabel: "ARAHAN",
    bgHex: "#d1fae5",
    borderHex: "#059669",
    textHex: "#064e3b",
    badgeBgHex: "#10b981",
    badgeTextHex: "#ffffff",
    accentHex: "#047857",
  },
};

export interface MapNoteWorkMeta {
  workType: MapNoteWorkType;
  badge: string;
  shortTag: string;
  defaultColor: MapNoteColor;
}

export const MAP_NOTE_WORK_META: Record<MapNoteWorkType, MapNoteWorkMeta> = {
  note: {
    workType: "note",
    badge: "CATATAN",
    shortTag: "NOTE",
    defaultColor: "amber",
  },
  "outlet-baru": {
    workType: "outlet-baru",
    badge: "TAMBAH OUTLET / JURUSAN",
    shortTag: "OUTLET",
    defaultColor: "emerald",
  },
  "rehab-inlet": {
    workType: "rehab-inlet",
    badge: "REHAB INLET GARDU",
    shortTag: "INLET",
    defaultColor: "blue",
  },
  "rehab-phbtr": {
    workType: "rehab-phbtr",
    badge: "REHAB PHB TR",
    shortTag: "PHBTR",
    defaultColor: "red",
  },
};

export function getMapNoteWorkMeta(workType?: MapNoteWorkType): MapNoteWorkMeta {
  return MAP_NOTE_WORK_META[workType || "note"] || MAP_NOTE_WORK_META.note;
}

export const MAP_NOTE_COLOR_LIST: MapNoteStyleSpec[] = [
  MAP_NOTE_STYLES.amber,
  MAP_NOTE_STYLES.red,
  MAP_NOTE_STYLES.blue,
  MAP_NOTE_STYLES.emerald,
];

export const DEFAULT_NOTE_OFFSET = { offsetX: 74, offsetY: -56 };

export function getMapNoteStyle(color?: MapNoteColor): MapNoteStyleSpec {
  return (color && MAP_NOTE_STYLES[color]) || MAP_NOTE_STYLES.amber;
}
