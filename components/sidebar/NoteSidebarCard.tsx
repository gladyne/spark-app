"use client";

import type { MapNote } from "../../types/spark";
import { getMapNoteStyle, getMapNoteWorkMeta } from "../../lib/mapNoteStyles";
import { formatMapNoteSummaryLines, getNoteWorks } from "../../lib/rab/specialWorkRab";

interface Props {
  notes: MapNote[];
  isNoteMode: boolean;
  isOutletBaruMode?: boolean;
  isRehabInletMode?: boolean;
  isRehabPhbtrMode?: boolean;
  showNotes: boolean;
  onToggleNoteMode: () => void;
  onToggleOutletBaruMode?: () => void;
  onToggleRehabInletMode?: () => void;
  onToggleRehabPhbtrMode?: () => void;
  onToggleShowNotes: () => void;
  onFocusNote: (note: MapNote) => void;
  onEditNote: (note: MapNote) => void;
  onDeleteNote: (noteId: string) => void;
  showSpecialWorkButtons?: boolean;
}

export default function NoteSidebarCard({
  notes,
  isNoteMode,
  isOutletBaruMode = false,
  isRehabInletMode = false,
  isRehabPhbtrMode = false,
  showNotes,
  onToggleNoteMode,
  onToggleOutletBaruMode,
  onToggleRehabInletMode,
  onToggleRehabPhbtrMode,
  onToggleShowNotes,
  onFocusNote,
  onEditNote,
  onDeleteNote,
  showSpecialWorkButtons = true,
}: Props) {
  return (
    <div
      className={`rounded-2xl overflow-hidden shadow-sm border transition-all duration-200 ${
        isNoteMode
          ? "border-amber-300 shadow-amber-100"
          : "border-slate-200"
      }`}
    >
      {/* Header */}
      <div
        className={`px-4 py-3 flex items-center justify-between transition-all duration-200 ${
          isNoteMode
            ? "bg-gradient-to-r from-amber-500 to-orange-500"
            : "bg-gradient-to-r from-slate-700 to-slate-800"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <div className="w-6 h-6 rounded-lg bg-white/20 flex items-center justify-center flex-shrink-0">
            <span className="text-white text-xs">📝</span>
          </div>
          <div>
            <p className="text-white font-bold text-sm tracking-wide">
              Catatan Gambar
            </p>
            <p className="text-[10px] text-white/80 font-medium">
              {notes.length > 0
                ? `${notes.length} box catatan di peta`
                : "Beri box arahan pada titik gambar"}
            </p>
          </div>
        </div>

        {notes.length > 0 && (
          <button
            type="button"
            onClick={onToggleShowNotes}
            title={showNotes ? "Sembunyikan box catatan" : "Tampilkan box catatan"}
            className="px-2 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[10px] font-bold transition-colors cursor-pointer"
          >
            {showNotes ? "👁️ Tampil" : "🙈 Sembunyi"}
          </button>
        )}
      </div>

      {/* Body */}
      <div className="bg-white p-3.5 flex flex-col gap-2.5">
        <button
          type="button"
          onClick={onToggleNoteMode}
          className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-2 cursor-pointer ${
            isNoteMode
              ? "bg-gradient-to-r from-amber-500 to-orange-500 text-white border-transparent shadow-md ring-2 ring-amber-300"
              : "bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100 hover:border-amber-300"
          }`}
        >
          <span>📝</span>
          <span>
            {isNoteMode
              ? "Mode Catatan Aktif — Klik Titik di Peta"
              : "Aktifkan Mode Catatan"}
          </span>
        </button>

        {showSpecialWorkButtons && (onToggleOutletBaruMode || onToggleRehabInletMode) && (
          <div className="grid grid-cols-2 gap-1.5">
            {onToggleOutletBaruMode && (
              <button
                type="button"
                onClick={onToggleOutletBaruMode}
                className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  isOutletBaruMode
                    ? "bg-emerald-600 text-white border-emerald-600 shadow-sm ring-2 ring-emerald-300"
                    : "bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100"
                }`}
              >
                ⚡ +Outlet Baru (RAB)
              </button>
            )}
            {onToggleRehabInletMode && (
              <button
                type="button"
                onClick={onToggleRehabInletMode}
                className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  isRehabInletMode
                    ? "bg-sky-600 text-white border-sky-600 shadow-sm ring-2 ring-sky-300"
                    : "bg-sky-50 border-sky-200 text-sky-800 hover:bg-sky-100"
                }`}
              >
                🔧 +Rehab Inlet (RAB)
              </button>
            )}
            {onToggleRehabPhbtrMode && (
              <button
                type="button"
                onClick={onToggleRehabPhbtrMode}
                className={`col-span-2 py-2 px-2 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  isRehabPhbtrMode
                    ? "bg-rose-600 text-white border-rose-600 shadow-sm ring-2 ring-rose-300"
                    : "bg-rose-50 border-rose-200 text-rose-800 hover:bg-rose-100"
                }`}
              >
                🔩 +Rehab PHB TR (Bongkar Pasang, RAB)
              </button>
            )}
          </div>
        )}

        {isNoteMode && (
          <p className="text-[10px] text-amber-700 bg-amber-50/80 border border-amber-200/80 rounded-lg px-2.5 py-1.5 leading-relaxed">
            Klik tiang atau titik mana saja di peta untuk menaruh box catatan.
            Drag box untuk menggeser posisinya.
          </p>
        )}

        {notes.length > 0 && (
          <div className="max-h-44 overflow-y-auto flex flex-col gap-1.5 pt-1 border-t border-slate-100">
            {notes.map((note, idx) => {
              const spec = getMapNoteStyle(note.color);
              const noteWorks = getNoteWorks(note);
              const workTag = noteWorks.map((w) => getMapNoteWorkMeta(w).shortTag).join(" + ");
              const rabSummaryLines = formatMapNoteSummaryLines(note);
              return (
                <div
                  key={note.id}
                  onClick={() => onFocusNote(note)}
                  className="group flex items-start justify-between gap-2 rounded-xl border border-slate-200/90 hover:border-amber-300 bg-slate-50/70 hover:bg-amber-50/40 px-2.5 py-2 cursor-pointer transition-all"
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <span
                      className="w-2.5 h-2.5 rounded-full mt-1 flex-shrink-0"
                      style={{ backgroundColor: spec.badgeBgHex }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-extrabold text-slate-500">
                          #{idx + 1} · {noteWorks.length > 0 ? workTag : spec.shortLabel}
                        </span>
                        {noteWorks.length > 0 && (
                          <span className="text-[8.5px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                            RAB
                          </span>
                        )}
                        {note.targetLabel && (
                          <span className="text-[10px] font-semibold text-slate-400 truncate">
                            ({note.targetLabel})
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-800 line-clamp-2 break-words mt-0.5">
                        {note.text}
                      </p>
                      {rabSummaryLines.map((line, li) => (
                        <p key={li} className="text-[10px] font-bold text-slate-500 mt-0.5 truncate">
                          {line}
                        </p>
                      ))}
                    </div>
                  </div>
                  <div
                    className="flex items-center gap-1 flex-shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onEditNote(note)}
                      title="Edit catatan"
                      className="w-6 h-6 rounded-lg bg-white border border-slate-200 hover:border-amber-300 text-slate-500 hover:text-amber-700 text-[11px] flex items-center justify-center cursor-pointer"
                    >
                      ✏️
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteNote(note.id)}
                      title="Hapus catatan"
                      className="w-6 h-6 rounded-lg bg-white border border-slate-200 hover:border-red-300 text-slate-400 hover:text-red-600 text-[11px] flex items-center justify-center cursor-pointer"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
