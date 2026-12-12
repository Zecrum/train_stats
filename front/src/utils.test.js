import { describe, it, expect } from "vitest";
import { pct, fmtShort, addDays, summarizeTrainHistory } from "./utils";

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
