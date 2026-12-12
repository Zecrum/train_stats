// Helpers partagés : formatage de dates FR, pourcentages, config branches/matériels.
export const MATERIALS = [
  { key: "RERNG", name: "RER NG", note: "Nouvelle Génération" },
  { key: "NAT", name: "NAT", note: "Francilien (Z 50000)" },
  { key: "MI2N", name: "MI2N", note: "Matériel d'origine" },
];

export const TODAY = new Date().toLocaleDateString("en-CA");

export function pct(part, whole) { return whole ? Math.round((part / whole) * 100) : 0; }

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet",
  "août", "septembre", "octobre", "novembre", "décembre"];

export function fmtLong(dateStr) {
  const d = new Date(dateStr + "T12:00:00");
  return `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]} ${d.getFullYear()}`;
}
export function fmtShort(dateStr) {
  const d = new Date(dateStr + "T12:00:00");
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function addDays(dateStr, n) {
  const d = new Date(dateStr + "T12:00:00");
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
}

// Valeur la plus fréquente d'un tableau (null si vide).
function mostFrequent(values) {
  const counts = new Map();
  for (const v of values) if (v != null) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null, bestN = 0;
  for (const [v, n] of counts) if (n > bestN) { best = v; bestN = n; }
  return best;
}

// Résumé de l'historique d'un train (vue « Mes trains »), à partir des jours renvoyés par
// /api/stats/my-trains. Mêmes règles que le reste du site :
// - matériel / couplage : jours circulés (non supprimés) dont la composition est connue ;
// - perturbations : jours dont le détail temps réel a été collecté ;
// - en retard = non supprimé et > 2 min ; retard médian calculé sur les seuls trains en retard ;
// - à l'heure = circulé sans retard > 2 min (un jour supprimé n'est pas « à l'heure »).
// Avec { route: true } (trajet personnalisé, champ `route` de chaque jour), les perturbations
// sont vues depuis l'usager : retard à SA gare de descente, et un train qui ne dessert pas
// l'une de ses deux gares ce jour-là compte comme supprimé pour lui.
export function summarizeTrainHistory(days, { route = false } = {}) {
  const withMaterial = days.filter((d) => !d.canceled && d.material);
  const withDetail   = days.filter((d) => d.hasDetail);
  const ran          = route
    ? withDetail.filter((d) => !d.canceled && d.route && !d.route.skipped)
    : withDetail.filter((d) => !d.canceled);
  const delayOf      = (d) => (route ? d.route.delay : d.delayMinutes);
  const delays       = ran.filter((d) => delayOf(d) > 2).map(delayOf).sort((a, b) => a - b);
  const mid          = delays.length >> 1;
  const usual        = (key) => mostFrequent(days.map((d) => d[key]));
  const usualLeg     = (key) => mostFrequent(days.map((d) => d.route?.[key]));

  return {
    days:      days.length,
    mission:   usual("mission"),
    branch:    usual("branch"),
    direction: usual("direction"),
    departureTime:    usual("departureTime"),
    departureStation: usual("departureStation"),
    arrivalStation:   usual("arrivalStation"),
    // Trajet personnalisé : gares et horaires habituels du tronçon (null si jamais desservi).
    leg: route && days.some((d) => d.route)
      ? { board: usualLeg("board"), alight: usualLeg("alight"), boardTime: usualLeg("boardTime"), alightTime: usualLeg("alightTime") }
      : null,
    material: {
      n:     withMaterial.length,
      RERNG: withMaterial.filter((d) => d.material === "RERNG").length,
      NAT:   withMaterial.filter((d) => d.material === "NAT").length,
      MI2N:  withMaterial.filter((d) => d.material === "MI2N").length,
      um:    withMaterial.filter((d) => d.formation === "um").length,
    },
    disruptions: {
      n:        withDetail.length,
      canceled: withDetail.length - ran.length,
      delayed:  delays.length,
      onTime:   ran.length - delays.length, // circulé et ≤ 2 min de retard
      medianDelay: delays.length
        ? (delays.length % 2 ? delays[mid] : Math.round((delays[mid - 1] + delays[mid]) / 2))
        : null,
    },
  };
}

// « Mes trains » : numéros suivis (même format que l'API) et limite d'affichage du comparatif.
export const TRAIN_NUMBER_RE = /^[0-9A-Za-z]{1,20}$/;
export const MAX_MY_TRAINS = 15; // même limite côté API (/my-trains)

// Branches et libellés de sens (mêmes clés que l'API : branch + direction).
// outbound = depuis Paris vers le terminus de branche ; inbound = vers Paris / Nanterre.
export const BRANCH_DIRS = [
  { key: "Chelles",  label: "Chelles–Gournay",    outbound: "vers Chelles",  inbound: "vers Paris" },
  { key: "Tournan",  label: "Tournan",            outbound: "vers Tournan",  inbound: "vers Paris" },
  { key: "Villiers", label: "Villiers-sur-Marne", outbound: "vers Villiers", inbound: "vers Paris" },
  { key: "Central",  label: "Tronçon central",    outbound: "vers Magenta",  inbound: "vers Nanterre" },
];
export function directionLabel(branch, direction) {
  const b = BRANCH_DIRS.find((x) => x.key === branch);
  return b && b[direction] ? `${b.label} · ${b[direction]}` : "Autres trains";
}

// --- Carte de chaleur des perturbations (jour de semaine × heure de départ) ---
export const HEAT_DOW_ORDER  = [2, 3, 4, 5, 6, 7, 1]; // DAYOFWEEK MySQL, lun → dim
export const HEAT_DOW_LABELS = { 1: "dim.", 2: "lun.", 3: "mar.", 4: "mer.", 5: "jeu.", 6: "ven.", 7: "sam." };
export const HEAT_MIN_TRAINS = 5; // en dessous, le taux d'une case n'est pas affiché

// Heure de la journée de service : les départs de 0h à 3h suivent ceux de 23h.
function serviceHour(h) { return h < 4 ? h + 24 : h; }

// cells : [{ dow, hour, total, canceled, delayed }] (API /disruptions → heatmap).
// metric : "delayed" | "canceled". Renvoie les lignes (jours présents), les colonnes
// (heures de la première à la dernière circulation) et le taux maximal des cases fiables.
export function buildHeatmap(cells, metric = "delayed", minTrains = HEAT_MIN_TRAINS) {
  const valid = (cells || []).filter((c) => HEAT_DOW_LABELS[c.dow] && c.hour >= 0 && c.hour < 24 && c.total > 0);
  if (!valid.length) return { rows: [], hours: [], max: 0 };
  const sh = valid.map((c) => serviceHour(c.hour));
  const hours = [];
  for (let h = Math.min(...sh); h <= Math.max(...sh); h++) hours.push(h % 24);
  const byKey = new Map(valid.map((c) => [`${c.dow}-${c.hour}`, c]));

  let max = 0;
  const rows = HEAT_DOW_ORDER.filter((d) => valid.some((c) => c.dow === d)).map((dow) => ({
    dow,
    label: HEAT_DOW_LABELS[dow],
    cells: hours.map((hour) => {
      const c = byKey.get(`${dow}-${hour}`);
      if (!c) return { dow, hour, total: 0, canceled: 0, delayed: 0, rate: null, reliable: false };
      const reliable = c.total >= minTrains;
      const rate = Math.round((100 * c[metric]) / c.total);
      if (reliable && rate > max) max = rate;
      return { ...c, rate, reliable };
    }),
  }));
  return { rows, hours, max };
}
