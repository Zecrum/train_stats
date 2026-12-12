<script setup>
// Carte de chaleur : taux de retard (ou de suppression) par jour de semaine × heure de départ.
// Échelle séquentielle à une teinte (couleur du métrique), de « près de 0 » au taux maximal
// des cases fiables. Survol / focus d'une case → détail dans la ligne de lecture sous la grille.
import { computed, ref } from "vue";
import { buildHeatmap, HEAT_MIN_TRAINS } from "../utils.js";

const props = defineProps({ cells: Array });

const METRICS = [
  { id: "delayed",  label: "Retards",      color: "var(--c-delayed)",  noun: "en retard ≥ 3 min" },
  { id: "canceled", label: "Suppressions", color: "var(--c-canceled)", noun: "supprimés" },
];
const metric = ref("delayed");
const current = computed(() => METRICS.find((m) => m.id === metric.value));
const heat = computed(() => buildHeatmap(props.cells, metric.value));
const hovered = ref(null);

function fill(c) {
  if (!c.total) return "transparent";
  if (!c.reliable) return null; // hachures (classe CSS)
  const share = heat.value.max ? c.rate / heat.value.max : 0;
  return `color-mix(in srgb, ${current.value.color} ${Math.round(8 + 92 * share)}%, var(--panel2))`;
}

function hourLabel(h) { return `${h}h–${(h + 1) % 24}h`; }
function describe(row, c) {
  const base = `${row.label} ${hourLabel(c.hour)}`;
  if (!c.total) return `${base} · aucun train`;
  const n = `${c.total} train${c.total > 1 ? "s" : ""}`;
  if (!c.reliable) return `${base} · ${n} · trop peu de trains pour un taux fiable`;
  const pctD = Math.round((100 * c.delayed) / c.total);
  const pctC = Math.round((100 * c.canceled) / c.total);
  return `${base} · ${n} · ${pctD} % en retard · ${pctC} % supprimés`;
}
</script>

<template>
  <div class="hm">
    <div class="hm-bar">
      <span class="db-period">
        <button v-for="m in METRICS" :key="m.id" :class="{ 'is-active': metric === m.id }" @click="metric = m.id">{{ m.label }}</button>
      </span>
      <span class="hm-legend" v-if="heat.rows.length">
        <span>0 %</span>
        <i :style="{ background: `linear-gradient(90deg, color-mix(in srgb, ${current.color} 8%, var(--panel2)), ${current.color})` }"></i>
        <span>{{ heat.max }} %</span>
        <i class="hm-hatch hm-legend-hatch"></i><span>&lt; {{ HEAT_MIN_TRAINS }} trains</span>
      </span>
    </div>

    <p v-if="!heat.rows.length" class="hm-empty">Aucune donnée sur la période</p>
    <template v-else>
      <div class="hm-scroll">
        <div class="hm-grid" :style="{ gridTemplateColumns: `36px repeat(${heat.hours.length}, minmax(18px, 1fr))` }">
          <span></span>
          <span v-for="h in heat.hours" :key="'h' + h" class="hm-hour">{{ h % 2 === 0 ? h + "h" : "" }}</span>
          <template v-for="row in heat.rows" :key="row.dow">
            <span class="hm-day">{{ row.label }}</span>
            <span
              v-for="c in row.cells"
              :key="row.dow + '-' + c.hour"
              class="hm-cell"
              :class="{ 'hm-hatch': c.total && !c.reliable, 'is-empty': !c.total, 'is-hover': hovered?.c === c }"
              :style="fill(c) ? { background: fill(c) } : null"
              :tabindex="c.total ? 0 : -1"
              :aria-label="describe(row, c)"
              @pointerenter="hovered = { row, c }"
              @pointerleave="hovered = null"
              @focus="hovered = { row, c }"
              @blur="hovered = null"
            ></span>
          </template>
        </div>
      </div>
      <p class="hm-readout">
        <template v-if="hovered">{{ describe(hovered.row, hovered.c) }}</template>
        <template v-else>Survole une case : jour, heure de départ, nombre de trains, % {{ current.noun }}.</template>
      </p>
    </template>
  </div>
</template>

<style scoped>
.hm-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
.hm-legend { display: flex; align-items: center; gap: 6px; font-family: "IBM Plex Mono", monospace; font-size: 10px; color: var(--faint); }
.hm-legend i { display: inline-block; width: 90px; height: 8px; border-radius: 2px; }
.hm-legend .hm-legend-hatch { width: 12px; height: 12px; margin-left: 10px; }

.hm-scroll { overflow-x: auto; }
.hm-grid { display: grid; gap: 2px; min-width: 480px; }
.hm-hour { font-family: "IBM Plex Mono", monospace; font-size: 10px; color: var(--faint); text-align: left; white-space: nowrap; }
.hm-day  { font-family: "IBM Plex Mono", monospace; font-size: 11px; color: var(--dim); align-self: center; }
.hm-cell { height: 24px; border-radius: 3px; outline: none; cursor: default; }
.hm-cell.is-empty { background: transparent; }
.hm-cell.is-hover, .hm-cell:focus-visible { box-shadow: 0 0 0 2px var(--text); }
.hm-hatch { background: repeating-linear-gradient(45deg, var(--panel2) 0 3px, transparent 3px 6px); }

.hm-readout { font-family: "IBM Plex Mono", monospace; font-size: 11px; color: var(--dim); margin: 10px 0 0; min-height: 16px; }
.hm-empty { font-family: "IBM Plex Mono", monospace; color: var(--faint); padding: 24px; text-align: center; }
</style>
