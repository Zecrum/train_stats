<script setup>
// Vue « Mes trains » : liste de numéros suivis, comparatif de fiabilité, puis historique
// détaillé du train sélectionné.
import { ref, computed } from "vue";
import { pct, fmtShort, summarizeTrainHistory, TRAIN_NUMBER_RE, MAX_MY_TRAINS } from "../utils.js";
import TrainHistory from "./TrainHistory.vue";

const props = defineProps({
  trainNumbers: Array,   // v-model:trainNumbers — numéros suivis (mémorisés par App)
  selected:     String,  // v-model:selected — train dont l'historique est détaillé
  period:       Number,  // v-model:period — 7 / 30 / 90 j, partagé avec les autres vues Période
  histories:    Object,  // { [trainNumber]: réponse de /api/stats/train-history }
  successors:   { type: Object, default: () => ({}) }, // { [trainNumber]: réponse de /api/stats/train-successor }
  date:         String,  // fin de période
});
const emit = defineEmits(["update:trainNumbers", "update:selected", "update:period", "replace"]);

// Successeurs proposés pour un train qui ne circule plus (aucun si le train circule toujours).
function successorsOf(n) { return props.successors[n]?.candidates ?? []; }

/* ── Ajout / retrait ── */
const input = ref("");
const full = computed(() => props.trainNumbers.length >= MAX_MY_TRAINS);
const inputValid = computed(() => TRAIN_NUMBER_RE.test(input.value.trim()));
function add() {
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

/* ── Comparatif ── */
// Une ligne par train suivi, triée par heure de départ habituelle (sans donnée → en fin de liste).
const rows = computed(() =>
  props.trainNumbers
    .map((n) => {
      const h = props.histories[n];
      const s = h?.days.length ? summarizeTrainHistory(h.days) : null;
      const d = s?.disruptions;
      return {
        n,
        loaded: !!h,
        s,
        onTime:   d?.n ? pct(d.onTime, d.n) : null,
        canceled: d?.n ? pct(d.canceled, d.n) : null,
        delayed:  d?.n ? pct(d.delayed, d.n - d.canceled) : null,
        rerng:    s?.material.n ? pct(s.material.RERNG, s.material.n) : null,
        um:       s?.material.n ? pct(s.material.um, s.material.n) : null,
      };
    })
    .sort((a, b) => (a.s?.departureTime ?? "99:99").localeCompare(b.s?.departureTime ?? "99:99"))
);

// Le plus fiable = meilleur % à l'heure ; signalé seulement s'il y a de quoi comparer.
const bestOnTime = computed(() => {
  const vals = rows.value.map((r) => r.onTime).filter((v) => v != null);
  return vals.length >= 2 ? Math.max(...vals) : null;
});

// Train détaillé : la sélection si elle est suivie, sinon le premier du comparatif.
const current = computed(() => {
  const n = props.trainNumbers.includes(props.selected) ? props.selected : rows.value[0]?.n;
  return n ? props.histories[n] ?? null : null;
});
</script>

<template>
  <section class="db-panel mt-search">
    <div class="db-panel-h">
      mes trains
      <span class="db-ph-right">
        <span class="db-period">
          <button v-for="p in [7, 30, 90]" :key="p" :class="{ 'is-active': period === p }" @click="emit('update:period', p)">{{ p }} j</button>
        </span>
      </span>
    </div>
    <form class="mt-form" @submit.prevent="add">
      <input
        v-model="input"
        class="mt-input"
        inputmode="numeric"
        autocomplete="off"
        placeholder="N° de train, ex. 847907"
        aria-label="Numéro de train"
        :disabled="full"
      />
      <button class="mt-btn" type="submit" :disabled="!inputValid || full">Ajouter</button>
    </form>
    <div v-if="trainNumbers.length" class="mt-chips">
      <span v-for="n in trainNumbers" :key="n" class="mt-chip">
        {{ n }}
        <button class="mt-chip-x" :aria-label="`Retirer le train ${n}`" @click="remove(n)">✕</button>
      </span>
    </div>
    <p class="mt-hint">
      Ajoute les trains entre lesquels tu hésites (jusqu'à {{ MAX_MY_TRAINS }}) pour comparer leur fiabilité.
      Le numéro s'affiche dans le détail d'un train (onglet <b>Trains</b>, puis clic sur un train → <b>Ajouter à mes trains</b>).
      La liste est mémorisée sur cet appareil.
    </p>
  </section>

  <section v-if="rows.length" class="db-panel mt-compare">
    <div class="db-panel-h">comparatif · {{ period }} derniers jours</div>
    <div class="mt-scroll">
      <table class="mt-table">
        <thead>
          <tr>
            <th>Départ</th>
            <th>Train</th>
            <th class="is-num" title="Jours de circulation trouvés sur la période">Jours</th>
            <th class="is-num" title="Circulé avec au plus 2 min de retard">À l'heure</th>
            <th class="is-num">Supprimé</th>
            <th class="is-num" title="Parmi les jours circulés">Retard ≥ 3 min</th>
            <th class="is-num">Retard médian</th>
            <th class="is-num">RER NG</th>
            <th class="is-num">UM</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="r in rows" :key="r.n">
          <tr
            :class="{ 'is-selected': current?.trainNumber === r.n }"
            role="button" tabindex="0"
            @click="emit('update:selected', r.n)" @keydown.enter="emit('update:selected', r.n)"
          >
            <template v-if="r.s">
              <td class="mt-time">{{ r.s.departureTime }}</td>
              <td>
                <span class="mt-mission">{{ r.s.mission }}</span>
                <span class="mt-num">n° {{ r.n }}</span>
                <span class="mt-route">{{ r.s.departureStation }} → {{ r.s.arrivalStation }}</span>
              </td>
              <td class="is-num">{{ r.s.days }}</td>
              <td class="is-num mt-ontime" :class="{ 'is-best': r.onTime != null && r.onTime === bestOnTime }">
                {{ r.onTime != null ? r.onTime + "%" : "–" }}<span v-if="r.onTime != null && r.onTime === bestOnTime" class="mt-star" title="Le plus fiable de la sélection"> ★</span>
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
          </tr>
          <tr v-if="successorsOf(r.n).length" class="mt-succ">
            <td colspan="9">
              <span class="mt-succ-msg">
                ⚠ Le n° {{ r.n }} ne circule plus depuis le {{ fmtShort(successors[r.n].lastRun) }}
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
      Clic sur une ligne pour le détail jour par jour.
    </p>
  </section>

  <TrainHistory v-if="current" :history="current" :period="period" :date="date" />
</template>

<style scoped>
.mt-search, .mt-compare { margin-bottom: 16px; }

.mt-form { display: flex; gap: 8px; flex-wrap: wrap; }
.mt-input {
  flex: 1; min-width: 180px; max-width: 280px;
  font-family: "IBM Plex Mono", monospace; font-size: 14px;
  padding: 8px 12px; border-radius: 6px;
  border: 1px solid var(--line2); background: var(--panel2); color: var(--text);
}
.mt-input:focus { outline: 2px solid var(--c-rerng); outline-offset: -1px; }
.mt-btn {
  font-family: "IBM Plex Mono", monospace; font-size: 12px; font-weight: 600;
  padding: 8px 14px; border-radius: 6px; border: none; cursor: pointer;
  background: var(--c-rerng); color: #fff;
}
.mt-btn:disabled, .mt-input:disabled { opacity: 0.4; cursor: default; }

.mt-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.mt-chip {
  display: inline-flex; align-items: center; gap: 4px;
  font-family: "IBM Plex Mono", monospace; font-size: 12px;
  padding: 3px 4px 3px 10px; border-radius: 12px;
  background: var(--panel2); border: 1px solid var(--line2); color: var(--text);
}
.mt-chip-x {
  border: none; background: none; cursor: pointer; color: var(--faint);
  font-size: 11px; padding: 2px 5px; border-radius: 8px; line-height: 1;
}
.mt-chip-x:hover { color: var(--text); background: var(--line); }

.mt-hint { font-size: 11px; color: var(--faint); margin: 10px 0 0; line-height: 1.5; }

.mt-scroll { overflow-x: auto; }
.mt-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.mt-table th {
  font-size: 10px; font-weight: 600; color: var(--dim); text-transform: uppercase; letter-spacing: .5px;
  text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--line2); white-space: nowrap;
}
.mt-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.mt-table tbody tr { cursor: pointer; }
.mt-table tbody tr:last-child td { border-bottom: none; }
.mt-table tbody tr:hover td, .mt-table tbody tr:focus-visible td { background: var(--panel2); }
.mt-table tbody tr:focus-visible { outline: none; }
.mt-table tbody tr.is-selected td { background: var(--panel2); }
.mt-table tbody tr.is-selected td:first-child { box-shadow: inset 3px 0 0 var(--c-rerng); }
.mt-table .is-num { text-align: right; font-family: "IBM Plex Mono", monospace; }

.mt-time { font-family: "IBM Plex Mono", monospace; font-size: 14px; font-weight: 600; }
.mt-mission { font-family: "IBM Plex Mono", monospace; font-weight: 700; letter-spacing: .06em; margin-right: 6px; }
.mt-num { font-family: "IBM Plex Mono", monospace; font-size: 11px; color: var(--faint); }
.mt-route { display: block; font-size: 11px; color: var(--dim); margin-top: 2px; }

.mt-ontime { font-weight: 600; }
.mt-ontime.is-best { color: var(--c-nat); }
.mt-star { color: var(--c-nat); }
.is-bad { color: var(--c-canceled); }
.mt-nodata { color: var(--faint); font-style: italic; }

/* Successeur proposé (train qui ne circule plus) */
.mt-table tbody tr.mt-succ { cursor: default; }
.mt-table tbody tr.mt-succ td { background: none; white-space: normal; padding-top: 0; }
.mt-succ-msg { font-size: 11px; color: var(--c-delayed); margin-right: 6px; }
.mt-succ-list { display: inline-flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.mt-succ-btn {
  font-family: "IBM Plex Mono", monospace; font-size: 11px;
  padding: 3px 9px; border-radius: 12px; cursor: pointer;
  background: var(--panel2); color: var(--text); border: 1px solid var(--c-delayed);
}
.mt-succ-btn b { color: var(--c-delayed); font-weight: 600; }
.mt-succ-btn:hover { background: var(--line); }
</style>
