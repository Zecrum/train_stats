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

// Résumé de l'historique d'un train (vue « Mon train »), à partir des lignes de
// /api/stats/train-history. Mêmes règles que le reste du site :
// - matériel / couplage : jours circulés (non supprimés) dont la composition est connue ;
// - perturbations : jours dont le détail temps réel a été collecté ;
// - en retard = non supprimé et > 2 min ; retard médian calculé sur les seuls trains en retard ;
// - à l'heure = circulé sans retard > 2 min (un jour supprimé n'est pas « à l'heure »).
export function summarizeTrainHistory(days) {
  const withMaterial = days.filter((d) => !d.canceled && d.material);
  const withDetail   = days.filter((d) => d.hasDetail);
  const ran          = withDetail.filter((d) => !d.canceled);
  const delays       = ran.filter((d) => d.delayMinutes > 2).map((d) => d.delayMinutes).sort((a, b) => a - b);
  const mid          = delays.length >> 1;
  const usual        = (key) => mostFrequent(days.map((d) => d[key]));

  return {
    days:      days.length,
    mission:   usual("mission"),
    branch:    usual("branch"),
    departureTime:    usual("departureTime"),
    departureStation: usual("departureStation"),
    arrivalStation:   usual("arrivalStation"),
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
export const MAX_MY_TRAINS = 8;
