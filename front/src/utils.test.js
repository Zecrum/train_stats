import { describe, it, expect } from "vitest";
import { pct, fmtShort, addDays, summarizeTrainHistory, buildHeatmap } from "./utils";

describe("pct", () => {
  it("arrondit le pourcentage", () => {
    expect(pct(1, 3)).toBe(33);
  });
  it("renvoie 0 quand whole vaut 0", () => {
    expect(pct(5, 0)).toBe(0);
  });
});

describe("fmtShort", () => {
  it("formate en JJ/MM", () => {
    expect(fmtShort("2026-03-05")).toBe("05/03");
  });
});

describe("addDays", () => {
  it("ajoute des jours en gérant le changement de mois", () => {
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
  });
  it("soustrait des jours avec un n négatif", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("summarizeTrainHistory", () => {
  const day = (o) => ({
    mission: "TANU", branch: "Tournan", departureTime: "07:42",
    departureStation: "Paris Haussmann", arrivalStation: "Tournan",
    material: "RERNG", formation: "um", hasDetail: true,
    canceled: false, modified: false, delayMinutes: null, ...o,
  });

  it("compte matériel et couplage sur les jours circulés à composition connue", () => {
    const s = summarizeTrainHistory([
      day({}),
      day({ material: "NAT", formation: "us" }),
      day({ canceled: true }),                  // supprimé : exclu du matériel
      day({ material: null, formation: null }), // composition inconnue : exclue
    ]);
    expect(s.material).toEqual({ n: 2, RERNG: 1, NAT: 1, MI2N: 0, um: 1 });
  });

  it("compte retards (> 2 min) et suppressions sur les jours avec détail", () => {
    const s = summarizeTrainHistory([
      day({ delayMinutes: 2 }),   // pas un retard au sens du site
      day({ delayMinutes: 5 }),
      day({ delayMinutes: 12 }),
      day({ delayMinutes: 8 }),
      day({ canceled: true }),
      day({ hasDetail: false, delayMinutes: 30 }), // détail non collecté : ignoré
    ]);
    expect(s.disruptions).toEqual({ n: 5, canceled: 1, delayed: 3, onTime: 1, medianDelay: 8 });
  });

  it("médiane paire arrondie, et null sans retard", () => {
    expect(summarizeTrainHistory([day({ delayMinutes: 4 }), day({ delayMinutes: 7 })]).disruptions.medianDelay).toBe(6);
    expect(summarizeTrainHistory([day({})]).disruptions.medianDelay).toBeNull();
  });

  it("trajet personnalisé : retard à la gare de descente, gare non desservie = supprimé", () => {
    const leg = (o) => ({
      board: "Rosny", alight: "Haussmann", boardTime: "07:12", alightTime: "07:31",
      alightReal: null, delay: 0, skipped: false, ...o,
    });
    const s = summarizeTrainHistory([
      day({ route: leg({}), delayMinutes: 12 }),         // 12 min au terminus mais à l'heure chez moi
      day({ route: leg({ delay: 6 }) }),
      day({ route: leg({ skipped: true }) }),            // ma gare sautée ce jour-là
      day({ route: null }),                              // parcours modifié : ne passe pas par mes gares
      day({ canceled: true, route: leg({}) }),
      day({ hasDetail: false, route: null }),            // détail non collecté : ignoré
    ], { route: true });
    expect(s.disruptions).toEqual({ n: 5, canceled: 3, delayed: 1, onTime: 1, medianDelay: 6 });
    expect(s.leg).toEqual({ board: "Rosny", alight: "Haussmann", boardTime: "07:12", alightTime: "07:31" });
  });

  it("sans trajet, leg vaut null", () => {
    expect(summarizeTrainHistory([day({})]).leg).toBeNull();
  });

  it("retient la mission et l'horaire les plus fréquents", () => {
    const s = summarizeTrainHistory([day({}), day({}), day({ mission: "TINU", departureTime: "07:45" })]);
    expect(s.mission).toBe("TANU");
    expect(s.departureTime).toBe("07:42");
    expect(s.days).toBe(3);
  });
});

describe("buildHeatmap", () => {
  const cells = [
    { dow: 2, hour: 7, total: 40, canceled: 2, delayed: 10 },
    { dow: 2, hour: 0, total: 6,  canceled: 0, delayed: 3 },
    { dow: 1, hour: 9, total: 3,  canceled: 0, delayed: 3 },
    { dow: 9, hour: 7, total: 10, canceled: 0, delayed: 10 },
  ];

  it("ordonne lun → dim et place les départs après minuit en fin de journée", () => {
    const h = buildHeatmap(cells);
    expect(h.rows.map((r) => r.label)).toEqual(["lun.", "dim."]);
    expect(h.hours[0]).toBe(7);
    expect(h.hours.at(-1)).toBe(0);
    expect(h.hours).toHaveLength(18); // 7h → 0h
  });

  it("calcule le taux par case et ignore les cases trop peu fournies pour le maximum", () => {
    const h = buildHeatmap(cells);
    const lun7 = h.rows[0].cells[0];
    expect(lun7).toMatchObject({ rate: 25, reliable: true });
    const dim9 = h.rows[1].cells[2];
    expect(dim9).toMatchObject({ rate: 100, reliable: false });
    expect(h.max).toBe(50); // lun. 0h : 3/6, la case dim. 9h (3 trains) ne compte pas
    expect(buildHeatmap(cells, "canceled").max).toBe(5);
  });

  it("case sans train : rate null ; données vides : grille vide", () => {
    expect(buildHeatmap(cells).rows[1].cells[0]).toMatchObject({ total: 0, rate: null });
    expect(buildHeatmap([])).toEqual({ rows: [], hours: [], max: 0 });
  });
});
