"use client";

import React from "react";
import type { SchematicKop } from "../../types/schematic";

interface Props {
  kop: SchematicKop;
  onChange: (updated: Partial<SchematicKop>) => void;
  isPrinting?: boolean;
}

/**
 * Kop Gambar Resmi PLN UP3 Kupang / ULP Kupang (kanvas interaktif & export).
 */
export default function KopGambar({ kop, onChange, isPrinting = false }: Props) {
  return (
    <div className="w-full bg-white border border-slate-900 text-slate-900 font-sans text-[10px] leading-tight select-none flex flex-col justify-between">
      {/* ─── Baris 1: Logo PLN Resmi + Header UP3 Kupang & Judul Pekerjaan ─── */}
      <div className="flex border-b border-slate-900">
        {/* Kotak Logo PLN Kuning */}
        <div className="w-16 p-1.5 flex flex-col items-center justify-center border-r border-slate-900 bg-white flex-shrink-0">
          <div className="w-11 h-12 bg-amber-400 p-1 rounded-xs flex flex-col items-center justify-between border border-slate-800 shadow-xs">
            <svg viewBox="0 0 100 120" className="w-8 h-9">
              <polygon points="56,6 22,60 50,60 40,114 76,50 50,50" fill="#dc2626" stroke="#991b1b" strokeWidth="2" strokeLinejoin="round" />
              <path d="M12,94 Q50,84 88,94" fill="none" stroke="#2563eb" strokeWidth="6" strokeLinecap="round" />
              <path d="M18,104 Q50,94 82,104" fill="none" stroke="#2563eb" strokeWidth="5" strokeLinecap="round" />
              <path d="M24,114 Q50,104 76,114" fill="none" stroke="#2563eb" strokeWidth="4" strokeLinecap="round" />
            </svg>
            <span className="font-black text-[8.5px] text-blue-700 tracking-wider leading-none">
              PLN
            </span>
          </div>
        </div>

        {/* Instansi & Nama Pekerjaan */}
        <div className="flex-1 flex flex-col justify-center text-center">
          <div className="px-2 py-1 border-b border-slate-900">
            <h2 className="font-extrabold text-[10px] tracking-tight text-slate-950 uppercase">
              PT PLN (PERSERO) UNIT PELAKSANA PELAYANAN PELANGGAN KUPANG
            </h2>
            {isPrinting ? (
              <h3 className="font-bold text-[9.5px] text-slate-800 uppercase">
                {kop.unit || "UNIT LAYANAN PELANGGAN KUPANG"}
              </h3>
            ) : (
              <input
                type="text"
                value={kop.unit}
                onChange={(e) => onChange({ unit: e.target.value })}
                className="w-full text-center font-bold text-[9.5px] text-slate-800 uppercase border-b border-dashed border-transparent hover:border-slate-300 focus:border-blue-500 outline-none bg-transparent"
                title="Klik untuk ubah nama ULP"
              />
            )}
          </div>
          <div className="px-2 py-1.5 flex items-center justify-center">
            {isPrinting ? (
              <h3 className="font-black text-[10.5px] text-slate-950 uppercase tracking-tight">
                {kop.namaPekerjaan?.toUpperCase().startsWith("PEKERJAAN")
                  ? kop.namaPekerjaan
                  : `PEKERJAAN KONSTRUKSI JARINGAN DISTRIBUSI ${kop.namaPekerjaan || "..."}`}
              </h3>
            ) : (
              <input
                type="text"
                value={kop.namaPekerjaan}
                onChange={(e) => onChange({ namaPekerjaan: e.target.value })}
                placeholder="PEKERJAAN KONSTRUKSI JARINGAN DISTRIBUSI..."
                className="w-full font-black text-[10.5px] text-slate-950 uppercase tracking-tight text-center border-b border-dashed border-slate-300 hover:border-slate-500 focus:border-blue-500 outline-none bg-transparent py-0.5"
                title="Klik untuk ubah judul pekerjaan"
              />
            )}
          </div>
        </div>
      </div>

      {/* ─── Baris 2: Info Lokasi, Skala, Nomor Gambar & Tanggal ─── */}
      <div className="grid grid-cols-12 border-b border-slate-900 text-[9px]">
        <div className="col-span-7 p-1.5 border-r border-slate-900 space-y-0.5">
          <div className="grid grid-cols-[74px_1fr] gap-x-1">
            <span className="font-semibold text-slate-700">Lokasi / Alamat</span>
            {isPrinting ? (
              <span>: {kop.lokasi || "-"}</span>
            ) : (
              <input
                type="text"
                value={kop.lokasi || ""}
                onChange={(e) => onChange({ lokasi: e.target.value })}
                placeholder="-"
                className="border-b border-dashed border-slate-200 hover:border-slate-400 focus:border-blue-500 outline-none bg-transparent"
              />
            )}
          </div>
          <div className="grid grid-cols-[74px_1fr] gap-x-1">
            <span className="font-semibold text-slate-700">Skala / Kertas</span>
            <span>: {kop.skala || "NTS"} / {kop.ukuranKertas || "A4"}</span>
          </div>
        </div>

        <div className="col-span-5 p-1.5 bg-slate-50/50 space-y-0.5">
          <div className="grid grid-cols-[74px_1fr] gap-x-1">
            <span className="font-semibold text-slate-700">Nomor Gambar</span>
            {isPrinting ? (
              <span className="font-mono font-bold truncate">{kop.nomorGambar || "-"}</span>
            ) : (
              <input
                type="text"
                value={kop.nomorGambar}
                onChange={(e) => onChange({ nomorGambar: e.target.value })}
                className="font-mono font-bold border-b border-dashed border-slate-200 hover:border-slate-400 focus:border-blue-500 outline-none bg-transparent"
                placeholder="01/SKEMATIK/..."
              />
            )}
          </div>
          <div className="grid grid-cols-[74px_1fr] gap-x-1">
            <span className="font-semibold text-slate-700">Tanggal</span>
            <span>: {kop.tglSurvey || new Date().toLocaleDateString("id-ID")}</span>
          </div>
        </div>
      </div>

      {/* ─── Baris 3: Tiga Kolom Persetujuan Resmi UP3 Kupang ─── */}
      <div className="grid grid-cols-3 divide-x divide-slate-900 text-center text-[9px]">
        {[
          { role: "DISETUJUI", staff: "STAFF TEKNIK", field: "disurveyOleh" as const, val: kop.disurveyOleh },
          { role: "DISETUJUI", staff: "TL TEKNIK", field: "diperiksaOleh" as const, val: kop.diperiksaOleh },
          { role: "DISETUJUI", staff: "MULP KUPANG", field: "disetujuiOleh" as const, val: kop.disetujuiOleh },
        ].map((item) => (
          <div key={item.staff} className="p-1.5 flex flex-col justify-between min-h-[58px]">
            <span className="font-bold text-[8.5px] uppercase text-slate-900">{item.role}</span>
            <div className="h-4 flex items-center justify-center text-[9px] text-slate-300">
              {/* Ruang paraf */}
            </div>
            <div className="flex flex-col">
              <span className="text-[8px] font-semibold text-slate-600 uppercase">{item.staff}</span>
              {isPrinting ? (
                <span className="font-bold text-[9px] uppercase text-slate-950 truncate">{item.val || "-"}</span>
              ) : (
                <input
                  type="text"
                  value={item.val}
                  onChange={(e) => onChange({ [item.field]: e.target.value })}
                  placeholder="Nama"
                  className="text-center font-bold text-[9px] uppercase border-b border-dashed border-slate-200 hover:border-slate-400 focus:border-blue-500 outline-none bg-transparent"
                />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
