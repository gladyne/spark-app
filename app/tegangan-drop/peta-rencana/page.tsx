import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Peta Rencana Tegangan Drop 2027–2028 · ULP Kupang — SPARK",
  description:
    "Peta Rencana Perbaikan Tegangan Drop 2027–2028 ULP Kupang: sebaran per kawasan, rincian pekerjaan, dan rekap penyulang.",
};

export default function PetaRencanaTeganganDropPage() {
  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100 font-sans">
      <header className="shrink-0 border-b border-slate-800 bg-slate-900/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/dashboard"
              className="flex items-center gap-2 text-left"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-amber-500 text-base shadow">
                ⚡
              </span>
              <span className="text-lg font-extrabold tracking-tight bg-gradient-to-r from-blue-300 to-amber-200 bg-clip-text text-transparent">
                SPARK
              </span>
            </Link>

            <nav aria-label="Navigasi halaman" className="flex flex-wrap items-center gap-2">
              <Link
                href="/tegangan-drop"
                className="rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-sky-500/50 hover:text-white"
              >
                ← Tegangan Drop
              </Link>
              <Link
                href="/dashboard"
                className="rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-blue-500/50 hover:text-white"
              >
                📁 Dashboard
              </Link>
              <Link
                href="/"
                className="rounded-lg border border-blue-500/30 bg-blue-500/15 px-2.5 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-500/25"
              >
                🗺️ Peta GIS
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline text-xs font-medium text-slate-400">
              Peta Rencana Tegangan Drop 2027–2028 · ULP Kupang
            </span>
            <a
              href="/Peta_Rencana_Tegangan_Drop_2027_2028_ULP_Kupang.html?v=2"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
            >
              Buka HTML Asli ↗
            </a>
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1">
        <iframe
          src="/Peta_Rencana_Tegangan_Drop_2027_2028_ULP_Kupang.html?v=2"
          title="Peta Rencana Perbaikan Tegangan Drop 2027–2028 ULP Kupang"
          className="h-full w-full border-0 bg-white"
        />
      </main>
    </div>
  );
}
