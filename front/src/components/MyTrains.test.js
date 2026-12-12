import { describe, it, expect } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import MyTrains from "./MyTrains.vue";

// Rendu serveur de la vue « Mes trains » avec des historiques fictifs : vérifie que le
// gabarit s'affiche sans erreur, que le comparatif est trié par heure de départ et que
// le train le plus fiable est signalé.
const day = (date, o = {}) => ({
  date, mission: "TANU", branch: "Tournan", direction: "outbound",
  departureStation: "Haussmann", arrivalStation: "Tournan",
  departureTime: "07:42", arrivalTime: "08:38",
  formation: "um", material: "RERNG", hasDetail: true,
  canceled: false, modified: false, delayMinutes: null, ...o,
});

const histories = {
  // 08:12 — 2 jours à l'heure sur 2 → le plus fiable
  "111": { trainNumber: "111", days: [
    day("2026-11-27", { departureTime: "08:12", mission: "TINU" }),
    day("2026-11-26", { departureTime: "08:12", mission: "TINU" }),
  ] },
  // 07:42 — 1 retard + 1 suppression sur 2 jours
  "222": { trainNumber: "222", days: [
    day("2026-11-27", { delayMinutes: 9 }),
    day("2026-11-26", { canceled: true }),
  ] },
  // aucun jour trouvé
  "333": { trainNumber: "333", days: [] },
};

function render(props) {
  return renderToString(createSSRApp({ render: () => h(MyTrains, props) }));
}

describe("MyTrains", () => {
  it("affiche le comparatif trié par heure, avec le plus fiable signalé", async () => {
    const html = await render({
      trainNumbers: ["111", "222", "333"], selected: null, period: 30, histories, date: "2026-11-28",
    });
    // tri par départ : 07:42 (222) avant 08:12 (111), sans donnée (333) en dernier
    const i222 = html.indexOf("n° 222"), i111 = html.indexOf("n° 111"), i333 = html.indexOf("n° 333");
    expect(i222).toBeGreaterThan(-1);
    expect(i222).toBeLessThan(i111);
    expect(i111).toBeLessThan(i333);
    expect(html).toContain("aucune circulation sur la période");
    // une seule étoile, sur le train 111 (100 % à l'heure)
    expect(html.match(/★/g)).toHaveLength(1);
    expect(html.slice(i111, html.indexOf("★"))).toContain("100%");
    // détail : par défaut le premier du comparatif (222, TANU)
    expect(html).toContain("jour par jour");
  });

  it("détaille le train sélectionné", async () => {
    const html = await render({
      trainNumbers: ["111", "222"], selected: "111", period: 30, histories, date: "2026-11-28",
    });
    expect(html).toMatch(/th-mission[^>]*>TINU</);
  });

  it("propose le successeur d'un train qui ne circule plus", async () => {
    const successors = {
      "333": { trainNumber: "333", lastRun: "2026-12-12", candidates: [
        { trainNumber: "444", mission: "TANU", departureStation: "Haussmann", arrivalStation: "Tournan",
          departureTime: "07:44", days: 3, sameMission: true },
      ] },
      "111": { trainNumber: "111", lastRun: "2026-11-27", candidates: [] }, // circule toujours
    };
    const html = await render({
      trainNumbers: ["111", "333"], selected: null, period: 30, histories, successors, date: "2026-12-15",
    });
    expect(html).toContain("Le n° 333 ne circule plus depuis le 12/12");
    expect(html).toContain("07:44 · TANU · n° 444");
    expect(html.match(/ne circule plus/g)).toHaveLength(1);
  });

  it("sans train suivi, n'affiche que le formulaire", async () => {
    const html = await render({ trainNumbers: [], selected: null, period: 30, histories: {}, date: "2026-11-28" });
    expect(html).toContain("Ajouter");
    expect(html).not.toContain("comparatif");
  });
});
