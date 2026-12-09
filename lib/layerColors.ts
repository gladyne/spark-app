export function getLayerColor(jenisJaringan: string, statusJaringan: string): string {
  if (statusJaringan === "Existing") {
    if (jenisJaringan === "SKUTM") return "#6d28d9";
    if (jenisJaringan === "SKTM") return "#7c2d12";
    if (jenisJaringan === "SKTR") return "#166534";
    return "black";
  }
  if (statusJaringan === "Pasang Baru") {
    if (jenisJaringan === "SR") return "#0891b2";
    if (jenisJaringan === "SKUTM") return "#7c3aed";
    if (jenisJaringan === "SKTM") return "#b45309";
    return "#16a34a";
  }
  if (jenisJaringan === "SUTM" && statusJaringan === "Perluasan") return "blue";
  if (jenisJaringan === "SKUTR" && statusJaringan === "Perluasan") return "blue";
  if (jenisJaringan === "SR") return "#0891b2";
  if (jenisJaringan === "SKUTM" && statusJaringan === "Perluasan") return "#7c3aed";
  if (jenisJaringan === "SKTM" && statusJaringan === "Perluasan") return "#b45309";
  if (jenisJaringan === "SKTR" && statusJaringan === "Perluasan") return "#15803d";
  if (jenisJaringan.includes("SUTM + SKUTR") || jenisJaringan.includes("Underbuild")) {
    return "blue";
  }
  return "gray";
}

export function getSidebarDotColor(jenisJaringan: string, statusJaringan: string): string {
  return getLayerColor(jenisJaringan, statusJaringan);
}
