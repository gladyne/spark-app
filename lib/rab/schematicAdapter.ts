import type { SchematicData, SchematicEdge } from "../../types/schematic";
import type { LayerInputData } from "./rabMapper";
import type { BoxAppConfig, BoxAppJenisPengukuran, GarduConfig, PoleData, SchoorConfig } from "../../types/spark";
import type { BranchTapSpec } from "../networkGrouping";
import { inferBoxAppJenisFromKva } from "./specialWorkRab";

/**
 * Mengonversi seluruh data kanvas skematik (simbol, kabel, gardu, APP, kontramast)
 * menjadi LayerInputData[] yang kompatibel 100% dengan calculateRabVolumes() di rabMapper.ts.
 * 
 * JAMINAN:
 * - Tidak menduplikasi logic perhitungan RAB.
 * - Menggunakan panjang kabel meteran yang di-input manual oleh pengguna (manualLengthM).
 * - Menghasilkan estimasi real-time dan output Excel yang identik.
 */
export function convertSchematicToRabLayers(schematic: SchematicData): LayerInputData[] {
  const { nodes, edges, kop } = schematic;

  // Pisahkan nodes
  const rencanaPoles = nodes.filter(n => n.type === "tiang-rencana" || n.type === "tiang-tm" || n.type === "tiang-tr");
  const existingPoles = nodes.filter(n => n.type === "tiang-existing");
  const garduNodes = nodes.filter(n => n.type === "gardu");
  const boxAppNodes = nodes.filter(n => n.type === "box-app");
  const kontramastNodes = nodes.filter(n => n.type === "kontramast");

  // Pisahkan edges
  const rencanaEdges = edges.filter(e => e.type === "kabel-rencana" || e.type === "kabel-tm" || e.type === "kabel-tr");

  // Jika kanvas masih kosong tanpa rencana aset
  if (rencanaPoles.length === 0 && rencanaEdges.length === 0 && garduNodes.length === 0 && boxAppNodes.length === 0) {
    return [];
  }

  // Siapkan poleData & konstruksiOverrides untuk tiang-tiang rencana
  const konstruksiOverrides: Record<number, string> = {};
  const poleData: PoleData[] = rencanaPoles.map((p, idx) => {
    const k = (p.konstruksi || "").trim();
    if (k && k !== "Exist") {
      const tmPlusBranch = k.match(/^((?:2x)?(?:A[123](?:\s+(?:Pole|Branch))?|B3))\+(.+)$/i);
      konstruksiOverrides[idx] = tmPlusBranch ? tmPlusBranch[1].trim() : k;
    }
    return {
      jtrTypeShort: "S",
      jtrTypeLong: "Suspension",
      jtmTypeShort: "A1",
      jtmTypeLong: "A1",
      kabelTypeShort: "",
      kabelTypeLong: "",
      skutmTypeShort: "",
      skutmTypeLong: "",
      isGrounded: Boolean(p.hasGrounding || p.hasArrester),
      angle: 0,
      turnSign: 0,
    };
  });

  // Koordinat virtual untuk poles
  const fakePoles: [number, number][] = rencanaPoles.map(p => [
    p.y / 100000,
    p.x / 100000,
  ]);

  // Siapkan gardu konfigurasi
  const gardus: Record<number, GarduConfig> = {};
  garduNodes.forEach((g, idx) => {
    gardus[idx] = {
      jenis: g.garduJenis || "Portal",
      status: g.garduStatus || "Baru",
      namaGardu: g.namaGardu || g.label,
      trafo: `${g.trafoKva || 100} kVA`,
      orientasi: "Horizontal",
      fasa: g.fasa || "3 phs",
      pole2Konstruksi: g.garduPole2Konstruksi,
      portalTraves: g.garduPortalTraves,
      uprating: g.upratingTrafo
        ? {
            enabled: true,
            trafoLama: String(g.trafoLamaKva || 50),
            trafoBaru: String(g.trafoKva || 100),
            bongkarTrafoLama: true,
            komisioning: true,
          }
        : undefined,
    };
  });

  // Siapkan detail Box APP nodes
  const boxApps: Record<number, BoxAppConfig> = {};
  boxAppNodes.forEach((b, idx) => {
    const kvaStr = String(b.boxKva || 41.5);
    const oldKvaStr = b.boxOldKva ? String(b.boxOldKva) : undefined;
    boxApps[idx] = {
      jenisPengukuran: (b.boxType as BoxAppJenisPengukuran) || inferBoxAppJenisFromKva(kvaStr),
      kva: kvaStr,
      dudukan: b.boxDudukan || "Tiang",
      status: b.boxStatus || "Baru",
      oldJenisPengukuran: (b.boxOldType as BoxAppJenisPengukuran) || (oldKvaStr ? inferBoxAppJenisFromKva(oldKvaStr) : undefined),
      oldKva: oldKvaStr,
      oldDudukan: b.boxOldDudukan,
      bongkarRangkaLama: b.boxBongkarRangkaLama,
      pasangRangkaBaru: b.boxPasangRangkaBaru,
      label: b.label,
    };
  });

  // Siapkan kontramast & schoors (Treck, Druck, Kontramast)
  const schoors: Record<number, SchoorConfig> = {};
  let schIdx = 0;
  
  // 1. Schoor yang terpasang pada tiang rencana
  rencanaPoles.forEach((p, idx) => {
    if (p.schoor) {
      schoors[idx] = {
        jenis: p.schoor.jenis,
        rotation: p.schoor.rotation,
      };
      schIdx++;
    }
  });

  // 2. Simbol schoor mandiri di kanvas
  nodes.forEach(n => {
    if (n.type === "kontramast") {
      schoors[1000 + schIdx++] = { jenis: "Kontramast" };
    } else if (n.type === "treck-schoor") {
      schoors[1000 + schIdx++] = { jenis: "Treck" };
    } else if (n.type === "druck-schoor") {
      schoors[1000 + schIdx++] = { jenis: "Druck" };
    }
  });

  // Kelompokkan kabel rencana berdasarkan kombinasi (jenisJaringan + konduktorJenis + kondukturUkuran)
  const cableGroups = new Map<string, {
    jenisJaringan: string;
    konduktorJenis: "AAAC" | "AAAC/S";
    kondukturUkuran: number;
    totalLenM: number;
    edges: SchematicEdge[];
  }>();

  for (const edge of rencanaEdges) {
    const jJenis = edge.jenisJaringan || (edge.type === "kabel-tr" ? "SKUTR" : "SUTM");
    const kJenis = (edge.konduktorJenis === "AAAC" ? "AAAC" : "AAAC/S") as "AAAC" | "AAAC/S";
    const kUkuran = edge.kondukturUkuran || 70;
    const key = `${jJenis}__${kJenis}__${kUkuran}`;

    if (!cableGroups.has(key)) {
      cableGroups.set(key, {
        jenisJaringan: jJenis,
        konduktorJenis: kJenis,
        kondukturUkuran: kUkuran,
        totalLenM: 0,
        edges: [],
      });
    }
    const g = cableGroups.get(key)!;
    g.totalLenM += (edge.geoLengthM ?? edge.lengthM ?? 0);
    g.edges.push(edge);
  }

  const rencanaPoleIndexById = new Map(rencanaPoles.map((p, idx) => [p.id, idx]));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const incidentEdgeSizeByNodeId = new Map<string, number>();
  for (const e of edges) {
    const sz = e.kondukturUkuran;
    if (!sz) continue;
    if (!incidentEdgeSizeByNodeId.has(e.fromNodeId) || e.type === "kabel-existing") {
      incidentEdgeSizeByNodeId.set(e.fromNodeId, sz);
    }
    if (!incidentEdgeSizeByNodeId.has(e.toNodeId) || e.type === "kabel-existing") {
      incidentEdgeSizeByNodeId.set(e.toNodeId, sz);
    }
  }

  const layers: LayerInputData[] = [];

  if (cableGroups.size === 0) {
    // Ada tiang / gardu / APP tapi belum ada garis kabel terhubung
    layers.push({
      id: 1,
      label: kop?.namaPekerjaan || "Skematik Rencana",
      poles: fakePoles,
      line: fakePoles,
      jenisJaringan: "SUTM",
      statusJaringan: "Rencana",
      tinggiTiang: rencanaPoles[0]?.tinggiTiang || 12,
      materialTiang: rencanaPoles[0]?.materialTiang || "Beton",
      kekuatanTiang: rencanaPoles[0]?.kekuatanTiang || 200,
      posisiTiang: rencanaPoles[0]?.posisiTiang || "Tumpu",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
      manualLengthM: 0,
      poleData,
      gardus,
      boxApps,
      schoors,
      boxAppCount: boxAppNodes.length,
      boxAppKva: boxAppNodes[0]?.boxKva || 197,
    });
  } else {
    // Terdapat segmen kabel rencana: buat layer per kelompok kabel
    let layerIdx = 0;
    cableGroups.forEach((cg) => {
      layerIdx++;
      // Lampirkan poles, gardus, schoors, APP ke layer pertama agar tidak terduplikasi
      const isFirst = layerIdx === 1;
      const isCgTr =
        cg.jenisJaringan.includes("SKUTR") ||
        cg.jenisJaringan.includes("Underbuild") ||
        cg.jenisJaringan === "SR" ||
        cg.jenisJaringan === "SKTR";

      // Deteksi ujung SKUTR pada Box APP standalone & tap junction dari node host (Existing / Gardu / TM->TR)
      const standaloneAppTerminals = new Set<string>();
      const seenTapHosts = new Set<string>();
      const branchTapSpecs: BranchTapSpec[] = [];

      for (const e of cg.edges) {
        for (const epId of [e.fromNodeId, e.toNodeId]) {
          const n = nodeById.get(epId);
          if (!n) continue;
          if (
            (cg.jenisJaringan.includes("SKUTR") || cg.jenisJaringan.includes("Underbuild")) &&
            n.type === "box-app" &&
            n.boxDudukan !== "Tiang" &&
            n.boxStatus !== "Existing"
          ) {
            standaloneAppTerminals.add(n.id);
          }
          const isExistHost =
            n.type === "tiang-existing" ||
            (n.type === "gardu" && (Boolean(n.isPoleExisting) || n.garduStatus === "Existing"));
          const isTmHostWithTrBranch =
            isCgTr && (n.type === "gardu" || n.kategori === "TM");
          if ((isExistHost || isTmHostWithTrBranch) && !seenTapHosts.has(n.id)) {
            seenTapHosts.add(n.id);
            branchTapSpecs.push({
              poleIdx: rencanaPoleIndexById.get(n.id) ?? -1,
              jenisJaringan: cg.jenisJaringan,
              konduktorUkuran: cg.kondukturUkuran,
              hostKonduktorUkuran: incidentEdgeSizeByNodeId.get(n.id) || cg.kondukturUkuran,
              konstruksiCode:
                cg.jenisJaringan.includes("SKUTR") || cg.jenisJaringan.includes("Underbuild")
                  ? "FDE"
                  : "",
              isExistingHost: isExistHost,
            });
          }
        }
      }

      const defaultH = isCgTr ? 9 : 12;
      layers.push({
        id: layerIdx,
        label: `${kop?.namaPekerjaan || "Skematik"} - ${cg.jenisJaringan} ${cg.konduktorJenis} ${cg.kondukturUkuran}mm²`,
        poles: isFirst ? fakePoles : [],
        line: isFirst ? fakePoles : [],
        jenisJaringan: cg.jenisJaringan,
        statusJaringan: "Rencana",
        tinggiTiang: rencanaPoles[0]?.tinggiTiang || defaultH,
        materialTiang: rencanaPoles[0]?.materialTiang || "Beton",
        kekuatanTiang: rencanaPoles[0]?.kekuatanTiang || 200,
        posisiTiang: rencanaPoles[0]?.posisiTiang || "Tumpu",
        konduktorJenis: cg.konduktorJenis,
        kondukturUkuran: cg.kondukturUkuran,
        manualLengthM: cg.totalLenM,
        poleData: isFirst ? poleData : undefined,
        konstruksiOverrides: isFirst && Object.keys(konstruksiOverrides).length > 0 ? konstruksiOverrides : undefined,
        gardus: isFirst ? gardus : undefined,
        boxApps: isFirst ? boxApps : undefined,
        schoors: isFirst ? schoors : undefined,
        branchTapSpecs: branchTapSpecs.length > 0 ? branchTapSpecs : undefined,
        standaloneBoxAppEndpointCount: standaloneAppTerminals.size > 0 ? standaloneAppTerminals.size : undefined,
        boxAppCount: isFirst ? boxAppNodes.length : undefined,
        boxAppKva: isFirst ? (boxAppNodes[0]?.boxKva || 41.5) : undefined,
      });
    });
  }

  return layers;
}
