import { describe, it, expect } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import MyTrains from "./MyTrains.vue";

// Rendu serveur de la vue « Mes trains » avec des données fictives : vérifie que le gabarit
// s'affiche sans erreur, le regroupement par trajet, l'étoile par trajet, les successeurs.
const day = (date, o = {}) => ({
  date, mission: "NETU", branch: "Tournan", direction: "inbound",
  departureStation: "Tournan", arrivalStation: "Nanterre-la-Folie",
  departureTime: "07:12", arrivalTime: "08:20",
  formation: "um", material: "RERNG", hasDetail: true,
  canceled: false, modified: false, delayMinutes: null, ...o,
});
const noSucc = { lastRun: "2026-12-15", candidates: [] };

const data = {
  // Tournan → Paris, 07:42 : 2/2 à l'heure → le plus fiable du trajet
  "111": { days: [day("2026-12-15", { departureTime: "07:42" }), day("2026-12-14", { departureTime: "07:42" })], successor: noSucc },
  // Tournan → Paris, 07:12 : 1 retard + 1 suppression
  "222": { days: [day("2026-12-15", { delayMinutes: 9 }), day("2026-12-14", { canceled: true })], successor: noSucc },
  // Tournan, sens retour (vers Tournan), 18:05 : seul de son trajet → pas d'étoile
  "555": { days: [day("2026-12-15", { mission: "TENU", direction: "outbound", departureTime: "18:05" })], successor: noSucc },
  // plus de circulation, successeur proposé
  "333": { days: [], successor: { lastRun: "2026-12-12", candidates: [
    { trainNumber: "444", mission: "TENU", departureStation: "Haussmann", arrivalStation: "Tournan",
      departureTime: "07:44", days: 3, sameMission: false },
  ] } },
};

function render(props) {
  const base = { selected: null, period: 30, data, trainsDay: [], date: "2026-12-15" };
  return renderToString(createSSRApp({ render: () => h(MyTrains, { ...base, ...props }) }));
}

describe("MyTrains", () => {
  it("groupe par trajet, trie par départ, étoile par trajet", async () => {
    const html = await render({ trainNumbers: ["555", "111", "333", "222"] });
    const pos = (s) => html.indexOf(s);
    // trajets : vers Paris (07:12) avant vers Tournan (18:05), trains sans donnée en dernier
    expect(pos("Tournan · vers Paris")).toBeGreaterThan(-1);
    expect(pos("Tournan · vers Paris")).toBeLessThan(pos("Tournan · vers Tournan"));
    expect(pos("Tournan · vers Tournan")).toBeLessThan(pos("Sans circulation sur la période"));
    // dans le trajet vers Paris : 07:12 (222) avant 07:42 (111)
    expect(pos("n° 222")).toBeLessThan(pos("n° 111"));
    // une seule étoile de fiabilité dans le tableau (le 555 est seul sur son trajet)
    expect(html.match(/title="Le plus fiable de ce trajet"/g)).toHaveLength(1);
    // un bouton ✕ par train suivi
    expect(html.match(/aria-label="Retirer le train /g)).toHaveLength(4);
  });

  it("propose le successeur d'un train qui ne circule plus", async () => {
    const html = await render({ trainNumbers: ["111", "333"] });
    expect(html).toContain("Le n° 333 ne circule plus depuis le 12/12");
    expect(html).toContain("07:44 · TENU · n° 444");
    expect(html.match(/ne circule plus/g)).toHaveLength(1);
  });

  it("détaille le train sélectionné", async () => {
    const html = await render({ trainNumbers: ["111", "555"], selected: "555" });
    expect(html).toMatch(/th-mission[^>]*>TENU</);
  });

  it("affiche le compteur et la limite atteinte", async () => {
    const many = Array.from({ length: 15 }, (_, i) => String(900 + i));
    const html = await render({ trainNumbers: many, data: {} });
    expect(html).toContain("mes trains · 15/15");
    expect(html).toContain("Limite de 15 trains atteinte");
  });

  it("avec un trajet : groupes aller / retour, horaires et retard à mes gares", async () => {
    const route = { from: "Rosny-Bois-Perrier", to: "Haussmann Saint-Lazare" };
    const leg = (o) => ({
      board: route.from, alight: route.to, boardTime: "07:12", alightTime: "07:31",
      alightReal: null, delay: 0, skipped: false, ...o,
    });
    const back = (o) => leg({ board: route.to, alight: route.from, boardTime: "18:05", alightTime: "18:24", ...o });
    const routeData = {
      // matin : 12 min de retard au terminus, mais à l'heure à Haussmann → 100 % à l'heure pour moi
      "601": { days: [day("2026-12-15", { delayMinutes: 12, route: leg({}) }), day("2026-12-14", { route: leg({}) })], successor: noSucc },
      // matin, 07:27 : 1 jour en retard à ma gare
      "602": { days: [day("2026-12-15", { route: leg({ boardTime: "07:27", alightTime: "07:46", delay: 7 }) }),
                      day("2026-12-14", { route: leg({ boardTime: "07:27", alightTime: "07:46" }) })], successor: noSucc },
      // soir, retour
      "603": { days: [day("2026-12-15", { mission: "TENU", direction: "outbound", route: back({}) })], successor: noSucc },
      // ne passe jamais par mes gares
      "604": { days: [day("2026-12-15", { route: null })], successor: noSucc },
    };
    const html = await render({
      trainNumbers: ["603", "604", "602", "601"], data: routeData, route, stations: [route.from, route.to],
    });
    const pos = (s) => html.indexOf(s);
    expect(pos("Rosny-Bois-Perrier → Haussmann Saint-Lazare</td>")).toBeGreaterThan(-1);
    expect(pos("Rosny-Bois-Perrier → Haussmann Saint-Lazare</td>")).toBeLessThan(pos("Haussmann Saint-Lazare → Rosny-Bois-Perrier</td>"));
    expect(pos("Haussmann Saint-Lazare → Rosny-Bois-Perrier</td>")).toBeLessThan(pos("Ne dessert pas ton trajet"));
    // horaires à mes gares, 601 (07:12) avant 602 (07:27)
    expect(html).toMatch(/07:12<span class="mt-time-to"[^>]*> → 07:31/);
    expect(pos("n° 601")).toBeLessThan(pos("n° 602"));
    // 601 à l'heure chez moi malgré ses 12 min au terminus → étoile du trajet du matin
    expect(html.match(/title="Le plus fiable de ce trajet"/g)).toHaveLength(1);
    expect(html.slice(pos("n° 601"), pos("n° 602"))).toContain("Le plus fiable de ce trajet");
    expect(html).toContain("Supprimé / non desservi");
  });

  it("affiche les scénarios, l'actif mis en avant", async () => {
    const scenarios = [
      { id: "a", name: "Boulot", route: { from: "Rosny", to: "Haussmann" }, trains: ["111", "222"] },
      { id: "b", name: "Chez mes parents", route: null, trains: [] },
    ];
    const html = await render({ trainNumbers: ["111", "222"], scenarios, activeScenario: "a" });
    expect(html).toMatch(/class="(?=[^"]*\bsb-tab\b)(?=[^"]*\bis-active\b)[^"]*"[^>]*>\s*Boulot <span class="sb-count"[^>]*>2</);
    expect(html).not.toMatch(/class="(?=[^"]*\bis-active\b)[^"]*sb-tab[^"]*"[^>]*>\s*Chez mes parents/);
    expect(html).toContain("Chez mes parents");
    expect(html).toContain('title="Rosny ⇄ Haussmann · 2 trains"');
    // suppression possible : il y a 2 scénarios
    expect(html).toMatch(/<button class="sb-btn is-danger"(?![^>]*disabled)/);
  });

  it("un seul scénario : suppression désactivée", async () => {
    const scenarios = [{ id: "a", name: "Mon trajet", route: null, trains: [] }];
    const html = await render({ trainNumbers: [], data: {}, scenarios, activeScenario: "a" });
    expect(html).toMatch(/<button class="sb-btn is-danger"[^>]*disabled/);
  });

  it("sans train suivi, ouvre le sélecteur et n'affiche pas de comparatif", async () => {
    const trainsDay = [
      { trainNumber: "777", mission: "NETU", branch: "Tournan", direction: "inbound",
        departureTime: "07:30", arrivalTime: "08:38", canceled: false },
      { trainNumber: "778", mission: "NETU", branch: "Tournan", direction: "inbound",
        departureTime: "10:30", arrivalTime: "11:38", canceled: false },
    ];
    const html = await render({ trainNumbers: [], data: {}, trainsDay });
    expect(html).not.toContain("comparatif");
    // sélecteur par défaut : Tournan, vers Paris, 7h–9h → seul le 07:30
    expect(html).toContain("n° 777");
    expect(html).not.toContain("n° 778");
    expect(html).toContain("☆ Suivre");
  });
});
