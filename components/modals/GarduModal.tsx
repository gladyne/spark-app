"use client";
import { useEffect } from "react";
import type { GarduConfig } from "../../types/spark";
import type { GarduBranchRef } from "../../lib/garduPortal";
import {
  CANTOL_MAX_KVA,
  getValidTrafoOptions,
  parseKva,
  GARDU_TRAFO_OPTIONS,
} from "../../lib/assetStyles";

interface Props {
  selectedGarduIdx: number;
  gardus: Record<number, GarduConfig>;
  tempGardu: GarduConfig;
  setTempGardu: (g: GarduConfig) => void;
  trafoOptions: string[];
  onSave: () => void;
  onRemove: () => void;
  onClose: () => void;
  onQuickAddOutletBaru?: (garduName: string) => void;
  onQuickAddRehabInlet?: (garduName: string) => void;
  onQuickAddRehabPhbtr?: (garduName: string) => void;
  /** Jaringan/cabang yang tersambung di gardu ini (untuk pilihan Tiang 1 / Tiang 2 portal) */
  branchConnections?: GarduBranchRef[];
  onSetBranchTiang?: (layerId: number, end: "start" | "end", tiang2: boolean) => void;
}

export default function GarduModal({
  selectedGarduIdx,
  gardus,
  tempGardu,
  setTempGardu,
  trafoOptions,
  onSave,
  onRemove,
  onClose,
  onQuickAddOutletBaru,
  onQuickAddRehabInlet,
  onQuickAddRehabPhbtr,
  branchConnections = [],
  onSetBranchTiang,
}: Props) {
  const isExisting = tempGardu.status === "Existing";
  const isUprating = Boolean(isExisting && tempGardu.uprating?.enabled);
  const effectiveCantol =
    tempGardu.jenis === "Cantol" && !tempGardu.uprating?.upgradeCantolToPortal;

  useEffect(() => {
    if (effectiveCantol && parseKva(tempGardu.trafo) > CANTOL_MAX_KVA) {
      setTempGardu({ ...tempGardu, trafo: "100 kVA" });
    }
  }, [tempGardu.jenis, tempGardu.uprating?.upgradeCantolToPortal]);

  const activeOptions = trafoOptions && trafoOptions.length > 0 ? trafoOptions : (GARDU_TRAFO_OPTIONS as unknown as string[]);
  const filteredTrafoOptions = isUprating
    ? activeOptions
    : getValidTrafoOptions(tempGardu.jenis, activeOptions);
  const showCantolWarning = effectiveCantol && parseKva(tempGardu.trafo) > CANTOL_MAX_KVA;

  const currentRot =
    typeof tempGardu.rotationDeg === "number"
      ? tempGardu.rotationDeg
      : tempGardu.orientasi === "Vertikal"
      ? 90
      : 0;

  const currentOffX = tempGardu.offsetX || 0;
  const currentOffY = tempGardu.offsetY || 0;

  const setRotation = (deg: number) => {
    const normalized = ((deg % 360) + 360) % 360;
    const isVert = normalized >= 45 && normalized < 135 || normalized >= 225 && normalized < 315;
    setTempGardu({
      ...tempGardu,
      rotationDeg: normalized,
      orientasi: isVert ? "Vertikal" : "Horizontal",
    });
  };

  const setOffset = (dx: number, dy: number) => {
    setTempGardu({
      ...tempGardu,
      offsetX: dx,
      offsetY: dy,
    });
  };

  return (
    <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-white p-5 rounded-2xl shadow-2xl z-[9999] border border-purple-200 w-96 max-w-[95vw] max-h-[92vh] overflow-y-auto">
      <div className="flex items-center justify-between border-b pb-2 mb-3">
        <h3 className="font-extrabold text-purple-900 text-base flex items-center gap-1.5">
          <span>{isExisting ? "🏭" : "⚙️"}</span>{" "}
          {isUprating ? "Gardu Eksisting + Uprating" : isExisting ? "Gardu Eksisting" : "Setup Gardu Distribusi"}
        </h3>
        <span
          className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
            isUprating
              ? "bg-sky-100 text-sky-800 border-sky-200"
              : isExisting
              ? "bg-slate-100 text-slate-700 border-slate-300"
              : "bg-purple-100 text-purple-700 border-purple-200"
          }`}
        >
          {isUprating ? "Uprating (Pasang+Bongkar)" : isExisting ? "Eksisting (Non-RAB)" : "RAB Kolom G"}
        </span>
      </div>

      {/* Status Gardu: Baru vs Eksisting */}
      <div className="mb-3">
        <label className="text-xs text-gray-600 font-bold mb-1 block">Status Gardu:</label>
        <div className="grid grid-cols-2 gap-2">
          {(["Baru", "Existing"] as const).map((st) => {
            const active = (tempGardu.status || "Baru") === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() =>
                  setTempGardu({
                    ...tempGardu,
                    status: st,
                    uprating:
                      st === "Existing"
                        ? tempGardu.uprating
                        : undefined,
                  })
                }
                className={`py-1.5 px-2.5 rounded-xl border-2 text-xs font-bold transition cursor-pointer ${
                  active
                    ? st === "Existing"
                      ? "border-slate-700 bg-slate-100 text-slate-900"
                      : "border-purple-600 bg-purple-50 text-purple-800"
                    : "border-gray-200 bg-white text-gray-500 hover:bg-gray-50"
                }`}
              >
                {st === "Baru" ? "⚡ Gardu Baru (RAB)" : "🏭 Gardu Eksisting"}
              </button>
            );
          })}
        </div>
      </div>

      {/* Label / Nama Gardu */}
      <div className="mb-3">
        <label className="text-xs text-gray-600 font-bold mb-1 block">
          Label / Nama Gardu {isExisting ? "(Disarankan)" : "(Opsional)"}:
        </label>
        <input
          type="text"
          value={tempGardu.namaGardu || ""}
          onChange={(e) => setTempGardu({ ...tempGardu, namaGardu: e.target.value })}
          placeholder="Contoh: GD. KPG-014 / GD. KOLHUA"
          className="w-full p-2 border border-gray-300 rounded-lg bg-white text-xs font-semibold text-gray-800 focus:ring-2 focus:ring-purple-400 outline-none"
        />
      </div>

      <div className="mb-3">
        <label className="text-xs text-gray-600 font-bold mb-1 block">Jenis Gardu:</label>
        <select
          className="w-full p-2 border border-gray-300 rounded-lg bg-gray-50 text-xs font-semibold focus:ring-2 focus:ring-purple-400 outline-none"
          value={tempGardu.jenis}
          onChange={e => {
            const newJenis = e.target.value as GarduConfig["jenis"];
            const newTrafo =
              newJenis === "Cantol" && !tempGardu.uprating?.upgradeCantolToPortal && parseKva(tempGardu.trafo) > CANTOL_MAX_KVA
                ? "100 kVA"
                : tempGardu.trafo;
            setTempGardu({ ...tempGardu, jenis: newJenis, trafo: newTrafo });
          }}
        >
          <option value="Cantol">Gardu Cantol (1 Tiang – s/d 100 kVA)</option>
          <option value="Portal">Gardu Portal (2 Tiang – s/d 1000 kVA)</option>
        </select>
      </div>

      {showCantolWarning && (
        <div className="mb-3 bg-red-50 border border-red-400 rounded-lg px-2.5 py-1.5">
          <p className="text-[10px] text-red-700 font-bold">
            ❌ Kapasitas {tempGardu.trafo} melebihi batas Cantol ({CANTOL_MAX_KVA} kVA).
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 mb-3">
        <div>
          <label className="text-xs text-gray-600 font-bold mb-1 block">Fasa Trafo:</label>
          <select
            className="w-full p-2 border border-gray-300 rounded-lg bg-gray-50 text-xs font-semibold focus:ring-2 focus:ring-purple-400 outline-none"
            value={tempGardu.fasa || "3 phs"}
            onChange={e => setTempGardu({ ...tempGardu, fasa: e.target.value as "1 phs" | "3 phs" })}
          >
            <option value="3 phs">3 Fasa (Standar KHS)</option>
            <option value="1 phs">1 Fasa</option>
          </select>
        </div>

        <div>
          <label className="text-xs text-gray-600 font-bold mb-1 block">
            {isUprating ? "Trafo Baru (kVA):" : isExisting ? "Kapasitas Eksisting:" : "Kapasitas (kVA):"}
          </label>
          <select
            className="w-full p-2 border border-gray-300 rounded-lg bg-gray-50 text-xs font-semibold focus:ring-2 focus:ring-purple-400 outline-none"
            value={tempGardu.trafo}
            onChange={e => {
              const val = e.target.value;
              setTempGardu({
                ...tempGardu,
                trafo: val,
                uprating: isUprating && tempGardu.uprating
                  ? { ...tempGardu.uprating, trafoBaru: val }
                  : tempGardu.uprating,
              });
            }}
          >
            {filteredTrafoOptions.map(t => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
      </div>

      {tempGardu.jenis === "Portal" && (
        <div className="mb-3">
          <label className="text-xs text-gray-600 font-bold mb-1 block">
            Konstruksi Tiang Gardu #2 (Portal):
          </label>
          <select
            className="w-full p-2 border border-gray-300 rounded-lg bg-gray-50 text-xs font-semibold focus:ring-2 focus:ring-purple-400 outline-none"
            value={tempGardu.pole2Konstruksi || ""}
            onChange={(e) =>
              setTempGardu({
                ...tempGardu,
                pole2Konstruksi: e.target.value || undefined,
              })
            }
          >
            <option value="">Otomatis / Ikuti Konstruksi Tiang #1</option>
            {["A1", "A2", "A3", "A3 Pole", "A3 Branch", "B3", "2xA3", "FDE", "S", "LA", "BDL+DE"].map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </div>
      )}

      {tempGardu.jenis === "Portal" && branchConnections.length > 0 && onSetBranchTiang && (
        <div className="mb-3 rounded-lg border border-purple-200 bg-purple-50/60 p-2.5">
          <label className="text-xs text-purple-900 font-bold block">Titik Sambung Jaringan di Gardu Portal</label>
          <p className="text-[10px] text-purple-700 mb-2 leading-snug">
            Pilih jaringan keluar dari Tiang 1 (tiang induk) atau Tiang 2. Hanya untuk tampilan gambar peta &amp; PDF;
            koordinat dan RAB tetap di tiang induk.
          </p>
          <div className="flex flex-col gap-1.5">
            {branchConnections.map((b) => (
              <div key={`${b.layerId}-${b.end}`} className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-700 truncate" title={b.label}>
                  {b.label}
                </span>
                <div className="flex rounded-md overflow-hidden border border-purple-300 flex-shrink-0">
                  {[false, true].map((isT2) => (
                    <button
                      key={String(isT2)}
                      type="button"
                      onClick={() => onSetBranchTiang(b.layerId, b.end, isT2)}
                      className={`px-2 py-0.5 text-[10.5px] font-bold cursor-pointer transition ${
                        b.tiang2 === isT2 ? "bg-purple-600 text-white" : "bg-white text-purple-700 hover:bg-purple-100"
                      }`}
                    >
                      {isT2 ? "Tiang 2" : "Tiang 1"}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Opsi Uprating Trafo (Khusus Gardu Eksisting) ── */}
      {isExisting && (
        <div className="mb-3 rounded-xl border border-sky-200 bg-sky-50/70 p-3 space-y-2.5">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-xs font-extrabold text-sky-900 flex items-center gap-1.5">
              <span>🔄</span> Uprating Trafo pada Gardu Eksisting
            </span>
            <input
              type="checkbox"
              checked={isUprating}
              onChange={(e) => {
                const enabled = e.target.checked;
                const currKvaNum = parseKva(tempGardu.trafo) || 50;
                const nextDefaultBaru =
                  currKvaNum < 100 ? "100 kVA" : currKvaNum < 160 ? "160 kVA" : currKvaNum < 250 ? "250 kVA" : tempGardu.trafo;
                setTempGardu({
                  ...tempGardu,
                  trafo: enabled ? nextDefaultBaru : tempGardu.trafo,
                  uprating: enabled
                    ? {
                        enabled: true,
                        trafoLama: tempGardu.uprating?.trafoLama || tempGardu.trafo || "50 kVA",
                        trafoBaru: nextDefaultBaru,
                        bongkarTrafoLama: true,
                        komisioning: true,
                        upgradeRangkaTrafo: false,
                        upgradeLvBoard: false,
                        upgradePipaInOutlet: false,
                        upgradeCantolToPortal: parseKva(nextDefaultBaru) > CANTOL_MAX_KVA && tempGardu.jenis === "Cantol",
                      }
                    : undefined,
                });
              }}
              className="w-4 h-4 accent-sky-600 cursor-pointer"
            />
          </label>

          {isUprating && tempGardu.uprating && (
            <div className="space-y-2 pt-1 border-t border-sky-200/80">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Trafo Lama (Bongkar):</label>
                  <select
                    value={tempGardu.uprating.trafoLama}
                    onChange={(e) =>
                      setTempGardu({
                        ...tempGardu,
                        uprating: { ...tempGardu.uprating!, trafoLama: e.target.value },
                      })
                    }
                    className="w-full p-1.5 border border-sky-200 rounded-lg bg-white text-xs font-semibold"
                  >
                    {activeOptions.map((t) => (
                      <option key={`lama-${t}`} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Trafo Baru (Pasang):</label>
                  <select
                    value={tempGardu.uprating.trafoBaru}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTempGardu({
                        ...tempGardu,
                        trafo: val,
                        uprating: {
                          ...tempGardu.uprating!,
                          trafoBaru: val,
                          upgradeCantolToPortal:
                            tempGardu.jenis === "Cantol" && parseKva(val) > CANTOL_MAX_KVA
                              ? true
                              : tempGardu.uprating!.upgradeCantolToPortal,
                        },
                      });
                    }}
                    className="w-full p-1.5 border border-sky-300 rounded-lg bg-white text-xs font-bold text-sky-900"
                  >
                    {activeOptions.map((t) => (
                      <option key={`baru-${t}`} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-1 text-[11px] text-slate-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tempGardu.uprating.bongkarTrafoLama !== false}
                    onChange={(e) =>
                      setTempGardu({
                        ...tempGardu,
                        uprating: { ...tempGardu.uprating!, bongkarTrafoLama: e.target.checked },
                      })
                    }
                    className="accent-sky-600"
                  />
                  <span>Hitung Bongkar Trafo Lama di sheet <b>RAB Bongkar (60%)</b></span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tempGardu.uprating.komisioning !== false}
                    onChange={(e) =>
                      setTempGardu({
                        ...tempGardu,
                        uprating: { ...tempGardu.uprating!, komisioning: e.target.checked },
                      })
                    }
                    className="accent-sky-600"
                  />
                  <span>Komisioning Gardu (R1052)</span>
                </label>
                {tempGardu.jenis === "Cantol" && (
                  <label className="flex items-center gap-2 cursor-pointer text-amber-800 font-semibold">
                    <input
                      type="checkbox"
                      checked={Boolean(tempGardu.uprating.upgradeCantolToPortal)}
                      onChange={(e) =>
                        setTempGardu({
                          ...tempGardu,
                          uprating: { ...tempGardu.uprating!, upgradeCantolToPortal: e.target.checked },
                        })
                      }
                      className="accent-amber-600"
                    />
                    <span>Upgrade Cantol → Portal (+1 Tiang 12m/350daN)</span>
                  </label>
                )}
                <div className="grid grid-cols-3 gap-1 pt-0.5 text-[10px]">
                  <label className="flex items-center gap-1 cursor-pointer bg-white px-1.5 py-1 rounded border border-sky-200">
                    <input
                      type="checkbox"
                      checked={Boolean(tempGardu.uprating.upgradeRangkaTrafo)}
                      onChange={(e) =>
                        setTempGardu({
                          ...tempGardu,
                          uprating: { ...tempGardu.uprating!, upgradeRangkaTrafo: e.target.checked },
                        })
                      }
                    />
                    <span>+Rangka</span>
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer bg-white px-1.5 py-1 rounded border border-sky-200">
                    <input
                      type="checkbox"
                      checked={Boolean(tempGardu.uprating.upgradeLvBoard)}
                      onChange={(e) =>
                        setTempGardu({
                          ...tempGardu,
                          uprating: { ...tempGardu.uprating!, upgradeLvBoard: e.target.checked },
                        })
                      }
                    />
                    <span>+LV Board</span>
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer bg-white px-1.5 py-1 rounded border border-sky-200">
                    <input
                      type="checkbox"
                      checked={Boolean(tempGardu.uprating.upgradePipaInOutlet)}
                      onChange={(e) =>
                        setTempGardu({
                          ...tempGardu,
                          uprating: { ...tempGardu.uprating!, upgradePipaInOutlet: e.target.checked },
                        })
                      }
                    />
                    <span>+Pipa In/Out</span>
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Shortcut Tambah Outlet / Rehab Inlet pada Gardu ini */}
      {(onQuickAddOutletBaru || onQuickAddRehabInlet || onQuickAddRehabPhbtr) && (
        <div className="mb-3 flex gap-2">
          {onQuickAddOutletBaru && (
            <button
              type="button"
              onClick={() => onQuickAddOutletBaru(tempGardu.namaGardu || `Gardu #${selectedGarduIdx + 1}`)}
              className="flex-1 py-1.5 px-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[10.5px] font-bold cursor-pointer transition"
            >
              ⚡ + Outlet Baru
            </button>
          )}
          {onQuickAddRehabInlet && (
            <button
              type="button"
              onClick={() => onQuickAddRehabInlet(tempGardu.namaGardu || `Gardu #${selectedGarduIdx + 1}`)}
              className="flex-1 py-1.5 px-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-[10.5px] font-bold cursor-pointer transition"
            >
              🔧 + Rehab Inlet
            </button>
          )}
          {onQuickAddRehabPhbtr && (
            <button
              type="button"
              onClick={() => onQuickAddRehabPhbtr(tempGardu.namaGardu || `Gardu #${selectedGarduIdx + 1}`)}
              className="flex-1 py-1.5 px-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[10.5px] font-bold cursor-pointer transition"
            >
              🔩 + Rehab PHB TR
            </button>
          )}
        </div>
      )}

      {/* ── Kontrol Rotasi Orientasi Bebas (0-360°) ── */}
      <div className="mb-3 bg-purple-50/70 border border-purple-200 rounded-xl p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs text-purple-900 font-bold flex items-center gap-1">
            <span>🔄</span> Rotasi Simbol:
          </label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              max={360}
              value={Math.round(currentRot)}
              onChange={e => setRotation(parseInt(e.target.value) || 0)}
              className="w-16 px-1.5 py-0.5 text-center text-xs font-bold border border-purple-300 rounded bg-white font-mono"
            />
            <span className="text-xs font-bold text-purple-700">°</span>
          </div>
        </div>

        <input
          type="range"
          min={0}
          max={360}
          step={5}
          value={Math.round(currentRot)}
          onChange={e => setRotation(parseInt(e.target.value) || 0)}
          className="w-full accent-purple-600 cursor-pointer h-1.5 bg-purple-200 rounded-lg"
        />

        <div className="grid grid-cols-4 gap-1 pt-1">
          <button
            type="button"
            onClick={() => setRotation(0)}
            className={`py-1 text-[10px] font-bold rounded border transition-colors ${
              Math.round(currentRot) === 0
                ? "bg-purple-600 text-white border-purple-600 shadow-xs"
                : "bg-white text-purple-700 border-purple-200 hover:bg-purple-100"
            }`}
          >
            0° Horiz
          </button>
          <button
            type="button"
            onClick={() => setRotation(90)}
            className={`py-1 text-[10px] font-bold rounded border transition-colors ${
              Math.round(currentRot) === 90
                ? "bg-purple-600 text-white border-purple-600 shadow-xs"
                : "bg-white text-purple-700 border-purple-200 hover:bg-purple-100"
            }`}
          >
            90° Vert
          </button>
          <button
            type="button"
            onClick={() => setRotation(180)}
            className={`py-1 text-[10px] font-bold rounded border transition-colors ${
              Math.round(currentRot) === 180
                ? "bg-purple-600 text-white border-purple-600 shadow-xs"
                : "bg-white text-purple-700 border-purple-200 hover:bg-purple-100"
            }`}
          >
            180°
          </button>
          <button
            type="button"
            onClick={() => setRotation(270)}
            className={`py-1 text-[10px] font-bold rounded border transition-colors ${
              Math.round(currentRot) === 270
                ? "bg-purple-600 text-white border-purple-600 shadow-xs"
                : "bg-white text-purple-700 border-purple-200 hover:bg-purple-100"
            }`}
          >
            270°
          </button>
        </div>
      </div>

      {/* ── Kontrol Offset Posisi dari Tiang ── */}
      <div className="mb-3 bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs text-slate-700 font-bold flex items-center gap-1">
            <span>📐</span> Geser Posisi (Offset):
          </label>
          {(currentOffX !== 0 || currentOffY !== 0) && (
            <button
              type="button"
              onClick={() => setOffset(0, 0)}
              className="text-[10px] text-purple-700 hover:underline font-bold"
            >
              Reset ke Pusat
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center gap-1 bg-white border border-slate-200 rounded px-2 py-1">
            <span className="text-[10px] font-bold text-slate-500">X:</span>
            <input
              type="number"
              value={currentOffX}
              onChange={e => setOffset(parseInt(e.target.value) || 0, currentOffY)}
              className="w-full text-xs font-bold text-slate-800 outline-none font-mono"
            />
            <span className="text-[10px] text-slate-400">px</span>
          </div>
          <div className="flex items-center gap-1 bg-white border border-slate-200 rounded px-2 py-1">
            <span className="text-[10px] font-bold text-slate-500">Y:</span>
            <input
              type="number"
              value={currentOffY}
              onChange={e => setOffset(currentOffX, parseInt(e.target.value) || 0)}
              className="w-full text-xs font-bold text-slate-800 outline-none font-mono"
            />
            <span className="text-[10px] text-slate-400">px</span>
          </div>
        </div>

        {/* Nudge buttons */}
        <div className="flex items-center justify-center gap-1 pt-1">
          <button
            type="button"
            onClick={() => setOffset(currentOffX - 5, currentOffY)}
            className="px-2 py-0.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
            title="Geser Kiri 5px"
          >
            ←
          </button>
          <button
            type="button"
            onClick={() => setOffset(currentOffX, currentOffY - 5)}
            className="px-2 py-0.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
            title="Geser Atas 5px"
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => setOffset(currentOffX, currentOffY + 5)}
            className="px-2 py-0.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
            title="Geser Bawah 5px"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={() => setOffset(currentOffX + 5, currentOffY)}
            className="px-2 py-0.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
            title="Geser Kanan 5px"
          >
            →
          </button>
        </div>
      </div>

      <div className="flex gap-2 mt-4">
        <button
          onClick={onSave}
          disabled={showCantolWarning}
          className={`flex-1 font-bold py-2 rounded-xl text-xs shadow-sm transition-all ${
            showCantolWarning
              ? "bg-gray-300 text-gray-500 cursor-not-allowed"
              : "bg-purple-700 text-white hover:bg-purple-800 shadow-purple-500/25"
          }`}
        >
          Simpan Gardu
        </button>
        {gardus[selectedGarduIdx] && (
          <button
            onClick={onRemove}
            className="px-3 bg-red-50 text-red-600 font-bold py-2 rounded-xl text-xs hover:bg-red-100 border border-red-200"
          >
            Hapus
          </button>
        )}
        <button
          onClick={onClose}
          className="px-3 bg-gray-100 text-gray-700 font-bold py-2 rounded-xl text-xs hover:bg-gray-200"
        >
          Batal
        </button>
      </div>
    </div>
  );
}
