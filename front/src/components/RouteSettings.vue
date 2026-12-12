<script setup>
// Réglage du trajet personnalisé de « Mes trains » : gare de montée + gare de descente.
// Le trajet vaut dans les deux sens (matin et soir) ; les stats sont alors calculées à ces gares.
import { ref, computed, watch } from "vue";

const props = defineProps({
  route:    Object, // v-model:route — { from, to } ou null
  stations: Array,  // noms de gares (null pendant le chargement)
});
const emit = defineEmits(["update:route"]);

const from = ref(props.route?.from ?? "");
const to   = ref(props.route?.to ?? "");
watch(() => props.route, (r) => { from.value = r?.from ?? ""; to.value = r?.to ?? ""; });

const known = computed(() => new Set(props.stations ?? []));
const fromOk = computed(() => known.value.has(from.value));
const toOk   = computed(() => known.value.has(to.value));
const sameStation = computed(() => fromOk.value && from.value === to.value);

// Applique le trajet dès que les deux gares sont valides et différentes.
function commit() {
  if (fromOk.value && toOk.value && !sameStation.value) {
    if (props.route?.from !== from.value || props.route?.to !== to.value) {
      emit("update:route", { from: from.value, to: to.value });
    }
  }
}
function swap() { [from.value, to.value] = [to.value, from.value]; commit(); }
function clear() { from.value = ""; to.value = ""; emit("update:route", null); }
</script>

<template>
  <div class="rs">
    <datalist id="rs-stations">
      <option v-for="s in stations ?? []" :key="s" :value="s" />
    </datalist>
    <label class="rs-field">
      <span class="rs-label">Je monte à</span>
      <input
        v-model="from" list="rs-stations" class="rs-input" :class="{ 'is-bad': from && !fromOk }"
        placeholder="ma gare" autocomplete="off" @change="commit"
      />
    </label>
    <button class="rs-swap" type="button" title="Inverser" aria-label="Inverser les gares" @click="swap">⇄</button>
    <label class="rs-field">
      <span class="rs-label">Je descends à</span>
      <input
        v-model="to" list="rs-stations" class="rs-input" :class="{ 'is-bad': to && !toOk }"
        placeholder="ma destination" autocomplete="off" @change="commit"
      />
    </label>
    <button v-if="route" class="rs-clear" type="button" @click="clear">Effacer</button>

    <p class="rs-hint">
      <template v-if="!stations">Chargement des gares…</template>
      <template v-else-if="sameStation">Choisis deux gares différentes.</template>
      <template v-else-if="(from && !fromOk) || (to && !toOk)">Choisis une gare dans la liste proposée.</template>
      <template v-else-if="route">
        Stats calculées à tes gares, dans les deux sens (aller le matin, retour le soir) : retard à ta gare de descente,
        et un train qui ne dessert pas l'une de tes gares compte comme supprimé.
      </template>
      <template v-else>Sans trajet, les stats sont celles du train de terminus à terminus.</template>
    </p>
  </div>
</template>

<style scoped>
.rs { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 10px; }
.rs-field { display: flex; flex-direction: column; gap: 3px; }
.rs-label { font-size: 10px; color: var(--dim); text-transform: uppercase; letter-spacing: .5px; }
.rs-input {
  width: 220px; max-width: 70vw;
  font-size: 13px; padding: 6px 10px; border-radius: 6px;
  border: 1px solid var(--line2); background: var(--panel2); color: var(--text);
}
.rs-input:focus { outline: 2px solid var(--c-rerng); outline-offset: -1px; }
.rs-input.is-bad { border-color: var(--c-delayed); }
.rs-swap, .rs-clear {
  font-family: "IBM Plex Mono", monospace; font-size: 12px; cursor: pointer;
  padding: 6px 10px; border-radius: 6px;
  background: var(--panel2); color: var(--dim); border: 1px solid var(--line2);
}
.rs-swap:hover, .rs-clear:hover { color: var(--text); background: var(--line); }
.rs-hint { width: 100%; font-size: 11px; color: var(--faint); margin: 2px 0 0; line-height: 1.5; }
</style>
