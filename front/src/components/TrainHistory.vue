<script setup>
// Historique détaillé d'un numéro de train sur la période (affiché sous le comparatif « Mes trains »).
import { ref, computed } from "vue";
import { pct, fmtShort, summarizeTrainHistory } from "../utils.js";
import TrainDetailPanel from "./TrainDetailPanel.vue";

const props = defineProps({
  history: Object,  // { trainNumber, days } — jours renvoyés par /api/stats/my-trains
  route:   Object,  // trajet personnalisé { from, to } ou null : stats à ces gares
  period:  Number,
  date:    String,  // fin de période
});

const summary = computed(() =>
  props.history?.days.length ? summarizeTrainHistory(props.history.days, { route: !!props.route }) : null
);
// Avec trajet, le tronçon du jour (null : le train ne passe pas par les deux gares).
const legOf = (d) => (props.route ? d.route : null);
// Jour « non desservi » pour l'usager : détail connu, train non supprimé, mais gare sautée ou hors parcours.
const notServed = (d) => !!props.route && d.hasDetail && !d.canceled && (!d.route || d.route.skipped);
const dayDelay = (d) => (props.route ? d.route?.delay : d.delayMinutes);

const MATS = [
  { key: "RERNG", label: "RER NG", color: "var(--c-rerng)" },
  { key: "NAT",   label: "NAT",    color: "var(--c-nat)"   },
  { key: "MI2N",  label: "MI2N",   color: "var(--c-mi2n)"  },
];

const DOW = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
function fmtDay(d) { return `${DOW[new Date(d + "T12:00:00").getDay()]} ${fmtShort(d)}`; }

const selectedDate = ref(null);
</script>

<template>
  <TrainDetailPanel
    v-if="selectedDate"
    :trainNumber="history.trainNumber"
    :date="selectedDate"
    @close="selectedDate = null"
  />

  <template v-if="summary">
    <section class="db-panel th-id">
      <span class="th-mission">{{ summary.mission }}</span>
      <span class="th-num">n° {{ history.trainNumber }}</span>
      <span v-if="summary.leg" class="th-route">
        <b>{{ summary.leg.boardTime }} {{ summary.leg.board }} → {{ summary.leg.alightTime }} {{ summary.leg.alight }}</b>
        <span class="th-terminus">(train {{ summary.departureTime }} · {{ summary.departureStation }} → {{ summary.arrivalStation }})</span>
      </span>
      <span v-else class="th-route">
        {{ summary.departureTime }} · {{ summary.departureStation }} → {{ summary.arrivalStation }}
        <span v-if="route" class="th-warn">— ne dessert pas ton trajet</span>
      </span>
      <span class="th-period">{{ summary.days }} jour{{ summary.days > 1 ? "s" : "" }} sur les {{ period }} jours jusqu'au {{ fmtShort(date) }}</span>
    </section>

    <section class="db-panel db-metrics">
      <div>
        <div class="db-stat-v" style="color:var(--c-rerng)">{{ summary.material.n ? pct(summary.material.RERNG, summary.material.n) + "%" : "–" }}</div>
        <div class="db-stat-l">en RER NG</div>
      </div>
      <div>
        <div class="db-stat-v" style="color:var(--c-um)">{{ summary.material.n ? pct(summary.material.um, summary.material.n) + "%" : "–" }}</div>
        <div class="db-stat-l">en couplé (UM)</div>
      </div>
      <div class="db-divider"></div>
      <div>
        <div class="db-stat-v" style="color:var(--c-canceled)">{{ summary.disruptions.n ? pct(summary.disruptions.canceled, summary.disruptions.n) + "%" : "–" }}</div>
        <div class="db-stat-l">{{ route ? "supprimé / non desservi" : "supprimé" }} ({{ summary.disruptions.canceled }} j)</div>
      </div>
      <div>
        <div class="db-stat-v" style="color:var(--c-delayed)">{{ summary.disruptions.n ? pct(summary.disruptions.delayed, summary.disruptions.n - summary.disruptions.canceled) + "%" : "–" }}</div>
        <div class="db-stat-l">{{ summary.leg ? "en retard ≥ 3 min à " + summary.leg.alight : "en retard ≥ 3 min" }} ({{ summary.disruptions.delayed }} j)</div>
      </div>
      <div>
        <div class="db-stat-v">{{ summary.disruptions.medianDelay != null ? summary.disruptions.medianDelay + " min" : "–" }}</div>
        <div class="db-stat-l">retard médian quand en retard</div>
      </div>
    </section>

    <section class="db-panel" v-if="summary.material.n">
      <div class="db-panel-h">matériel sur {{ summary.material.n }} circulation{{ summary.material.n > 1 ? "s" : "" }}</div>
      <div class="db-matbar">
        <div
          v-for="m in MATS" v-show="summary.material[m.key] > 0" :key="m.key"
          class="db-matseg"
          :style="{ width: pct(summary.material[m.key], summary.material.n) + '%', background: m.color }"
        ></div>
      </div>
      <div class="db-branch-legend">
        <span v-for="m in MATS" :key="m.key" class="db-bl">
          <i :style="{ background: m.color }"></i>{{ m.label }} {{ pct(summary.material[m.key], summary.material.n) }}%
        </span>
      </div>
    </section>

    <section class="db-panel th-list">
      <div class="db-panel-h">jour par jour</div>
      <div
        v-for="d in history.days" :key="d.date"
        class="th-row" :class="{ 'is-canceled': d.canceled || notServed(d) }"
        role="button" tabindex="0"
        @click="selectedDate = d.date" @keydown.enter="selectedDate = d.date"
      >
        <span class="th-date">{{ fmtDay(d.date) }}</span>
        <span v-if="legOf(d)" class="th-times">{{ legOf(d).boardTime }}<span class="th-arrow"> → </span>{{ legOf(d).alightTime }}</span>
        <span v-else class="th-times">{{ d.departureTime }}<span class="th-arrow"> → </span>{{ d.arrivalTime }}</span>
        <span class="th-dmission" :class="{ 'is-other': d.mission !== summary.mission }">{{ d.mission }}</span>
        <span v-if="d.material" class="th-mat" :class="`is-${d.material.toLowerCase()}`">{{ d.material }}</span>
        <span v-else class="th-mat is-unknown">–</span>
        <span v-if="d.formation === 'um'" class="th-form is-um">UM</span>
        <span v-else-if="d.formation === 'us'" class="th-form">US</span>
        <span v-else class="th-form-spacer"></span>
        <span class="th-tags">
          <span v-if="d.canceled"                        class="th-badge is-canceled">Supprimé</span>
          <span v-if="notServed(d)"                       class="th-badge is-canceled">{{ d.route ? "Arrêt supprimé" : "Ne dessert pas" }}</span>
          <span v-if="!d.canceled && !notServed(d) && dayDelay(d) > 2" class="th-badge is-delayed">+{{ dayDelay(d) }} min</span>
          <span v-if="!d.canceled && d.modified"         class="th-badge is-modified">Modifié</span>
        </span>
      </div>
    </section>
  </template>

  <section v-else-if="history" class="db-panel th-empty">
    Aucune circulation du train n° {{ history.trainNumber }} sur les {{ period }} jours jusqu'au {{ fmtShort(date) }}.
    Les numéros changent souvent le week-end, pendant les travaux et au changement de service annuel.
  </section>
</template>

<style scoped>
.th-id { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 14px; margin-bottom: 16px; }
.th-mission { font-family: "IBM Plex Mono", monospace; font-size: 22px; font-weight: 700; letter-spacing: 0.08em; }
.th-num { font-family: "IBM Plex Mono", monospace; font-size: 12px; color: var(--faint); }
.th-route { font-size: 13px; color: var(--dim); }
.th-route b { color: var(--text); font-weight: 600; }
.th-terminus { font-size: 11px; color: var(--faint); margin-left: 6px; }
.th-warn { color: var(--c-delayed); }
.th-period { font-size: 11px; color: var(--faint); margin-left: auto; }

.th-list { margin-top: 16px; padding-bottom: 6px; }
.th-row {
  display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px;
  padding: 6px 4px; border-bottom: 1px solid var(--line); cursor: pointer;
}
.th-row:last-child { border-bottom: none; }
.th-row:hover, .th-row:focus-visible { background: var(--panel2); outline: none; }
.th-row.is-canceled { opacity: 0.5; }

.th-date  { font-family: "IBM Plex Mono", monospace; font-size: 12px; color: var(--text); min-width: 82px; }
.th-times { font-family: "IBM Plex Mono", monospace; font-size: 11px; color: var(--dim); min-width: 108px; }
.th-arrow { color: var(--faint); }
.th-dmission { font-family: "IBM Plex Mono", monospace; font-size: 11px; color: var(--faint); min-width: 40px; }
.th-dmission.is-other { color: var(--c-modified); font-weight: 600; }

.th-mat {
  font-family: "IBM Plex Mono", monospace; font-size: 10px; font-weight: 600;
  width: 46px; text-align: center; padding: 1px 0; border-radius: 3px; letter-spacing: 0.03em;
}
.th-mat.is-rerng   { background: var(--c-rerng); color: #fff; }
.th-mat.is-nat     { background: var(--c-nat);   color: #fff; }
.th-mat.is-mi2n    { background: var(--c-mi2n);  color: #fff; }
.th-mat.is-unknown { color: var(--faint); }

.th-form {
  font-family: "IBM Plex Mono", monospace; font-size: 10px; font-weight: 600;
  width: 28px; text-align: center; padding: 1px 0; border-radius: 3px;
  background: var(--panel2); color: var(--dim); border: 1px solid var(--line);
}
.th-form.is-um { background: var(--c-um); color: #fff; border-color: transparent; }
.th-form-spacer { width: 28px; }

.th-tags { display: flex; gap: 4px; }
.th-badge {
  font-family: "IBM Plex Mono", monospace; font-size: 10px; font-weight: 500;
  padding: 1px 6px; border-radius: 3px; color: #fff; white-space: nowrap;
}
.th-badge.is-canceled { background: var(--c-canceled); }
.th-badge.is-delayed  { background: var(--c-delayed); }
.th-badge.is-modified { background: var(--c-modified); }

.th-empty { font-size: 13px; color: var(--dim); line-height: 1.5; }

@media (max-width: 600px) {
  .th-period { margin-left: 0; width: 100%; }
  .th-date { min-width: 72px; }
}
</style>
