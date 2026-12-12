// Scénarios de « Mes trains » : plusieurs sauvegardes nommées { trajet, trains suivis },
// mémorisées sur l'appareil. Fonctions pures : chacune renvoie un nouvel état
// { active, list } sans modifier celui reçu (l'appelant le persiste).
import { TRAIN_NUMBER_RE, MAX_MY_TRAINS } from "./utils.js";

export const MAX_SCENARIOS = 10;
export const SCENARIO_NAME_MAX = 30;
export const DEFAULT_SCENARIO_NAME = "Mon trajet";

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function cleanName(name, fallback) {
  const s = String(name ?? "").trim().slice(0, SCENARIO_NAME_MAX);
  return s || fallback;
}

function cleanRoute(r) {
  return r && typeof r.from === "string" && typeof r.to === "string" && r.from && r.to && r.from !== r.to
    ? { from: r.from, to: r.to }
    : null;
}

function cleanTrains(trains) {
  if (!Array.isArray(trains)) return [];
  return [...new Set(trains.filter((n) => typeof n === "string" && TRAIN_NUMBER_RE.test(n)))].slice(0, MAX_MY_TRAINS);
}

function scenario({ id, name, route, trains }, fallbackName) {
  return { id: id || newId(), name: cleanName(name, fallbackName), route: cleanRoute(route), trains: cleanTrains(trains) };
}

// Nom libre « Scénario N » (N = plus petit entier non pris).
export function nextName(state) {
  const taken = new Set(state.list.map((s) => s.name));
  for (let i = 2; ; i++) if (!taken.has(`Scénario ${i}`)) return `Scénario ${i}`;
}

/**
 * État valide à partir de ce qui est stocké (éventuellement corrompu ou absent).
 * `legacy` = { route, trains } de l'ancien stockage (un seul trajet), repris comme
 * premier scénario s'il n'y a encore aucun scénario.
 */
export function normalizeScenarios(raw, legacy = {}) {
  const seen = new Set();
  const list = (Array.isArray(raw?.list) ? raw.list : [])
    .filter((s) => s && typeof s === "object")
    .map((s, i) => scenario(s, i === 0 ? DEFAULT_SCENARIO_NAME : `Scénario ${i + 1}`))
    .filter((s) => !seen.has(s.id) && seen.add(s.id))
    .slice(0, MAX_SCENARIOS);
  if (!list.length) list.push(scenario({ name: DEFAULT_SCENARIO_NAME, ...legacy }, DEFAULT_SCENARIO_NAME));
  const active = list.some((s) => s.id === raw?.active) ? raw.active : list[0].id;
  return { active, list };
}

export function activeScenario(state) {
  return state.list.find((s) => s.id === state.active) ?? state.list[0];
}

export function selectScenario(state, id) {
  return state.list.some((s) => s.id === id) ? { ...state, active: id } : state;
}

// Nouveau scénario (vide, ou copie de `copyFrom`), qui devient actif. Inchangé si la limite est atteinte.
export function createScenario(state, name, copyFrom = null) {
  if (state.list.length >= MAX_SCENARIOS) return state;
  const s = scenario({
    name,
    route:  copyFrom?.route ?? null,
    trains: copyFrom?.trains ?? [],
  }, nextName(state));
  return { active: s.id, list: [...state.list, s] };
}

export function renameScenario(state, id, name) {
  return {
    ...state,
    list: state.list.map((s) => (s.id === id ? { ...s, name: cleanName(name, s.name) } : s)),
  };
}

// Supprime un scénario ; le dernier restant ne peut pas l'être.
export function removeScenario(state, id) {
  if (state.list.length <= 1) return state;
  const list = state.list.filter((s) => s.id !== id);
  return { active: state.active === id ? list[0].id : state.active, list };
}

// Modifie le trajet et/ou les trains d'un scénario.
export function updateScenario(state, id, patch) {
  return {
    ...state,
    list: state.list.map((s) => (s.id === id
      ? {
        ...s,
        ...("route" in patch ? { route: cleanRoute(patch.route) } : {}),
        ...("trains" in patch ? { trains: cleanTrains(patch.trains) } : {}),
      }
      : s)),
  };
}
