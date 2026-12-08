"use client";
import { useState, useRef, useEffect } from "react";
import type { NetworkLayer, JunctionInfo } from "../../types/spark";
import { getSidebarDotColor } from "../../lib/layerColors";
import { deriveJunctionGroups } from "../../lib/networkGrouping";

interface Props {
  savedLayers: NetworkLayer[];
  junctions: JunctionInfo[];
  poles: [number, number][];
  jenisJaringan: string;
  statusJaringan: string;
  activeEditLayerId: number | null;
  saveName: string;
  setSaveName: (v: string) => void;
  groupNames: Record<string, string>;
  onLoadLayer: (layer: NetworkLayer) => void;
  onDeleteLayer: (id: number) => void;
  onDeleteGroup?: (ids: number[], name: string) => void;
  onSave: () => void;
  onRenameLayer: (id: number, newLabel: string) => void;
  onRenameGroup: (groupKey: string, newName: string) => void;
  onMergeGroup: (groupLayerIds: number[], groupName: string) => void;
  highlightedLayerIds: Set<number>;
  onSetHighlightedLayerIds: (ids: Set<number>) => void;
  onEditUnderbuild?: (layer: NetworkLayer) => void;
  onBulkChangeMaterial?: (
    material: "Beton" | "Baja",
    options?: { layerIds?: number[]; includeSisip?: boolean }
  ) => void;
}

// ── Inline editable label ──────────────────────────────────────────────────
function InlineEdit({
  value, onCommit, placeholder, className,
}: { value: string; onCommit: (v: string) => void; placeholder?: string; className?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);
  useEffect(() => { setDraft(value); }, [value]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onCommit(trimmed);
    else setDraft(value); // revert if empty
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setEditing(false); setDraft(value); } }}
        className={`flex-1 min-w-0 text-xs font-semibold border border-blue-400 rounded px-1 py-0.5 outline-none ${className ?? ""}`}
        placeholder={placeholder}
      />
    );
  }
  return (
    <span
      className={`flex-1 min-w-0 truncate cursor-text group-hover:underline decoration-dashed decoration-gray-300 ${className ?? ""}`}
      title="Klik untuk ubah nama"
      onClick={() => setEditing(true)}
    >
      {value}
    </span>
  );
}

export default function LayerManager({
  savedLayers, junctions, poles, jenisJaringan, statusJaringan,
  activeEditLayerId, saveName, setSaveName, groupNames,
  onLoadLayer, onDeleteLayer, onDeleteGroup, onSave, onRenameLayer, onRenameGroup,
  onMergeGroup, highlightedLayerIds, onSetHighlightedLayerIds, onEditUnderbuild, onBulkChangeMaterial,
}: Props) {
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  // Key grup yang sedang dalam mode group-edit
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);
  const [bulkPanelOpen, setBulkPanelOpen] = useState(false);
  const [bulkMaterial, setBulkMaterial] = useState<"Beton" | "Baja">("Baja");
  const [bulkScope, setBulkScope] = useState<string>("all");
  const [bulkIncludeSisip, setBulkIncludeSisip] = useState(true);

  if (savedLayers.length === 0 && poles.length === 0) return null;

  const allGroups = deriveJunctionGroups(savedLayers, junctions, groupNames);
  const groups = allGroups.filter(g => g.isUnified);
  const standaloneLayers = allGroups.filter(g => !g.isUnified).map(g => g.layers[0]);

  const toggleGroupExpand = (key: string) =>
    setExpandedGroups(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  /** Masuk / keluar mode group-edit untuk sebuah grup */
  const toggleGroupEdit = (groupKey: string, groupLayerIds: number[]) => {
    if (activeGroupKey === groupKey) {
      // Keluar dari mode group-edit
      setActiveGroupKey(null);
      onSetHighlightedLayerIds(new Set());
    } else {
      setActiveGroupKey(groupKey);
      // Expand grup agar terlihat
      setExpandedGroups(prev => { const n = new Set(prev); n.add(groupKey); return n; });
      // Kirim ke peta agar semua layer dalam grup di-highlight
      onSetHighlightedLayerIds(new Set(groupLayerIds));
    }
  };

  // ── Helper: hitung panjang total jaringan dari array poles ────────────────
  const calcPanjang = (poles: [number, number][]) => {
    if (poles.length < 2) return null;
    let total = 0;
    for (let i = 1; i < poles.length; i++) {
      const dx = (poles[i][1] - poles[i-1][1]) * Math.cos(poles[i-1][0] * Math.PI / 180) * 111320;
      const dy = (poles[i][0] - poles[i-1][0]) * 110540;
      total += Math.sqrt(dx*dx + dy*dy);
    }
    return total >= 1000 ? `${(total/1000).toFixed(2)} km` : `${total.toFixed(0)} m`;
  };

  // ── Single layer row (standalone or child of group) ───────────────────────
  const LayerRow = ({
    layer, isChild = false, isLastChild = false, isHighlighted = false,
  }: { layer: NetworkLayer; isChild?: boolean; isLastChild?: boolean; isHighlighted?: boolean }) => {
    const isUb = Boolean(layer.underbuildHost);
    const dotColor = isUb
      ? ((layer.statusJaringan || "").toLowerCase().includes("exist") ? "#1e293b" : "#2563eb")
      : getSidebarDotColor(layer.jenisJaringan, layer.statusJaringan);
    const isKT = layer.jenisJaringan.startsWith("SK");
    const panjang = calcPanjang(layer.poles);
    const ubCircuits = layer.underbuildHost?.circuits ?? 1;
    const ubRangeText = layer.underbuildHost
      ? `T${layer.underbuildHost.startPoleIdx + 1}–T${layer.underbuildHost.endPoleIdx + 1}${ubCircuits > 1 ? ` (${ubCircuits}x)` : ""}`
      : "";

    return (
      <div className={`rounded-lg border shadow-sm transition-all overflow-hidden
        ${isHighlighted ? "border-indigo-300" : "border-gray-200"}
        ${isChild ? "ml-3" : "mb-2"}`}>

        {/* Baris nama + aksi */}
        <div className={`group flex items-center gap-2 px-2.5 pt-2.5 pb-1
          ${isHighlighted ? "bg-indigo-50" : "bg-white"}`}>
          {isChild && (
            <span className="text-gray-300 text-xs flex-shrink-0 font-mono select-none">
              {isLastChild ? "└" : "├"}
            </span>
          )}
          <span style={{
            width: 10, height: 10, borderRadius: "50%", background: dotColor,
            flexShrink: 0, display: "inline-block", border: "2px solid rgba(0,0,0,0.15)",
          }} />
          <InlineEdit
            value={layer.label}
            onCommit={v => onRenameLayer(layer.id, v)}
            placeholder="Nama layer"
            className="text-xs font-semibold text-gray-700"
          />
          <button
            onClick={() => (isUb && onEditUnderbuild ? onEditUnderbuild(layer) : onLoadLayer(layer))}
            title={isUb ? "Edit pengaturan & rentang tiang Underbuild" : "Edit layer ini"}
            className="text-blue-500 hover:text-blue-700 flex-shrink-0 text-base ml-auto"
          >✏️</button>
          <button onClick={() => onDeleteLayer(layer.id)} title="Hapus layer" className="text-red-400 hover:text-red-600 flex-shrink-0 text-base">🗑️</button>
        </div>

        {/* Atribut ringkas */}
        <div className={`flex flex-wrap gap-x-2 gap-y-0.5 px-2.5 pb-2 text-[10px]
          ${isHighlighted ? "bg-indigo-50" : "bg-white"}`}>
          {/* Jenis & Status */}
          <span className={`font-semibold ${layer.statusJaringan === "Existing" ? "text-gray-600" : "text-green-700"}`}>
            {isUb ? `🔌 Underbuild ${layer.jenisJaringan}` : layer.jenisJaringan} · {layer.statusJaringan}
          </span>
          {isUb ? (
            <span className="text-emerald-700 font-semibold">Rentang {ubRangeText}</span>
          ) : (
            !isKT && (
              <>
                <span className="text-gray-500">
                  Tiang {layer.materialTiang} {layer.tinggiTiang}m
                </span>
                <span className="text-gray-500">Gawang {layer.jarakGawang}m</span>
              </>
            )
          )}
          {/* Total panjang */}
          {panjang && (
            <span className="text-indigo-600 font-semibold">📏 {panjang}</span>
          )}
          {/* Jumlah titik */}
          <span className="text-gray-400">
            {isUb ? `${layer.poles.length} tiang host (0 tiang baru)` : `${layer.poles.length} ${isKT ? "titik" : "tiang"}`}
          </span>
        </div>
      </div>
    );
  };

  const hasEditableOverhead =
    (poles.length > 0 && jenisJaringan !== "SKTM" && jenisJaringan !== "SKTR" && !(statusJaringan || "").toLowerCase().includes("exist")) ||
    savedLayers.some(
      l =>
        !l.underbuildHost &&
        l.jenisJaringan !== "SKTM" &&
        l.jenisJaringan !== "SKTR" &&
        (!(l.statusJaringan || "").toLowerCase().includes("exist") ||
          Object.keys(l.sisipPoles ?? {}).length > 0)
    );

  return (
    <div className="border border-gray-200 p-4 rounded-xl bg-slate-50">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="font-bold text-gray-700 text-sm uppercase">🗂️ Layer Jaringan</h3>
        {onBulkChangeMaterial && hasEditableOverhead && (
          <button
            type="button"
            onClick={() => setBulkPanelOpen(v => !v)}
            className={`text-[10px] font-bold px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
              bulkPanelOpen
                ? "bg-indigo-600 text-white border-indigo-600"
                : "bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50"
            }`}
            title="Ubah material seluruh tiang yang sudah tergambar sekaligus"
          >
            🔄 Ganti Material Massal
          </button>
        )}
      </div>

      {onBulkChangeMaterial && bulkPanelOpen && hasEditableOverhead && (
        <div className="mb-3 rounded-xl border border-indigo-200 bg-white p-3 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-indigo-900">
              Ubah Material Tiang Terlanjur Tergambar
            </span>
            <button
              type="button"
              onClick={() => setBulkPanelOpen(false)}
              className="text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer"
              aria-label="Tutup panel ganti material massal"
            >
              ✕
            </button>
          </div>
          <p className="text-[10px] text-slate-500 leading-snug">
            Hanya mengubah tiang jaringan baru (Perluasan/Rencana). Jaringan <b>Existing</b> tetap aman dan tinggi/daN otomatis menyesuaikan katalog KHS 2026.
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {(["Baja", "Beton"] as const).map(mat => {
              const active = bulkMaterial === mat;
              return (
                <button
                  key={mat}
                  type="button"
                  onClick={() => setBulkMaterial(mat)}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition cursor-pointer ${
                    active
                      ? "border-indigo-600 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/30"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {mat === "Baja" ? "Tiang Besi / Baja" : "Tiang Beton"}
                </button>
              );
            })}
          </div>
          {groups.length > 0 && (
            <select
              value={bulkScope}
              onChange={e => setBulkScope(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 outline-none focus:border-indigo-400"
            >
              <option value="all">Semua Layer Perluasan / Rencana (+ Draft)</option>
              {groups.map(grp => (
                <option key={grp.groupKey} value={grp.groupKey}>
                  Hanya Grup: {grp.displayName}
                </option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-2 text-[10px] font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={bulkIncludeSisip}
              onChange={e => setBulkIncludeSisip(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
            />
            Ubah spesifikasi Tiang Sisipan juga
          </label>
          <button
            type="button"
            onClick={() => {
              const chosenGroup = groups.find(g => g.groupKey === bulkScope);
              onBulkChangeMaterial(bulkMaterial, {
                layerIds: chosenGroup ? chosenGroup.layerIds : undefined,
                includeSisip: bulkIncludeSisip,
              });
            }}
            className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white py-2 text-xs font-bold shadow-xs transition cursor-pointer"
          >
            Terapkan ke {bulkMaterial === "Baja" ? "Tiang Besi / Baja" : "Tiang Beton"}
          </button>
        </div>
      )}

      {/* ── Standalone layers ────────────────────────────────────────────────── */}
      {standaloneLayers.map(layer => (
        <LayerRow key={layer.id} layer={layer} />
      ))}

      {/* ── Grouped layers (Kesatuan Jaringan dengan Junction) ──────────────── */}
      {groups.map((grp) => {
        const groupKey = grp.groupKey;
        const groupIds = grp.layerIds;
        const groupLayers = grp.layers;
        const totalPoles = grp.totalPoles;
        const totalLenText = grp.totalLengthM >= 1000
          ? `${(grp.totalLengthM / 1000).toFixed(2)} km`
          : `${grp.totalLengthM.toFixed(0)} m`;
        const uniqueJenis = Array.from(new Set(groupLayers.map(l => l.jenisJaringan))).join(" + ");
        const groupDisplayName = grp.displayName;
        const isEditingThisGroup = activeGroupKey === groupKey;
        const isExpanded = expandedGroups.has(groupKey);

        return (
          <div key={groupKey} className={`flex flex-col rounded-lg border-2 shadow-sm mb-2 overflow-hidden transition-all
            ${isEditingThisGroup
              ? "border-indigo-400 shadow-indigo-100"
              : "border-purple-200 hover:border-purple-400"}`}>

            {/* Baris utama */}
            <div className={`flex items-center gap-1.5 p-2.5 transition-colors
              ${isEditingThisGroup ? "bg-indigo-50" : "bg-white"}`}>
              <button
                type="button"
                onClick={() => toggleGroupExpand(groupKey)}
                title={isExpanded ? "Sembunyikan segmen" : "Lihat segmen dalam kesatuan jaringan"}
                className="text-purple-400 hover:text-purple-700 text-xs flex-shrink-0 w-4 text-center"
              >
                {isExpanded ? "▾" : "▸"}
              </button>
              <span className="text-purple-500 text-base flex-shrink-0">🔗</span>

              <InlineEdit
                value={groupDisplayName}
                onCommit={v => onRenameGroup(groupKey, v)}
                placeholder={groupDisplayName}
                className={`text-xs font-semibold ${isEditingThisGroup ? "text-indigo-700" : "text-purple-700"}`}
              />

              <span className="text-[10px] text-gray-500 font-semibold flex-shrink-0 whitespace-nowrap">
                {groupLayers.length}S · {totalPoles}T · {totalLenText}
              </span>

              {/* Tombol Edit / Selesai */}
              <button
                onClick={() => toggleGroupEdit(groupKey, groupIds)}
                title={isEditingThisGroup
                  ? "Selesai edit grup — keluar dari mode edit"
                  : `Edit semua ${groupLayers.length} segmen dalam jaringan ini sekaligus`}
                className={`flex-shrink-0 text-[9px] font-bold px-2 py-1 rounded transition-colors ${
                  isEditingThisGroup
                    ? "bg-indigo-500 text-white hover:bg-indigo-600"
                    : "bg-purple-100 text-purple-600 hover:bg-purple-200"}`}
              >
                {isEditingThisGroup ? "✓ Selesai" : "✎ Edit"}
              </button>

              <button
                onClick={() => {
                  if (!window.confirm(`Hapus seluruh kesatuan jaringan "${groupDisplayName}" (${groupLayers.length} segmen)?`)) return;
                  if (isEditingThisGroup) { setActiveGroupKey(null); onSetHighlightedLayerIds(new Set()); }
                  if (onDeleteGroup) onDeleteGroup(groupIds, groupDisplayName);
                  else groupIds.forEach(id => onDeleteLayer(id));
                }}
                title="Hapus seluruh kesatuan jaringan"
                className="text-red-400 hover:text-red-600 flex-shrink-0 text-base"
              >🗑️</button>
            </div>

            {/* Sub-header ringkas atribut kesatuan jaringan */}
            <div className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 pb-2 text-[10px] border-b border-slate-100 ${isEditingThisGroup ? "bg-indigo-50" : "bg-white"}`}>
              <span className="font-semibold text-purple-700">{uniqueJenis}</span>
              <span className="text-gray-400">·</span>
              <span className="text-indigo-600 font-semibold">📏 {totalLenText}</span>
              <span className="text-gray-400">·</span>
              <span className="text-gray-500">{grp.internalJunctions.length} junction</span>
            </div>

            {/* Rincian segmen bila di-expand */}
            {isExpanded && (
              <div className="bg-slate-50/70 p-2 flex flex-col gap-1.5">
                {groupLayers.map((gl, gi) => (
                  <LayerRow
                    key={gl.id}
                    layer={gl}
                    isChild
                    isLastChild={gi === groupLayers.length - 1}
                    isHighlighted={highlightedLayerIds.has(gl.id)}
                  />
                ))}
              </div>
            )}

            {/* Banner saat mode edit aktif */}
            {isEditingThisGroup && (
              <div className="px-3 py-1.5 bg-indigo-500 text-white text-[10px] font-medium flex items-center gap-1.5">
                <span>🖊️</span>
                <span>Mode edit aktif — drag titik manapun di peta. Koneksi junction otomatis terjaga.</span>
              </div>
            )}
          </div>
        );
      })}

      {/* ── Draft / active edit indicator + name input ───────────────────────── */}
      {poles.length > 0 && (
        <>
          <div className="flex items-center gap-2 p-2.5 bg-yellow-50 rounded-lg border-2 border-yellow-300 border-dashed mb-2">
            <span className="text-yellow-500 text-base flex-shrink-0">✏️</span>
            <span className="flex-1 text-xs font-bold text-yellow-700 truncate">
              {activeEditLayerId !== null ? "Editing: " : "Draft: "}{jenisJaringan} {statusJaringan}
            </span>
            <span className="text-[10px] text-yellow-600 flex-shrink-0">{poles.length} titik</span>
          </div>

          {/* Input nama layer sebelum simpan */}
          <div className="mb-2">
            <label className="block text-[10px] text-gray-500 font-semibold mb-1 uppercase tracking-wide">
              Nama Layer (opsional)
            </label>
            <input
              type="text"
              value={saveName}
              onChange={e => setSaveName(e.target.value)}
              placeholder={`${jenisJaringan} ${statusJaringan} (default)`}
              className="w-full text-xs border border-gray-300 rounded-lg px-3 py-2 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 placeholder:text-gray-300 bg-white"
            />
          </div>

          <button
            onClick={onSave}
            className="w-full p-2 rounded-lg text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-sm transition-all"
          >
            💾 Simpan Jaringan
          </button>
        </>
      )}
    </div>
  );
}
