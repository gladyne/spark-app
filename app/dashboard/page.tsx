"use client";

import { useSession, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState, useEffect, useCallback, useMemo } from "react";

type ProjectCategory = "" | "PBPD" | "KEHANDALAN" | "SUSUT_DROP";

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
  shortLabel: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
}[] = [
  {
    value: "PBPD",
    label: "PBPD (Pasang Baru dan Perubahan Daya)",
    shortLabel: "PBPD · Pasang Baru & Perubahan Daya",
    badgeBg: "rgba(16, 185, 129, 0.15)",
    badgeBorder: "rgba(16, 185, 129, 0.35)",
    badgeText: "#6ee7b7",
  },
  {
    value: "KEHANDALAN",
    label: "Kehandalan (Rehab Jaringan)",
    shortLabel: "Kehandalan · Rehab Jaringan",
    badgeBg: "rgba(245, 158, 11, 0.15)",
    badgeBorder: "rgba(245, 158, 11, 0.35)",
    badgeText: "#fcd34d",
  },
  {
    value: "SUSUT_DROP",
    label: "Susut dan Tegangan Drop (Perluasan JTR, JTM, Gardu Sisip)",
    shortLabel: "Susut & Tegangan Drop · Perluasan JTR/JTM/Sisip",
    badgeBg: "rgba(59, 130, 246, 0.15)",
    badgeBorder: "rgba(59, 130, 246, 0.35)",
    badgeText: "#93c5fd",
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

export default function DashboardPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newCategory, setNewCategory] = useState<ProjectCategory>("");
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<"ALL" | ProjectCategory>("ALL");

  const fetchProjects = useCallback(async () => {
    try {
      const res = await fetch("/api/projects");
      if (res.ok) { const data = await res.json(); setProjects(data); }
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (status === "unauthenticated") { router.push("/login"); return; }
    if (status === "authenticated") fetchProjects();
  }, [status, router, fetchProjects]);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const res = await fetch("/api/projects", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName, description: newDesc, category: newCategory }),
      });
      if (res.ok) {
        const proj = await res.json();
        router.push(`/?project=${proj.id}`);
      }
    } catch (e) { console.error(e); }
    finally { setCreating(false); }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Hapus project "${name}"? Data tidak bisa dikembalikan.`)) return;
    await fetch(`/api/projects/${id}`, { method: "DELETE" });
    setProjects(prev => prev.filter(p => p.id !== id));
  };

  const handleRename = async (id: string) => {
    if (!renameVal.trim()) return;
    await fetch(`/api/projects/${id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: renameVal }),
    });
    setProjects(prev => prev.map(p => p.id === id ? { ...p, name: renameVal } : p));
    setRenamingId(null);
  };

  const handleCategoryChange = async (id: string, category: ProjectCategory) => {
    setProjects(prev => prev.map(p => p.id === id ? { ...p, category } : p));
    await fetch(`/api/projects/${id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category }),
    });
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
    return projects.filter(p => {
      const cat = getEffectiveCategory(p);
      if (selectedCategory !== "ALL" && cat !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.description && p.description.toLowerCase().includes(q))
      );
    });
  }, [projects, searchQuery, selectedCategory]);

  if (status === "loading" || loading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#0f172a", color: "#60a5fa", fontSize: 18, fontWeight: 600 }}>
        Memuat...
      </div>
    );
  }

  const inputStyle: React.CSSProperties = { width: "100%", padding: "10px 14px", background: "rgba(15,23,42,0.6)", border: "1px solid rgba(148,163,184,0.2)", borderRadius: 8, color: "#e2e8f0", fontSize: 14, outline: "none", boxSizing: "border-box" };

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(135deg, #0f172a, #1e293b)", fontFamily: "var(--font-geist-sans), system-ui, sans-serif", color: "#e2e8f0" }}>
      {/* Header */}
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 32px", borderBottom: "1px solid rgba(148,163,184,0.1)", background: "rgba(15,23,42,0.5)", backdropFilter: "blur(12px)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, cursor: "pointer" }} onClick={() => router.push("/")}>
            <div style={{ width: 36, height: 36, background: "linear-gradient(135deg, #3b82f6, #eab308)", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>⚡</div>
            <span style={{ fontSize: 20, fontWeight: 800, background: "linear-gradient(135deg, #93c5fd, #fde68a)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>SPARK</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: 8 }}>
            <button
              onClick={() => router.push("/")}
              style={{ padding: "6px 12px", background: "rgba(59,130,246,0.15)", border: "1px solid rgba(59,130,246,0.3)", borderRadius: 8, color: "#93c5fd", fontSize: 12, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
            >
              🗺️ Peta GIS
            </button>
            <button
              onClick={() => router.push("/schematic")}
              style={{ padding: "6px 12px", background: "rgba(245,158,11,0.15)", border: "1px solid rgba(245,158,11,0.4)", borderRadius: 8, color: "#fde68a", fontSize: 12, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
            >
              📐 Mode Skematik
            </button>
            <button
              onClick={() => router.push("/tegangan-drop")}
              style={{ padding: "6px 12px", background: "rgba(239,68,68,0.15)", border: "1px solid rgba(239,68,68,0.35)", borderRadius: 8, color: "#fca5a5", fontSize: 12, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
            >
              📉 Tegangan Drop
            </button>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <span style={{ fontSize: 13, color: "#94a3b8" }}>👤 {session?.user?.name}</span>
          <button onClick={() => signOut({ callbackUrl: "/login" })} style={{ padding: "8px 16px", background: "rgba(239,68,68,0.15)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 8, color: "#fca5a5", fontSize: 13, cursor: "pointer", fontWeight: 600 }}>Keluar</button>
        </div>
      </header>

      {/* Content */}
      <div style={{ maxWidth: 960, margin: "0 auto", padding: "40px 24px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 16, marginBottom: 24 }}>
          <div>
            <h1 style={{ fontSize: 28, fontWeight: 800, margin: 0, marginBottom: 4 }}>Project Saya</h1>
            <p style={{ fontSize: 14, color: "#94a3b8", margin: 0 }}>
              {filteredProjects.length === projects.length
                ? `${projects.length} project`
                : `Menampilkan ${filteredProjects.length} dari ${projects.length} project`}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button
              onClick={() => router.push("/schematic")}
              style={{ padding: "12px 20px", background: "linear-gradient(135deg, #d97706, #b45309)", border: "1px solid rgba(245,158,11,0.4)", borderRadius: 10, color: "#fef3c7", fontSize: 14, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 8, boxShadow: "0 4px 12px rgba(217,119,6,0.25)" }}
              title="Buka Kanvas Gambar Bebas Single Line Diagram & Kop PLN"
            >
              <span>📐</span>
              <span>Gambar Skematik (SLD)</span>
            </button>
            <button
              onClick={() => setShowNew(true)}
              style={{ padding: "12px 24px", background: "linear-gradient(135deg, #3b82f6, #2563eb)", border: "none", borderRadius: 10, color: "white", fontSize: 14, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
            >
              <span>+</span>
              <span>Project Baru (Peta)</span>
            </button>
          </div>
        </div>

        {/* Search & Classification Filter */}
        {projects.length > 0 && (
          <div style={{ background: "rgba(30,41,59,0.45)", border: "1px solid rgba(148,163,184,0.12)", borderRadius: 14, padding: 16, marginBottom: 20 }}>
            <div style={{ position: "relative", marginBottom: 12 }}>
              <span style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", fontSize: 14, color: "#94a3b8", pointerEvents: "none" }}>🔍</span>
              <input
                style={{ ...inputStyle, paddingLeft: 40, paddingRight: searchQuery ? 36 : 14 }}
                placeholder="Cari nama atau deskripsi project..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  title="Hapus pencarian"
                  style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "rgba(148,163,184,0.15)", border: "none", borderRadius: 6, color: "#cbd5e1", width: 24, height: 24, cursor: "pointer", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center" }}
                >
                  ✕
                </button>
              )}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "#94a3b8", marginRight: 4 }}>Klasifikasi:</span>
              <button
                onClick={() => setSelectedCategory("ALL")}
                style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                  border: selectedCategory === "ALL" ? "1px solid rgba(148,163,184,0.6)" : "1px solid rgba(148,163,184,0.2)",
                  background: selectedCategory === "ALL" ? "rgba(148,163,184,0.25)" : "rgba(15,23,42,0.4)",
                  color: selectedCategory === "ALL" ? "#ffffff" : "#94a3b8",
                }}
              >
                Semua ({categoryCounts.ALL})
              </button>
              {CATEGORY_OPTIONS.map(opt => {
                const active = selectedCategory === opt.value;
                return (
                  <button
                    key={opt.value}
                    onClick={() => setSelectedCategory(active ? "ALL" : opt.value)}
                    style={{
                      padding: "6px 12px",
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                      border: `1px solid ${active ? opt.badgeBorder : "rgba(148,163,184,0.2)"}`,
                      background: active ? opt.badgeBg : "rgba(15,23,42,0.4)",
                      color: active ? opt.badgeText : "#94a3b8",
                    }}
                  >
                    {opt.label} ({categoryCounts[opt.value]})
                  </button>
                );
              })}
              {categoryCounts[""] > 0 && (
                <button
                  onClick={() => setSelectedCategory(selectedCategory === "" ? "ALL" : "")}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    border: selectedCategory === "" ? "1px solid rgba(148,163,184,0.5)" : "1px solid rgba(148,163,184,0.2)",
                    background: selectedCategory === "" ? "rgba(100,116,139,0.25)" : "rgba(15,23,42,0.4)",
                    color: selectedCategory === "" ? "#e2e8f0" : "#94a3b8",
                  }}
                >
                  Lainnya ({categoryCounts[""]})
                </button>
              )}
            </div>
          </div>
        )}

        {/* New Project Form */}
        {showNew && (
          <div style={{ background: "rgba(30,41,59,0.6)", border: "1px solid rgba(59,130,246,0.3)", borderRadius: 14, padding: 24, marginBottom: 24 }}>
            <h3 style={{ margin: "0 0 16px", fontSize: 16, fontWeight: 700 }}>Buat Project Baru</h3>
            <div style={{ marginBottom: 12 }}>
              <input style={inputStyle} placeholder="Nama project (contoh: Penyulang Oesapa)" value={newName} onChange={e => setNewName(e.target.value)} autoFocus />
            </div>
            <div style={{ marginBottom: 12 }}>
              <select
                style={{ ...inputStyle, cursor: "pointer" }}
                value={newCategory}
                onChange={e => setNewCategory(e.target.value as ProjectCategory)}
              >
                <option value="">-- Pilih Klasifikasi / Tipe Gambar (opsional) --</option>
                {CATEGORY_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div style={{ marginBottom: 16 }}>
              <input style={inputStyle} placeholder="Deskripsi (opsional)" value={newDesc} onChange={e => setNewDesc(e.target.value)} />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={handleCreate} disabled={creating || !newName.trim()} style={{ padding: "10px 20px", background: "#3b82f6", border: "none", borderRadius: 8, color: "white", fontSize: 13, fontWeight: 700, cursor: "pointer", opacity: creating || !newName.trim() ? 0.5 : 1 }}>{creating ? "Membuat..." : "Buka di Peta GIS"}</button>
              <button onClick={() => router.push("/schematic")} style={{ padding: "10px 20px", background: "rgba(245,158,11,0.2)", border: "1px solid rgba(245,158,11,0.4)", borderRadius: 8, color: "#fde68a", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>📐 Buka di Skematik</button>
              <button onClick={() => { setShowNew(false); setNewName(""); setNewDesc(""); setNewCategory(""); }} style={{ padding: "10px 20px", background: "rgba(148,163,184,0.1)", border: "1px solid rgba(148,163,184,0.2)", borderRadius: 8, color: "#94a3b8", fontSize: 13, cursor: "pointer" }}>Batal</button>
            </div>
          </div>
        )}

        {/* Project List */}
        {projects.length === 0 && !showNew ? (
          <div style={{ textAlign: "center", padding: "80px 0", color: "#475569" }}>
            <div style={{ fontSize: 48, marginBottom: 16 }}>📁</div>
            <p style={{ fontSize: 16, fontWeight: 600 }}>Belum ada project</p>
            <p style={{ fontSize: 13 }}>Klik &quot;+ Project Baru&quot; untuk mulai</p>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div style={{ textAlign: "center", padding: "60px 0", color: "#64748b" }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>🔍</div>
            <p style={{ fontSize: 15, fontWeight: 600, color: "#94a3b8" }}>Tidak ada project yang cocok</p>
            <p style={{ fontSize: 13 }}>Coba ubah kata kunci pencarian atau pilih klasifikasi lain.</p>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {filteredProjects.map(p => {
              const effectiveCat = getEffectiveCategory(p);
              const catMeta = CATEGORY_OPTIONS.find(c => c.value === effectiveCat);
              return (
                <div key={p.id} style={{ background: "rgba(30,41,59,0.5)", border: "1px solid rgba(148,163,184,0.1)", borderRadius: 14, padding: "20px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, transition: "all 0.2s", cursor: "pointer" }}
                  onClick={() => { if (!renamingId) router.push(`/?project=${p.id}`); }}
                  onMouseEnter={e => { (e.currentTarget as HTMLElement).style.borderColor = "rgba(59,130,246,0.4)"; (e.currentTarget as HTMLElement).style.background = "rgba(30,41,59,0.7)"; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLElement).style.borderColor = "rgba(148,163,184,0.1)"; (e.currentTarget as HTMLElement).style.background = "rgba(30,41,59,0.5)"; }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {renamingId === p.id ? (
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }} onClick={e => e.stopPropagation()}>
                        <input style={{ ...inputStyle, width: 250 }} value={renameVal} onChange={e => setRenameVal(e.target.value)} onKeyDown={e => { if (e.key === "Enter") handleRename(p.id); if (e.key === "Escape") setRenamingId(null); }} autoFocus />
                        <button onClick={() => handleRename(p.id)} style={{ padding: "6px 12px", background: "#3b82f6", border: "none", borderRadius: 6, color: "white", fontSize: 12, cursor: "pointer" }}>OK</button>
                      </div>
                    ) : (
                      <>
                        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
                          <span style={{ fontSize: 16, fontWeight: 700 }}>📐 {p.name}</span>
                          {catMeta && (
                            <span style={{
                              padding: "2px 8px",
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 600,
                              background: catMeta.badgeBg,
                              border: `1px solid ${catMeta.badgeBorder}`,
                              color: catMeta.badgeText,
                            }}>
                              {catMeta.shortLabel}
                            </span>
                          )}
                        </div>
                        {p.description && <div style={{ fontSize: 13, color: "#94a3b8", marginBottom: 4 }}>{p.description}</div>}
                        <div style={{ fontSize: 11, color: "#475569" }}>Diubah {new Date(p.updatedAt).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
                      </>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }} onClick={e => e.stopPropagation()}>
                    <select
                      aria-label="Klasifikasi project"
                      value={effectiveCat}
                      onChange={e => handleCategoryChange(p.id, e.target.value as ProjectCategory)}
                      style={{
                        padding: "5px 8px",
                        background: "rgba(15,23,42,0.7)",
                        border: "1px solid rgba(148,163,184,0.2)",
                        borderRadius: 6,
                        color: "#cbd5e1",
                        fontSize: 11,
                        cursor: "pointer",
                        maxWidth: 165,
                      }}
                      title="Ubah klasifikasi tipe gambar"
                    >
                      <option value="">Lainnya</option>
                      {CATEGORY_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                    <button onClick={() => { setRenamingId(p.id); setRenameVal(p.name); }} style={{ padding: "6px 10px", background: "rgba(148,163,184,0.1)", border: "1px solid rgba(148,163,184,0.15)", borderRadius: 6, color: "#94a3b8", fontSize: 12, cursor: "pointer" }} title="Rename">✏️</button>
                    <button onClick={() => handleDelete(p.id, p.name)} style={{ padding: "6px 10px", background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.2)", borderRadius: 6, color: "#fca5a5", fontSize: 12, cursor: "pointer" }} title="Hapus">🗑️</button>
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
