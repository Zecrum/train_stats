<script setup>
// Vue « Mes trains » : ajout de trains (depuis les horaires du jour ou par numéro),
// comparatif de fiabilité groupé par trajet, puis historique détaillé du train sélectionné.
import { ref, computed, watch } from "vue";
import {
  pct, fmtShort, summarizeTrainHistory, directionLabel, TRAIN_NUMBER_RE, MAX_MY_TRAINS,
} from "../utils.js";
import TrainHistory from "./TrainHistory.vue";
import TrainPicker from "./TrainPicker.vue";
import RouteSettings from "./RouteSettings.vue";
import ScenarioBar from "./ScenarioBar.vue";

const props = defineProps({
  trainNumbers: Array,   // v-model:trainNumbers — numéros suivis (mémorisés par App)
  selected:     String,  // v-model:selected — train dont l'historique est détaillé
  period:       Number,  // v-model:period — 7 / 30 / 90 j, partagé avec les autres vues Période
  route:        Object,  // v-model:route — trajet personnalisé { from, to } ou null
  stations:     Array,   // gares proposées pour le trajet
  data:         { type: Object, default: () => ({}) }, // /api/stats/my-trains → trains
  trainsDay:    Array,   // trains du jour sélectionné, pour le sélecteur
  date:         String,  // fin de période
  scenarios:    { type: Array, default: () => [] }, // sauvegardes { id, name, route, trains }
  activeScenario: String, // id du scénario affiché (trajet + trains ci-dessus)
});
const emit = defineEmits([
  "update:trainNumbers", "update:selected", "update:period", "update:route", "toggle", "replace", "scenario",
]);

const full = computed(() => props.trainNumbers.length >= MAX_MY_TRAINS);

/* ── Ajout par numéro ── */
const input = ref("");
const inputValid = computed(() => TRAIN_NUMBER_RE.test(input.value.trim()));
function addByNumber() {
  const n = input.value.trim();
  if (!inputValid.value) return;
  if (!props.trainNumbers.includes(n) && !full.value) emit("update:trainNumbers", [...props.trainNumbers, n]);
  emit("update:selected", n);
  input.value = "";
}
function remove(n) {
  emit("update:trainNumbers", props.trainNumbers.filter((x) => x !== n));
  if (props.selected === n) emit("update:selected", null);
}

// Sélecteur replié par défaut une fois qu'on suit des trains, ouvert sinon
// (y compris en passant sur un scénario vide).
const pickerOpen = ref(props.trainNumbers.length === 0);
watch(() => props.trainNumbers.length === 0, (empty) => { if (empty) pickerOpen.value = true; });

/* ── Comparatif ── */
function history(n) { return props.data[n] ? { trainNumber: n, days: props.data[n].days } : null; }
function successorsOf(n) { return props.data[n]?.successor?.candidates ?? []; }

// Avec un trajet : groupes « gare A → gare B » / « B → A », horaires à ces gares ; un train qui
// ne passe jamais par les deux gares va dans « Ne dessert pas ton trajet ».
// Sans trajet : groupes par branche + sens, horaires au terminus.
const withRoute = computed(() => !!props.route);
function groupOf(s) {
  if (!s) return "none";
  if (!withRoute.value) return `${s.branch}|${s.direction}`;
  return s.leg ? `${s.leg.board}>${s.leg.alight}` : "noroute";
}
function groupLabel(key, s) {
  if (key === "none") return "Sans circulation sur la période";
  if (key === "noroute") return "Ne dessert pas ton trajet";
  return withRoute.value ? `${s.leg.board} → ${s.leg.alight}` : directionLabel(s.branch, s.direction);
}
const timeOf = (s) => (withRoute.value ? s?.leg?.boardTime : s?.departureTime) ?? "99:99";

const rows = computed(() =>
  props.trainNumbers.map((n) => {
    const days = props.data[n]?.days;
    const s = days?.length ? summarizeTrainHistory(days, { route: withRoute.value }) : null;
    const d = s?.disruptions;
    return {
      n,
      loaded:   !!props.data[n],
      s,
      group:    groupOf(s),
      onTime:   d?.n ? pct(d.onTime, d.n) : null,
      canceled: d?.n ? pct(d.canceled, d.n) : null,
      delayed:  d?.n ? pct(d.delayed, d.n - d.canceled) : null,
      rerng:    s?.material.n ? pct(s.material.RERNG, s.material.n) : null,
      um:       s?.material.n ? pct(s.material.um, s.material.n) : null,
    };
  })
);

// Groupes par trajet, triés par premier départ ; groupes « sans donnée » en dernier.
// Le « plus fiable » (★) se compare au sein d'un même trajet, à partir de 2 trains comparables.
const LAST_GROUPS = ["noroute", "none"];
const groups = computed(() => {
  const map = new Map();
  for (const r of rows.value) {
    if (!map.has(r.group)) map.set(r.group, []);
    map.get(r.group).push(r);
  }
  const rank = (key) => LAST_GROUPS.indexOf(key); // -1 pour les vrais trajets
  return [...map.entries()]
    .map(([key, list]) => {
      list.sort((a, b) => timeOf(a.s).localeCompare(timeOf(b.s)));
      const vals = key === "noroute" ? [] : list.map((r) => r.onTime).filter((v) => v != null);
      return {
        key,
        label: groupLabel(key, list[0].s),
        rows: list,
        best: vals.length >= 2 ? Math.max(...vals) : null,
        first: timeOf(list[0].s),
      };
    })
    .sort((a, b) => rank(a.key) - rank(b.key) || a.first.localeCompare(b.first));
});

// Train détaillé : la sélection si elle est suivie, sinon le premier du comparatif.
const current = computed(() => {
  const n = props.trainNumbers.includes(props.selected) ? props.selected : groups.value[0]?.rows[0]?.n;
  return n ? history(n) : null;
});
</script>

<template>
  <section class="db-panel mt-panel">
    <div class="db-panel-h">
      mes trains · {{ trainNumbers.length }}/{{ MAX_MY_TRAINS }}
      <span class="db-ph-right">
        <span class="db-period">
          <button v-for="p in [7, 30, 90]" :key="p" :class="{ 'is-active': period === p }" @click="emit('update:period', p)">{{ p }} j</button>
        </span>
      </span>
    </div>

    <ScenarioBar
      v-if="scenarios.length"
      class="mt-scenarios"
      :scenarios="scenarios"
      :activeId="activeScenario"
      @scenario="(...args) => emit('scenario', ...args)"
    />

    <RouteSettings
      class="mt-route-settings"
      :route="route"
      :stations="stations"
      @update:route="(r) => emit('update:route', r)"
    />

    <button class="mt-toggle" :aria-expanded="pickerOpen" @click="pickerOpen = !pickerOpen">
      <span class="mt-chev" :class="{ 'is-open': pickerOpen }">▸</span> Ajouter des trains depuis les horaires
    </button>
    <div v-if="pickerOpen" class="mt-picker">
      <TrainPicker
        :route="route"
        :trainsDay="trainsDay"
        :date="date"
        :followed="trainNumbers"
        :full="full"
        @toggle="(n) => emit('toggle', n)"
      />
      <form class="mt-form" @submit.prevent="addByNumber">
        <span class="mt-or">ou par numéro</span>
        <input
          v-model="input"
          class="mt-input"
          inputmode="numeric"
          autocomplete="off"
          placeholder="ex. 847907"
          aria-label="Numéro de train"
          :disabled="full"
        />
        <button class="mt-btn" type="submit" :disabled="!inputValid || full">Ajouter</button>
      </form>
    </div>
    <p v-if="full" class="mt-hint is-warn">Limite de {{ MAX_MY_TRAINS }} trains atteinte : retire un train (✕) pour en ajouter un autre.</p>
    <p v-else-if="!trainNumbers.length" class="mt-hint">
      Choisis ton trajet et ta plage horaire, puis suis les trains entre lesquels tu hésites pour comparer leur fiabilité.
      Tu peux aussi cliquer sur ☆ dans l'onglet <b>Trains</b>. La liste est mémorisée sur cet appareil.
    </p>
  </section>

  <section v-if="rows.length" class="db-panel mt-compare">
    <div class="db-panel-h">comparatif · {{ period }} derniers jours</div>
    <div class="mt-scroll">
      <table class="mt-table">
        <thead>
          <tr>
            <th>{{ route ? "Horaire" : "Départ" }}</th>
            <th>Train</th>
            <th class="is-num" title="Jours de circulation trouvés sur la période">Jours</th>
            <th class="is-num" :title="route ? 'Arrivé à ta gare avec au plus 2 min de retard' : 'Circulé avec au plus 2 min de retard'">À l'heure</th>
            <th class="is-num" :title="route ? 'Supprimé, ou ne desservant pas l\'une de tes gares ce jour-là' : ''">{{ route ? "Supprimé / non desservi" : "Supprimé" }}</th>
            <th class="is-num" :title="route ? 'À ta gare de descente, parmi les jours desservis' : 'Parmi les jours circulés'">Retard ≥ 3 min</th>
            <th class="is-num">Retard médian</th>
            <th class="is-num">RER NG</th>
            <th class="is-num">UM</th>
            <th><span class="sr-only">Retirer</span></th>
          </tr>
        </thead>
        <tbody v-for="g in groups" :key="g.key">
          <tr class="mt-group"><td colspan="10">{{ g.label }}</td></tr>
          <template v-for="r in g.rows" :key="r.n">
            <tr
              class="mt-row"
              :class="{ 'is-selected': current?.trainNumber === r.n }"
              role="button" tabindex="0"
              @click="emit('update:selected', r.n)" @keydown.enter="emit('update:selected', r.n)"
            >
              <template v-if="r.s">
                <td v-if="route && r.s.leg" class="mt-time">
                  {{ r.s.leg.boardTime }}<span class="mt-time-to"> → {{ r.s.leg.alightTime }}</span>
                </td>
                <td v-else class="mt-time">{{ r.s.departureTime }}</td>
                <td>
                  <span class="mt-mission">{{ r.s.mission }}</span>
                  <span class="mt-num">n° {{ r.n }}</span>
                  <span class="mt-route">{{ r.s.departureStation }} → {{ r.s.arrivalStation }}</span>
                </td>
                <td class="is-num">{{ r.s.days }}</td>
                <td class="is-num mt-ontime" :class="{ 'is-best': r.onTime != null && r.onTime === g.best }">
                  {{ r.onTime != null ? r.onTime + "%" : "–" }}<span v-if="r.onTime != null && r.onTime === g.best" class="mt-star" title="Le plus fiable de ce trajet"> ★</span>
                </td>
                <td class="is-num" :class="{ 'is-bad': r.canceled > 0 }">{{ r.canceled != null ? r.canceled + "%" : "–" }}</td>
                <td class="is-num">{{ r.delayed != null ? r.delayed + "%" : "–" }}</td>
                <td class="is-num">{{ r.s.disruptions.medianDelay != null ? r.s.disruptions.medianDelay + " min" : "–" }}</td>
                <td class="is-num">{{ r.rerng != null ? r.rerng + "%" : "–" }}</td>
                <td class="is-num">{{ r.um != null ? r.um + "%" : "–" }}</td>
              </template>
              <template v-else>
                <td class="mt-time">–</td>
                <td><span class="mt-num">n° {{ r.n }}</span></td>
                <td colspan="7" class="mt-nodata">{{ r.loaded ? "aucune circulation sur la période" : "chargement…" }}</td>
              </template>
              <td class="mt-x-cell">
                <button class="mt-x" :aria-label="`Retirer le train ${r.n}`" title="Ne plus suivre" @click.stop="remove(r.n)">✕</button>
              </td>
            </tr>
            <tr v-if="successorsOf(r.n).length" class="mt-succ">
              <td colspan="10">
                <span class="mt-succ-msg">
                  ⚠ Le n° {{ r.n }} ne circule plus depuis le {{ fmtShort(data[r.n].successor.lastRun) }}
                  (changement de service ?). Même horaire depuis :
                </span>
                <span class="mt-succ-list">
                  <button
                    v-for="c in successorsOf(r.n)" :key="c.trainNumber"
                    class="mt-succ-btn"
                    :title="`${c.departureStation} → ${c.arrivalStation} · vu ${c.days} jour${c.days > 1 ? 's' : ''}`"
                    @click="emit('replace', r.n, c.trainNumber)"
                  >
                    {{ c.departureTime }} · {{ c.mission }} · n° {{ c.trainNumber }} <b>→ remplacer</b>
                  </button>
                </span>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <p class="mt-hint">
      À l'heure = a circulé avec au plus 2 min de retard (un jour supprimé compte comme non à l'heure).
      ★ = le plus fiable de son trajet. Clic sur une ligne pour le détail jour par jour.
    </p>
  </section>

  <TrainHistory v-if="current" :history="current" :route="route" :period="period" :date="date" />
</template>

<style scoped>
.mt-panel, .mt-compare { margin-bottom: 16px; }

.mt-scenarios { margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
.mt-route-settings { margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
.mt-time-to { font-size: 11px; font-weight: 400; color: var(--dim); }

.mt-toggle {
  display: inline-flex; align-items: center; gap: 6px;
  background: none; border: none; padding: 0; cursor: pointer;
  font-family: "IBM Plex Mono", monospace; font-size: 12px; font-weight: 600; color: var(--c-rerng);
}
.mt-chev { display: inline-block; transition: transform 0.15s; }
.mt-chev.is-open { transform: rotate(90deg); }
.mt-picker { margin-top: 12px; display: flex; flex-direction: column; gap: 12px; }

.mt-form { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.mt-or { font-size: 11px; color: var(--faint); }
.mt-input {
  width: 140px;
  font-family: "IBM Plex Mono", monospace; font-size: 12px;
  padding: 5px 10px; border-radius: 6px;
  border: 1px solid var(--line2); background: var(--panel2); color: var(--text);
}
.mt-input:focus { outline: 2px solid var(--c-rerng); outline-offset: -1px; }
.mt-btn {
  font-family: "IBM Plex Mono", monospace; font-size: 11px; font-weight: 600;
  padding: 5px 12px; border-radius: 6px; border: none; cursor: pointer;
  background: var(--c-rerng); color: #fff;
}
.mt-btn:disabled, .mt-input:disabled { opacity: 0.4; cursor: default; }

.mt-hint { font-size: 11px; color: var(--faint); margin: 10px 0 0; line-height: 1.5; }
.mt-hint.is-warn { color: var(--c-delayed); }

.mt-scroll { overflow-x: auto; }
.mt-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.mt-table th {
  font-size: 10px; font-weight: 600; color: var(--dim); text-transform: uppercase; letter-spacing: .5px;
  text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--line2); white-space: nowrap;
}
.mt-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.mt-table .is-num { text-align: right; font-family: "IBM Plex Mono", monospace; }

.mt-group td {
  padding: 14px 10px 6px; border-bottom: 1px solid var(--line2);
  font-family: "IBM Plex Mono", monospace; font-size: 11px; font-weight: 700;
  color: var(--text); text-transform: uppercase; letter-spacing: .5px;
}
.mt-row { cursor: pointer; }
.mt-row:hover td, .mt-row:focus-visible td, .mt-row.is-selected td { background: var(--panel2); }
.mt-row:focus-visible { outline: none; }
.mt-row.is-selected td:first-child { box-shadow: inset 3px 0 0 var(--c-rerng); }

.mt-time { font-family: "IBM Plex Mono", monospace; font-size: 14px; font-weight: 600; }
.mt-mission { font-family: "IBM Plex Mono", monospace; font-weight: 700; letter-spacing: .06em; margin-right: 6px; }
.mt-num { font-family: "IBM Plex Mono", monospace; font-size: 11px; color: var(--faint); }
.mt-route { display: block; font-size: 11px; color: var(--dim); margin-top: 2px; }

.mt-ontime { font-weight: 600; }
.mt-ontime.is-best { color: var(--c-nat); }
.mt-star { color: var(--c-nat); }
.is-bad { color: var(--c-canceled); }
.mt-nodata { color: var(--faint); font-style: italic; }

.mt-x-cell { width: 1%; text-align: right; }
.mt-x {
  border: none; background: none; cursor: pointer; color: var(--faint);
  font-size: 12px; padding: 3px 6px; border-radius: 6px; line-height: 1;
}
.mt-x:hover { color: var(--c-canceled); background: var(--line); }

/* Successeur proposé (train qui ne circule plus) */
.mt-succ td { white-space: normal; padding-top: 0; }
.mt-succ-msg { font-size: 11px; color: var(--c-delayed); margin-right: 6px; }
.mt-succ-list { display: inline-flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.mt-succ-btn {
  font-family: "IBM Plex Mono", monospace; font-size: 11px;
  padding: 3px 9px; border-radius: 12px; cursor: pointer;
  background: var(--panel2); color: var(--text); border: 1px solid var(--c-delayed);
}
.mt-succ-btn b { color: var(--c-delayed); font-weight: 600; }
.mt-succ-btn:hover { background: var(--line); }

.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}
</style>
