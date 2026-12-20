"use client";

import Image from "next/image";
import { useSession, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState, useEffect, useCallback, useMemo } from "react";

type ProjectCategory = "" | "PBPD" | "KEHANDALAN" | "SUSUT_DROP";
type SortBy = "updated-desc" | "name-asc" | "updated-asc";
type ViewMode = "grid" | "list";

type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  category?: string;
  createdAt: string;
  updatedAt: string;
};

const CATEGORY_OPTIONS: {
  value: Exclude<ProjectCategory, "">;
  label: string;
  pillLabel: string;
  desc: string;
  badgeCls: string;
  activePillCls: string;
  accentBarCls: string;
}[] = [
  {
    value: "PBPD",
    label: "PBPD (Pasang Baru & Perubahan Daya)",
    pillLabel: "PBPD",
    desc: "Pasang Baru dan Perubahan Daya pelanggan",
    badgeCls: "bg-emerald-50 text-emerald-700 border-emerald-200",
    activePillCls: "bg-emerald-600 text-white border-emerald-600 shadow-sm",
    accentBarCls: "from-emerald-500 to-teal-500",
  },
  {
    value: "KEHANDALAN",
    label: "Kehandalan (Rehab Jaringan)",
    pillLabel: "Kehandalan",
    desc: "Rehab jaringan & peningkatan keandalan",
    badgeCls: "bg-amber-50 text-amber-800 border-amber-200",
    activePillCls: "bg-amber-500 text-white border-amber-500 shadow-sm",
    accentBarCls: "from-amber-500 to-orange-500",
  },
  {
    value: "SUSUT_DROP",
    label: "Susut & Tegangan Drop (Perluasan JTR/JTM/Sisip)",
    pillLabel: "Susut & Drop",
    desc: "Perluasan JTR, JTM, dan Gardu Sisip",
    badgeCls: "bg-blue-50 text-blue-700 border-blue-200",
    activePillCls: "bg-blue-600 text-white border-blue-600 shadow-sm",
    accentBarCls: "from-blue-500 to-indigo-600",
  },
];

function inferCategory(name: string, description: string): ProjectCategory {
  const text = `${name} ${description}`.toLowerCase();
  if (/\b(pbpd|pasang baru|perubahan daya|pb|pd)\b/i.test(text)) return "PBPD";
  if (/(kehandalan|rehab)/i.test(text)) return "KEHANDALAN";
  if (/(susut|tegangan drop|perluasan|jtr|jtm|gardu sisip|pecah beban|uprating)/i.test(text)) {
    return "SUSUT_DROP";
  }
  return "";
}

function getEffectiveCategory(p: ProjectSummary): ProjectCategory {
  if (p.category === "PBPD" || p.category === "KEHANDALAN" || p.category === "SUSUT_DROP") {
    return p.category;
  }
  return inferCategory(p.name, p.description);
}

function formatRelativeTime(dateStr: string): string {
  const d = new Date(dateStr);
  const diffMs = Date.now() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "Baru saja";
  if (diffMin < 60) return `${diffMin} menit lalu`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} jam lalu`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "Kemarin";
  if (diffDays < 7) return `${diffDays} hari lalu`;
  return d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatFullDateTime(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function DashboardPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);

  // Create Modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newCategory, setNewCategory] = useState<ProjectCategory>("");
  const [creatingTarget, setCreatingTarget] = useState<"map" | "schematic" | null>(null);

  // Edit Modal (name, description, category)
  const [editingProject, setEditingProject] = useState<ProjectSummary | null>(null);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editCategory, setEditCategory] = useState<ProjectCategory>("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete Confirmation Modal
  const [deletingProject, setDeletingProject] = useState<ProjectSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Filters & View
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<"ALL" | ProjectCategory>("ALL");
  const [sortBy, setSortBy] = useState<SortBy>("updated-desc");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  const fetchProjects = useCallback(async () => {
    try {
      const res = await fetch("/api/projects");
      if (res.ok) {
        const data = await res.json();
        setProjects(data);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
      return;
    }
    if (status === "authenticated") {
      fetchProjects();
    }
  }, [status, router, fetchProjects]);

  const handleCreate = async (target: "map" | "schematic") => {
    if (!newName.trim()) return;
    setCreatingTarget(target);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          description: newDesc.trim(),
          category: newCategory,
        }),
      });
      if (res.ok) {
        const proj = await res.json();
        setShowNewModal(false);
        setNewName("");
        setNewDesc("");
        setNewCategory("");
        router.push(target === "schematic" ? `/schematic?project=${proj.id}` : `/?project=${proj.id}`);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setCreatingTarget(null);
    }
  };

  const openEditModal = (p: ProjectSummary) => {
    setEditingProject(p);
    setEditName(p.name);
    setEditDesc(p.description || "");
    setEditCategory(getEffectiveCategory(p));
  };

  const handleSaveEdit = async () => {
    if (!editingProject || !editName.trim()) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/projects/${editingProject.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          description: editDesc.trim(),
          category: editCategory,
        }),
      });
      if (res.ok) {
        setProjects(prev =>
          prev.map(p =>
            p.id === editingProject.id
              ? {
                  ...p,
                  name: editName.trim(),
                  description: editDesc.trim(),
                  category: editCategory,
                  updatedAt: new Date().toISOString(),
                }
              : p
          )
        );
        setEditingProject(null);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingProject) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/projects/${deletingProject.id}`, { method: "DELETE" });
      if (res.ok) {
        setProjects(prev => prev.filter(p => p.id !== deletingProject.id));
        setDeletingProject(null);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsDeleting(false);
    }
  };

  const categoryCounts = useMemo(() => {
    const counts: Record<"ALL" | ProjectCategory, number> = {
      ALL: projects.length,
      PBPD: 0,
      KEHANDALAN: 0,
      SUSUT_DROP: 0,
      "": 0,
    };
    for (const p of projects) {
      const cat = getEffectiveCategory(p);
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = projects.filter(p => {
      const cat = getEffectiveCategory(p);
      if (selectedCategory !== "ALL" && cat !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.description && p.description.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === "name-asc") return a.name.localeCompare(b.name, "id");
      const ta = new Date(a.updatedAt).getTime();
      const tb = new Date(b.updatedAt).getTime();
      return sortBy === "updated-asc" ? ta - tb : tb - ta;
    });
  }, [projects, searchQuery, selectedCategory, sortBy]);

  const userName = session?.user?.name || "Pengguna";
  const userInitial = userName.trim().charAt(0).toUpperCase() || "P";

  if (status === "loading" || loading) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-indigo-950 h-16" />
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
          <div className="h-32 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map(i => (
              <div key={i} className="h-28 rounded-2xl bg-slate-200 animate-pulse" />
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} className="h-44 rounded-2xl bg-slate-200 animate-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col">
      {/* ─── Sticky Branded Top Navigation ─── */}
      <header className="sticky top-0 z-30 bg-slate-950/95 backdrop-blur-md border-b border-slate-800/80 shadow-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Brand */}
          <button
            type="button"
            onClick={() => router.push("/")}
            className="flex items-center gap-3 text-left group cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-white p-0.5 shadow-sm flex items-center justify-center overflow-hidden">
              <Image src="/pln-logo.png" alt="Logo PLN" width={32} height={44} className="w-full h-full object-contain" priority />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-black tracking-tight text-white group-hover:text-amber-300 transition-colors">
                  SPARK
                </span>
                <span className="hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/20 text-blue-200 border border-blue-400/30">
                  PLN UP3 Kupang
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block leading-none mt-0.5">
                Sistem Pemetaan Pintar Rencana Kelistrikan
              </p>
            </div>
          </button>

          {/* User Profile & Logout */}
          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800">
              <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-black text-xs flex items-center justify-center">
                {userInitial}
              </div>
              <span className="text-xs font-semibold text-slate-200 hidden sm:inline max-w-[160px] truncate">
                {userName}
              </span>
            </div>
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-200 text-xs font-bold transition cursor-pointer"
            >
              Keluar
            </button>
          </div>
        </div>
      </header>

      {/* ─── Hero Welcome & Quick Mode Launcher ─── */}
      <section className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 text-white border-b border-slate-800">
        <div
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage: "radial-gradient(circle, white 1px, transparent 1px)",
            backgroundSize: "22px 22px",
          }}
        />
        <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-blue-500/20 blur-3xl pointer-events-none" />

        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 py-7 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-blue-300 mb-1">
                Dashboard Workspace
              </p>
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                Halo, {userName}
              </h1>
              <p className="text-sm text-slate-300 mt-1">
                Pilih mode kerja atau lanjutkan salah satu dari{" "}
                <span className="font-bold text-white">{projects.length} project</span> tersimpan.
              </p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className="px-5 py-3 rounded-xl bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-400 hover:to-indigo-500 text-white text-sm font-extrabold shadow-lg shadow-blue-900/40 transition-all hover:-translate-y-0.5 active:translate-y-0 flex items-center gap-2 cursor-pointer"
              >
                <span className="text-base leading-none">+</span>
                <span>Buat Project Baru</span>
              </button>
            </div>
          </div>

          {/* 3 Quick Mode Launcher Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => router.push("/")}
              className="group text-left p-4 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 hover:border-blue-400/50 backdrop-blur-xs transition-all flex items-start gap-3.5 cursor-pointer"
            >
              <div className="w-11 h-11 rounded-xl bg-blue-500/25 border border-blue-400/40 flex items-center justify-center text-xl flex-shrink-0 group-hover:scale-105 transition-transform">
                🗺️
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-sm text-white">Peta GIS (Draft / Cepat)</span>
                  <span className="text-xs text-blue-300 group-hover:translate-x-0.5 transition-transform">→</span>
                </div>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  Gambar jaringan di peta satelit, hitung RAB KHS 2026 &amp; export PDF.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => router.push("/schematic")}
              className="group text-left p-4 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 hover:border-amber-400/50 backdrop-blur-xs transition-all flex items-start gap-3.5 cursor-pointer"
            >
              <div className="w-11 h-11 rounded-xl bg-amber-500/25 border border-amber-400/40 flex items-center justify-center text-xl flex-shrink-0 group-hover:scale-105 transition-transform">
                📐
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-sm text-white">Mode Skematik (SLD)</span>
                  <span className="text-xs text-amber-300 group-hover:translate-x-0.5 transition-transform">→</span>
                </div>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  Kanvas Single Line Diagram, isi data survei, Kop PLN &amp; export A2/A4.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => router.push("/tegangan-drop")}
              className="group text-left p-4 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 hover:border-rose-400/50 backdrop-blur-xs transition-all flex items-start gap-3.5 cursor-pointer"
            >
              <div className="w-11 h-11 rounded-xl bg-rose-500/25 border border-rose-400/40 flex items-center justify-center text-xl flex-shrink-0 group-hover:scale-105 transition-transform">
                📉
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-sm text-white">Tegangan Drop</span>
                  <span className="text-xs text-rose-300 group-hover:translate-x-0.5 transition-transform">→</span>
                </div>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  Rekap laporan tegangan drop, peta titik kritis &amp; usulan penanganan.
                </p>
              </div>
            </button>
          </div>
        </div>
      </section>

      {/* ─── Main Content: Stats + Filter + Project Grid ─── */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-7 space-y-6">
        {/* Interactive KPI Cards */}
        {projects.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => setSelectedCategory("ALL")}
              className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                selectedCategory === "ALL"
                  ? "bg-white border-slate-900 shadow-md ring-2 ring-slate-900/10"
                  : "bg-white border-slate-200 hover:border-slate-300 shadow-xs"
              }`}
            >
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Total Project</p>
              <p className="text-2xl font-black text-slate-900 mt-1">{categoryCounts.ALL}</p>
            </button>
            {CATEGORY_OPTIONS.map(opt => {
              const active = selectedCategory === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setSelectedCategory(active ? "ALL" : opt.value)}
                  className={`text-left p-4 rounded-2xl border transition-all cursor-pointer relative overflow-hidden ${
                    active
                      ? "bg-white border-blue-500 shadow-md ring-2 ring-blue-500/15"
                      : "bg-white border-slate-200 hover:border-slate-300 shadow-xs"
                  }`}
                >
                  <div className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${opt.accentBarCls}`} />
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    {opt.pillLabel}
                  </p>
                  <div className="flex items-baseline justify-between gap-2 mt-1">
                    <p className="text-2xl font-black text-slate-900">{categoryCounts[opt.value]}</p>
                    <span className="text-[10px] font-semibold text-slate-400 truncate">{opt.desc}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Search, Filter Pills, Sort & View Switcher */}
        {projects.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              {/* Search */}
              <div className="relative flex-1">
                <svg
                  className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2.5}
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="M21 21l-4.35-4.35" />
                </svg>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Cari nama atau deskripsi project..."
                  className="w-full pl-10 pr-9 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm font-medium text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    title="Hapus pencarian"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-600 text-xs font-bold flex items-center justify-center cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* Sort & View Mode */}
              <div className="flex items-center gap-2">
                <select
                  aria-label="Urutkan project"
                  value={sortBy}
                  onChange={e => setSortBy(e.target.value as SortBy)}
                  className="px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="updated-desc">Terbaru diubah</option>
                  <option value="name-asc">Nama (A–Z)</option>
                  <option value="updated-asc">Terlama diubah</option>
                </select>

                <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    title="Tampilan Kartu (Grid)"
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      viewMode === "grid"
                        ? "bg-white text-blue-700 shadow-xs"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    ⊞
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("list")}
                    title="Tampilan Daftar (List)"
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      viewMode === "list"
                        ? "bg-white text-blue-700 shadow-xs"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    ☰
                  </button>
                </div>
              </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">
                Filter:
              </span>
              <button
                type="button"
                onClick={() => setSelectedCategory("ALL")}
                className={`px-3 py-1 rounded-full text-xs font-bold border transition cursor-pointer ${
                  selectedCategory === "ALL"
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                }`}
              >
                Semua ({categoryCounts.ALL})
              </button>
              {CATEGORY_OPTIONS.map(opt => {
                const active = selectedCategory === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSelectedCategory(active ? "ALL" : opt.value)}
                    title={opt.label}
                    className={`px-3 py-1 rounded-full text-xs font-bold border transition cursor-pointer ${
                      active
                        ? opt.activePillCls
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {opt.pillLabel} ({categoryCounts[opt.value]})
                  </button>
                );
              })}
              {categoryCounts[""] > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory(selectedCategory === "" ? "ALL" : "")}
                  className={`px-3 py-1 rounded-full text-xs font-bold border transition cursor-pointer ${
                    selectedCategory === ""
                      ? "bg-slate-700 text-white border-slate-700"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  Lainnya ({categoryCounts[""]})
                </button>
              )}
              {(selectedCategory !== "ALL" || searchQuery) && (
                <span className="ml-auto text-xs font-semibold text-slate-500">
                  Menampilkan {filteredProjects.length} dari {projects.length} project
                </span>
              )}
            </div>
          </div>
        )}

        {/* ─── Project List / Grid ─── */}
        {projects.length === 0 ? (
          <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-12 text-center space-y-4">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-3xl">
              📁
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Belum ada project tersimpan</h2>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                Buat project baru untuk mulai menggambar jaringan distribusi di Peta GIS atau Mode Skematik.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-sm font-bold shadow-md cursor-pointer"
            >
              + Buat Project Pertama
            </button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
            <div className="text-4xl">🔍</div>
            <p className="text-base font-bold text-slate-800">Tidak ada project yang cocok</p>
            <p className="text-xs text-slate-500">
              Coba ubah kata kunci pencarian atau reset filter klasifikasi.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setSelectedCategory("ALL");
              }}
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Reset Filter
            </button>
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredProjects.map(p => {
              const effectiveCat = getEffectiveCategory(p);
              const catMeta = CATEGORY_OPTIONS.find(c => c.value === effectiveCat);
              return (
                <div
                  key={p.id}
                  onClick={() => router.push(`/?project=${p.id}`)}
                  className="group bg-white rounded-2xl border border-slate-200 hover:border-blue-400 shadow-xs hover:shadow-lg transition-all overflow-hidden flex flex-col justify-between cursor-pointer relative"
                >
                  {/* Accent Top Stripe */}
                  <div
                    className={`h-1.5 w-full bg-gradient-to-r ${
                      catMeta ? catMeta.accentBarCls : "from-slate-300 to-slate-400"
                    }`}
                  />

                  <div className="p-5 flex-1 flex flex-col">
                    {/* Top Meta Row */}
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          catMeta
                            ? catMeta.badgeCls
                            : "bg-slate-100 text-slate-600 border-slate-200"
                        }`}
                      >
                        {catMeta ? catMeta.pillLabel : "Umum"}
                      </span>

                      <div
                        className="flex items-center gap-1"
                        onClick={e => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          title="Edit nama, deskripsi, atau klasifikasi"
                          className="w-7 h-7 rounded-lg bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-200 text-slate-500 hover:text-blue-700 text-xs flex items-center justify-center transition cursor-pointer"
                        >
                          ✏️
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingProject(p)}
                          title="Hapus project"
                          className="w-7 h-7 rounded-lg bg-slate-50 hover:bg-red-50 border border-slate-200 hover:border-red-200 text-slate-400 hover:text-red-600 text-xs flex items-center justify-center transition cursor-pointer"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>

                    {/* Title & Description */}
                    <h3 className="font-extrabold text-base text-slate-900 group-hover:text-blue-700 transition-colors line-clamp-2">
                      {p.name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1.5 line-clamp-2 min-h-[2rem]">
                      {p.description?.trim() ? p.description : "Belum ada deskripsi project."}
                    </p>

                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                      <span title={formatFullDateTime(p.updatedAt)}>
                        🕒 Diubah {formatRelativeTime(p.updatedAt)}
                      </span>
                    </div>
                  </div>

                  {/* Direct Action Footer */}
                  <div
                    className="px-4 py-3 bg-slate-50 border-t border-slate-100 flex items-center gap-2"
                    onClick={e => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => router.push(`/?project=${p.id}`)}
                      className="flex-1 py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <span>🗺️</span>
                      <span>Buka Peta</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => router.push(`/schematic?project=${p.id}`)}
                      className="py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5"
                      title="Buka langsung di Mode Skematik (SLD)"
                    >
                      <span>📐</span>
                      <span>Skematik</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100 overflow-hidden">
            {filteredProjects.map(p => {
              const effectiveCat = getEffectiveCategory(p);
              const catMeta = CATEGORY_OPTIONS.find(c => c.value === effectiveCat);
              return (
                <div
                  key={p.id}
                  onClick={() => router.push(`/?project=${p.id}`)}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-blue-50/40 transition cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-sm text-slate-900 truncate">{p.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          catMeta
                            ? catMeta.badgeCls
                            : "bg-slate-100 text-slate-600 border-slate-200"
                        }`}
                      >
                        {catMeta ? catMeta.pillLabel : "Umum"}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-xs text-slate-500">
                      {p.description && <span className="truncate max-w-md">{p.description}</span>}
                      <span className="text-[11px] text-slate-400 flex-shrink-0" title={formatFullDateTime(p.updatedAt)}>
                        🕒 {formatRelativeTime(p.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => router.push(`/?project=${p.id}`)}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                    >
                      🗺️ Peta
                    </button>
                    <button
                      type="button"
                      onClick={() => router.push(`/schematic?project=${p.id}`)}
                      className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-bold cursor-pointer"
                    >
                      📐 Skematik
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(p)}
                      title="Edit Project"
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-600 hover:text-blue-700 text-xs cursor-pointer"
                    >
                      ✏️
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingProject(p)}
                      title="Hapus Project"
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-red-100 text-slate-500 hover:text-red-600 text-xs cursor-pointer"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* ─── Modal Buat Project Baru ─── */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="bg-gradient-to-r from-slate-900 to-blue-950 px-5 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-white font-extrabold text-base">✨ Buat Project Baru</h2>
                <p className="text-xs text-blue-200 mt-0.5">
                  Project otomatis tersimpan ke database akun Anda.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Nama Project *</label>
                <input
                  type="text"
                  autoFocus
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && newName.trim()) void handleCreate("map");
                  }}
                  placeholder="Contoh: Penyulang Oesapa / PBPD Pak Budi"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none text-sm font-semibold text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Klasifikasi Pekerjaan (Opsional)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {CATEGORY_OPTIONS.map(opt => {
                    const active = newCategory === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setNewCategory(active ? "" : opt.value)}
                        className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? opt.activePillCls
                            : "bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-700"
                        }`}
                      >
                        <div className="text-xs font-extrabold">{opt.pillLabel}</div>
                        <div className={`text-[10px] mt-0.5 leading-snug ${active ? "text-white/90" : "text-slate-500"}`}>
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Deskripsi / Lokasi (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={newDesc}
                  onChange={e => setNewDesc(e.target.value)}
                  placeholder="Catatan singkat lokasi, penyulang, atau gardu..."
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none text-sm text-slate-800 resize-none"
                />
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setShowNewModal(false);
                    setNewName("");
                    setNewDesc("");
                    setNewCategory("");
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={creatingTarget !== null || !newName.trim()}
                  onClick={() => void handleCreate("schematic")}
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {creatingTarget === "schematic" ? "Membuka..." : "📐 Buat & Buka Skematik"}
                </button>
                <button
                  type="button"
                  disabled={creatingTarget !== null || !newName.trim()}
                  onClick={() => void handleCreate("map")}
                  className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {creatingTarget === "map" ? "Membuat..." : "🗺️ Buat & Buka Peta GIS"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal Edit Project ─── */}
      {editingProject && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="bg-slate-900 px-5 py-3.5 flex items-center justify-between">
              <h2 className="text-white font-bold text-sm">✏️ Edit Detail Project</h2>
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Nama Project *</label>
                <input
                  type="text"
                  autoFocus
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && editName.trim()) void handleSaveEdit();
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none text-sm font-semibold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Klasifikasi</label>
                <select
                  value={editCategory}
                  onChange={e => setEditCategory(e.target.value as ProjectCategory)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none text-xs font-bold text-slate-800 bg-white"
                >
                  <option value="">Umum / Lainnya</option>
                  {CATEGORY_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Deskripsi</label>
                <textarea
                  rows={2}
                  value={editDesc}
                  onChange={e => setEditDesc(e.target.value)}
                  placeholder="Opsional..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none text-xs text-slate-800 resize-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingProject(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={savingEdit || !editName.trim()}
                  onClick={() => void handleSaveEdit()}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {savingEdit ? "Menyimpan..." : "Simpan Perubahan"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal Konfirmasi Hapus ─── */}
      {deletingProject && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm overflow-hidden">
            <div className="p-5 space-y-3">
              <div className="w-11 h-11 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center text-xl">
                🗑️
              </div>
              <h3 className="text-base font-extrabold text-slate-900">Hapus Project?</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Project <span className="font-bold text-slate-900">&ldquo;{deletingProject.name}&rdquo;</span> akan dihapus permanen beserta seluruh data gambarnya dan tidak dapat dikembalikan.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeletingProject(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => void handleConfirmDelete()}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {isDeleting ? "Menghapus..." : "Ya, Hapus"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
