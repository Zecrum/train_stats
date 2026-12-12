<script setup>
// Sélecteur « Ajouter depuis les horaires » de la vue Mes trains, puis un clic par train à suivre.
// - avec un trajet personnalisé : trains qui desservent la gare de montée puis celle de descente
//   (aller ou retour), filtrés sur l'heure à la gare de montée (/api/stats/route-trains) ;
// - sinon : branche + sens + plage horaire, sur les trains du jour sélectionné (départ au terminus).
import { ref, computed, watch } from "vue";
import { api } from "../api.js";
import { BRANCH_DIRS, fmtLong } from "../utils.js";

const props = defineProps({
  route:     Object,  // trajet personnalisé { from, to } ou null
  trainsDay: Array,   // /api/stats/trains-day du jour sélectionné (null pendant le chargement)
  date:      String,
  followed:  Array,   // numéros déjà suivis
  full:      Boolean, // limite de trains suivis atteinte
});
const emit = defineEmits(["toggle"]);

// Réglages mémorisés : on revient en général chercher les trains du même trajet.
const STORE_KEY = "rere_picker";
function readSaved() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
}
const saved = readSaved();
const branch    = ref(BRANCH_DIRS.some((b) => b.key === saved.branch) ? saved.branch : "Tournan");
const routeDir  = ref(saved.routeDir === "back" ? "back" : "go"); // go = from → to ; back = to → from
const direction = ref(saved.direction === "outbound" ? "outbound" : "inbound");
const fromHour  = ref(Number.isInteger(saved.fromHour) ? saved.fromHour : 7);
const toHour    = ref(Number.isInteger(saved.toHour) ? saved.toHour : 9);
watch([branch, direction, routeDir, fromHour, toHour], () => {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      branch: branch.value, direction: direction.value, routeDir: routeDir.value,
      fromHour: fromHour.value, toHour: toHour.value,
    }));
  } catch { /* stockage indisponible : réglages non mémorisés */ }
});
// Garde une plage cohérente (fin après début).
watch(fromHour, (h) => { if (toHour.value <= h) toHour.value = Math.min(h + 1, 24); });
watch(toHour,   (h) => { if (fromHour.value >= h) fromHour.value = Math.max(h - 1, 0); });

const HOURS = Array.from({ length: 25 }, (_, h) => h);
const branchInfo = computed(() => BRANCH_DIRS.find((b) => b.key === branch.value));

/* ── Mode trajet ── */
const leg = computed(() => props.route && (routeDir.value === "go"
  ? { board: props.route.from, alight: props.route.to }
  : { board: props.route.to, alight: props.route.from }));
const routeTrains = ref(null); // null = chargement
let seq = 0;
watch([leg, () => props.date], async () => {
  if (!leg.value) return;
  const mine = ++seq;
  routeTrains.value = null;
  try {
    const r = await api.routeTrains(leg.value.board, leg.value.alight, props.date);
    if (mine === seq) routeTrains.value = r.trains;
  } catch { if (mine === seq) routeTrains.value = []; }
}, { immediate: true });

const inRange = (hhmm) => {
  const h = Number(hhmm?.slice(0, 2));
  return h >= fromHour.value && h < toHour.value;
};
// Liste affichée : { trainNumber, mission, time, timeTo, canceled? }
const source = computed(() => (props.route ? routeTrains.value : props.trainsDay));
const matches = computed(() => {
  if (props.route) {
    return (routeTrains.value ?? [])
      .filter((t) => inRange(t.boardTime))
      .map((t) => ({ trainNumber: t.trainNumber, mission: t.mission, time: t.boardTime, timeTo: t.alightTime, days: t.days }));
  }
  return (props.trainsDay ?? [])
    .filter((t) => t.branch === branch.value && t.direction === direction.value && inRange(t.departureTime))
    .map((t) => ({ trainNumber: t.trainNumber, mission: t.mission, time: t.departureTime, timeTo: t.arrivalTime, canceled: t.canceled }));
});
const isFollowed = (n) => props.followed.includes(n);
</script>

<template>
  <div class="tp">
    <div class="tp-controls">
      <span v-if="route" class="db-period" role="group" aria-label="Sens du trajet">
        <button :class="{ 'is-active': routeDir === 'go' }" @click="routeDir = 'go'">{{ route.from }} → {{ route.to }}</button>
        <button :class="{ 'is-active': routeDir === 'back' }" @click="routeDir = 'back'">{{ route.to }} → {{ route.from }}</button>
      </span>
      <template v-else>
        <select v-model="branch" class="tp-select" aria-label="Branche">
          <option v-for="b in BRANCH_DIRS" :key="b.key" :value="b.key">{{ b.label }}</option>
        </select>
        <span class="db-period" role="group" aria-label="Sens">
          <button :class="{ 'is-active': direction === 'inbound' }" @click="direction = 'inbound'">{{ branchInfo.inbound }}</button>
          <button :class="{ 'is-active': direction === 'outbound' }" @click="direction = 'outbound'">{{ branchInfo.outbound }}</button>
        </span>
      </template>
      <span class="tp-hours">
        de
        <select v-model.number="fromHour" class="tp-select" aria-label="Heure de début">
          <option v-for="h in HOURS.slice(0, 24)" :key="h" :value="h">{{ h }}h</option>
        </select>
        à
        <select v-model.number="toHour" class="tp-select" aria-label="Heure de fin">
          <option v-for="h in HOURS.slice(1)" :key="h" :value="h">{{ h }}h</option>
        </select>
      </span>
    </div>

    <div v-if="route" class="tp-day">Heure de passage à {{ leg.board }} → arrivée à {{ leg.alight }} · grille actuelle ({{ fmtLong(date) }} et jours similaires)</div>
    <div v-else class="tp-day">Départs au terminus · horaires du {{ fmtLong(date) }}</div>

    <div v-if="!source" class="tp-empty">Chargement des trains…</div>
    <div v-else-if="!matches.length" class="tp-empty">
      {{ route ? "Aucun train ne dessert ce trajet sur cette plage (d'après les jours récents)." : "Aucun train sur cette plage ce jour-là." }}
    </div>
    <div v-else class="tp-list">
      <div v-for="t in matches" :key="t.trainNumber" class="tp-row" :class="{ 'is-canceled': t.canceled }">
        <span class="tp-times">{{ t.time }}<span class="tp-arrow"> → </span>{{ t.timeTo }}</span>
        <span class="tp-mission">{{ t.mission }}</span>
        <span class="tp-num">n° {{ t.trainNumber }}</span>
        <button
          class="tp-btn" :class="{ 'is-on': isFollowed(t.trainNumber) }"
          :disabled="!isFollowed(t.trainNumber) && full"
          @click="emit('toggle', t.trainNumber)"
        >{{ isFollowed(t.trainNumber) ? "★ Suivi" : "☆ Suivre" }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tp-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.tp-select {
  font-family: "IBM Plex Mono", monospace; font-size: 12px;
  padding: 5px 8px; border-radius: 6px;
  border: 1px solid var(--line2); background: var(--panel2); color: var(--text);
}
.tp-hours { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dim); }
.tp-day { font-size: 11px; color: var(--faint); margin: 10px 0 6px; }

.tp-list { max-height: 260px; overflow-y: auto; border: 1px solid var(--line); border-radius: 6px; }
.tp-row {
  display: flex; align-items: center; gap: 10px;
  padding: 5px 10px; border-bottom: 1px solid var(--line);
}
.tp-row:last-child { border-bottom: none; }
.tp-row.is-canceled { opacity: 0.5; }
.tp-times { font-family: "IBM Plex Mono", monospace; font-size: 12px; color: var(--text); min-width: 108px; }
.tp-arrow { color: var(--faint); }
.tp-mission { font-family: "IBM Plex Mono", monospace; font-size: 11px; font-weight: 700; letter-spacing: .06em; }
.tp-num { font-family: "IBM Plex Mono", monospace; font-size: 11px; color: var(--faint); }
.tp-btn {
  margin-left: auto;
  font-family: "IBM Plex Mono", monospace; font-size: 11px; font-weight: 600;
  padding: 3px 10px; border-radius: 12px; cursor: pointer;
  background: var(--panel2); color: var(--text); border: 1px solid var(--line2);
}
.tp-btn.is-on { color: var(--c-delayed); border-color: var(--c-delayed); }
.tp-btn:hover:not(:disabled) { background: var(--line); }
.tp-btn:disabled { opacity: 0.35; cursor: default; }
.tp-empty { font-size: 12px; color: var(--faint); padding: 8px 0; }
</style>
