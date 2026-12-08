"use client";

import { useMemo, useState } from "react";
import { SisipPoleConfig } from "../../types/spark";
import {
  getValidKekuatanTiang,
  getValidTiangCombo,
  getValidTinggiTiang,
  handleTiangMaterialChange,
  handleTiangTinggiChange,
  MaterialTiang,
} from "../../lib/assetStyles";

export interface NearbyBranchCandidate {
  layerId: number;
  label: string;
  poleIdx: number;
  jenisJaringan: string;
  distM: number;
}

interface SisipModalProps {
  mode: "drag-to-span" | "click-insert" | "snap-point" | "edit-sisip";
  hostLabel: string;
  hostJenisJaringan: string;
  hostStatusJaringan?: string;
  initialConfig: SisipPoleConfig;
  branchLabel?: string;
  branchJenisJaringan?: string;
  nearbyBranchCandidate?: NearbyBranchCandidate | null;
  onConfirmSisip: (config: SisipPoleConfig, connectNearbyBranch?: boolean) => void;
  onMoveOnly?: () => void;
  onCancel: () => void;
}

export default function SisipModal({
  mode,
  hostLabel,
  hostJenisJaringan,
  hostStatusJaringan,
  initialConfig,
  branchLabel,
  branchJenisJaringan,
  nearbyBranchCandidate,
  onConfirmSisip,
  onMoveOnly,
  onCancel,
}: SisipModalProps) {
  const normalizedInitial = useMemo(() => {
    const combo = getValidTiangCombo(
      initialConfig.material,
      initialConfig.tinggi,
      initialConfig.kekuatan
    );
    return {
      material: combo.material,
      tinggi: combo.tinggi,
      kekuatan: combo.kekuatan,
      isJtmSupport: initialConfig.isJtmSupport,
    };
  }, [initialConfig]);

  const [material, setMaterial] = useState<MaterialTiang>(normalizedInitial.material);
  const [tinggi, setTinggi] = useState<number>(normalizedInitial.tinggi);
  const [kekuatan, setKekuatan] = useState<number>(normalizedInitial.kekuatan);

  const hostHasSutm =
    hostJenisJaringan.includes("SUTM") || hostJenisJaringan.includes("Underbuild");
  const hostHasSkutm = hostJenisJaringan.includes("SKUTM");
  const hostHasJtm = hostHasSutm || hostHasSkutm;
  const hostHasJtr =
    hostJenisJaringan.includes("SKUTR") || hostJenisJaringan.includes("Underbuild");
  const isDualHost = hostHasJtm && hostHasJtr;

  const [isJtmSupport, setIsJtmSupport] = useState<boolean>(() => {
    if (typeof normalizedInitial.isJtmSupport === "boolean") {
      return normalizedInitial.isJtmSupport;
    }
    return hostHasJtm && !hostHasJtr;
  });

  const [connectNearbyBranch, setConnectNearbyBranch] = useState<boolean>(
    Boolean(nearbyBranchCandidate)
  );

  const validHeights = useMemo(() => getValidTinggiTiang(material), [material]);
  const validStrengths = useMemo(
    () => getValidKekuatanTiang(material, tinggi),
    [material, tinggi]
  );

  const canSupportJtm = hostHasJtm && tinggi >= 11;
  const effectiveJtmSupport = canSupportJtm
    ? (isDualHost ? isJtmSupport : isJtmSupport || !hostHasJtr)
    : false;

  const activeBranchJenis =
    branchJenisJaringan ||
    (connectNearbyBranch && nearbyBranchCandidate ? nearbyBranchCandidate.jenisJaringan : undefined);

  const activeBranchLabel =
    branchLabel ||
    (connectNearbyBranch && nearbyBranchCandidate ? nearbyBranchCandidate.label : undefined);

  const effectiveHasJtr = hostHasJtr || (hostHasJtm && !effectiveJtmSupport);

  const materialPreview = useMemo(() => {
    const items: string[] = [];
    items.push(
      `1x Tiang ${material === "Baja" ? "Besi/Baja" : "Beton"} ${tinggi} m - ${kekuatan} daN`
    );

    if (effectiveHasJtr) {
      items.push("1 set Suspension Assembly JTR LVTC + Penomoran & ESDM/Pondasi");
    } else {
      items.push("Penomoran Tiang, ESDM & Pondasi/Finishing");
    }

    if (effectiveJtmSupport) {
      if (hostHasSutm) {
        items.push("1x Travers/Cross Arm + 3x Isolator Tumpu (topang JTM eksisting)");
      } else if (hostHasSkutm) {
        items.push("1 set Intermediate/Suspension Assembly SKUTM (topang JTM eksisting)");
      }
    }

    if (activeBranchJenis) {
      if (activeBranchJenis.includes("SUTM") && !activeBranchJenis.includes("SKUTR")) {
        items.push("Tap cabang SUTM: 1x Cross Arm A3 + 3x Isolator Tarik + 3x Live Line Connector");
      } else if (activeBranchJenis.includes("SKUTM")) {
        items.push("Tap cabang SKUTM: 1 set Dead End & Terminating SKUTM");
      } else {
        items.push("Tap cabang JTR: 1 set Fixed Dead End JTR + Sistim Kumisan / Tap Connector");
      }
    }

    return items;
  }, [material, tinggi, kekuatan, effectiveHasJtr, effectiveJtmSupport, hostHasSutm, hostHasSkutm, activeBranchJenis]);

  const handleMaterialSwitch = (nextMat: MaterialTiang) => {
    const prevTinggi = tinggi;
    const combo = handleTiangMaterialChange(nextMat, tinggi, kekuatan);
    setMaterial(combo.material);
    setTinggi(combo.tinggi);
    setKekuatan(combo.kekuatan);
    if (combo.tinggi < 11) {
      setIsJtmSupport(false);
    } else if (prevTinggi < 11 && hostHasJtm) {
      setIsJtmSupport(true);
    }
  };

  const handleHeightSwitch = (nextHeight: number) => {
    const prevTinggi = tinggi;
    const combo = handleTiangTinggiChange(nextHeight, material, kekuatan);
    setTinggi(combo.tinggi);
    setKekuatan(combo.kekuatan);
    if (combo.tinggi < 11) {
      setIsJtmSupport(false);
    } else if (prevTinggi < 11 && hostHasJtm) {
      setIsJtmSupport(true);
    }
  };

  const handleConfirm = () => {
    onConfirmSisip(
      {
        material,
        tinggi,
        kekuatan,
        isJtmSupport: isDualHost || hostHasJtm ? effectiveJtmSupport : undefined,
      },
      mode === "click-insert" && nearbyBranchCandidate ? connectNearbyBranch : undefined
    );
  };

  const titleText =
    mode === "edit-sisip"
      ? "Edit Spesifikasi Tiang Sisipan"
      : "Apakah mau sisip tiang di sini?";

  const confirmButtonText =
    mode === "edit-sisip"
      ? "Simpan Perubahan"
      : mode === "drag-to-span"
      ? "Ya, Sisip Tiang & Sambungkan"
      : "Ya, Sisip Tiang Baru";

  const isExistingHost = hostStatusJaringan === "Existing";

  return (
    <div
      className="fixed inset-0 z-[2100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sisip-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 bg-gradient-to-r from-indigo-600 to-blue-600 px-5 py-4 text-white">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/20 text-sm">
                ➕
              </span>
              <h3 id="sisip-modal-title" className="text-base font-bold leading-snug">
                {titleText}
              </h3>
            </div>
            <p className="mt-1 text-xs text-blue-100">
              Jaringan target: <span className="font-semibold text-white">{hostLabel}</span> (
              {hostJenisJaringan}
              {isExistingHost ? " • Eksisting" : ""})
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Tutup modal sisip"
            className="rounded-lg p-1 text-white/80 hover:bg-white/20 hover:text-white transition"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[75vh] overflow-y-auto px-5 py-4 space-y-4">
          {isExistingHost && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              <span className="font-semibold">Info RAB:</span> Jaringan{" "}
              <span className="font-semibold">Existing</span> tidak masuk hitungan biaya. Hanya{" "}
              <span className="font-semibold">tiang sisipan baru</span> beserta material penyambungnya
              yang ditambahkan ke RAB KHS 2026.
            </div>
          )}

          {mode === "drag-to-span" && branchLabel && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900">
              Titik cabang dari <span className="font-semibold">{branchLabel}</span> akan disambungkan
              ke tiang sisipan baru di bentang ini.
            </div>
          )}

          {mode === "click-insert" && nearbyBranchCandidate && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-950">
              <input
                type="checkbox"
                checked={connectNearbyBranch}
                onChange={(e) => setConnectNearbyBranch(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>
                Sambungkan sekalian ujung jaringan{" "}
                <span className="font-semibold">{nearbyBranchCandidate.label}</span> (
                {nearbyBranchCandidate.jenisJaringan}, jarak ~{nearbyBranchCandidate.distM.toFixed(1)} m)
                ke tiang sisipan ini
              </span>
            </label>
          )}

          {/* Material Tiang */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Material Tiang Baru</label>
            <div className="grid grid-cols-2 gap-2">
              {(["Beton", "Baja"] as MaterialTiang[]).map((mat) => {
                const active = material === mat;
                return (
                  <button
                    key={mat}
                    type="button"
                    onClick={() => handleMaterialSwitch(mat)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      active
                        ? "border-indigo-600 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-500/20"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {mat === "Baja" ? "Tiang Besi / Baja" : "Tiang Beton"}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tinggi & Kekuatan */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="sisip-tinggi"
                className="block text-xs font-semibold text-slate-700"
              >
                Tinggi Tiang (m)
              </label>
              <select
                id="sisip-tinggi"
                value={tinggi}
                onChange={(e) => handleHeightSwitch(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                {validHeights.map((h) => (
                  <option key={h} value={h}>
                    {h} meter
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="sisip-kekuatan"
                className="block text-xs font-semibold text-slate-700"
              >
                Kekuatan (daN)
              </label>
              <select
                id="sisip-kekuatan"
                value={kekuatan}
                onChange={(e) => setKekuatan(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                {validStrengths.map((k) => (
                  <option key={k} value={k}>
                    {k} daN
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* JTM Support Toggle for dual/JTM span */}
          {hostHasJtm && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={effectiveJtmSupport}
                  disabled={!canSupportJtm}
                  onChange={(e) => setIsJtmSupport(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                />
                <span>
                  <span className="font-semibold text-slate-800">
                    Topang Jaringan Tegangan Menengah (SUTM/SKUTM) juga
                  </span>
                  {!canSupportJtm ? (
                    <span className="mt-0.5 block text-[11px] text-amber-700">
                      Tiang {tinggi} m hanya menopang JTR (pilih ≥ 11 m untuk menopang JTM eksisting).
                    </span>
                  ) : (
                    <span className="mt-0.5 block text-[11px] text-slate-500">
                      Tambahkan Travers + 3x Isolator Tumpu pada tiang sisipan ini.
                    </span>
                  )}
                </span>
              </label>
            </div>
          )}

          {/* Live KHS Material Preview */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-3">
            <div className="flex items-center justify-between text-xs font-bold text-emerald-900">
              <span>Material KHS 2026 yang ditambahkan</span>
              {activeBranchLabel && (
                <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                  + Sambung {activeBranchLabel}
                </span>
              )}
            </div>
            <ul className="mt-2 space-y-1 text-[11px] text-emerald-950">
              {materialPreview.map((item, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span className="mt-0.5 text-emerald-600">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3.5 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
          >
            Batal
          </button>

          {onMoveOnly && mode === "drag-to-span" && (
            <button
              type="button"
              onClick={onMoveOnly}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              Hanya Geser Biasa
            </button>
          )}

          {onMoveOnly && mode === "snap-point" && (
            <button
              type="button"
              onClick={onMoveOnly}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              Letak Tanpa Sisip
            </button>
          )}

          <button
            type="button"
            onClick={handleConfirm}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 transition"
          >
            {confirmButtonText}
          </button>
        </div>
      </div>
    </div>
  );
}
