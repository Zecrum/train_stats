<script setup>
// Barre des scénarios de « Mes trains » : un onglet par sauvegarde { nom, trajet, trains },
// avec création (vide ou copie de l'actif), renommage et suppression.
import { ref, computed, nextTick } from "vue";
import { MAX_SCENARIOS, SCENARIO_NAME_MAX } from "../scenarios.js";

const props = defineProps({
  scenarios: Array,  // [{ id, name, route, trains }]
  activeId:  String,
});
// emit("scenario", action, ...args) — action : select | create | duplicate | rename | remove
const emit = defineEmits(["scenario"]);

const active = computed(() => props.scenarios.find((s) => s.id === props.activeId));
const full = computed(() => props.scenarios.length >= MAX_SCENARIOS);

// Saisie de nom en ligne : { mode: "create" | "duplicate" | "rename", value }
const editing = ref(null);
const inputEl = ref(null);
async function startEdit(mode) {
  const value = mode === "rename" ? active.value.name : mode === "duplicate" ? `${active.value.name} (copie)` : "";
  editing.value = { mode, value: value.slice(0, SCENARIO_NAME_MAX) };
  await nextTick();
  inputEl.value?.focus();
  inputEl.value?.select();
}
function confirmEdit() {
  if (!editing.value) return;
  const { mode, value } = editing.value;
  if (mode === "rename") emit("scenario", "rename", props.activeId, value);
  else emit("scenario", mode, value);
  editing.value = null;
}
function cancelEdit() { editing.value = null; }

function remove() {
  const s = active.value;
  const what = s.trains.length ? ` et ses ${s.trains.length} train${s.trains.length > 1 ? "s" : ""}` : "";
  if (window.confirm(`Supprimer le scénario « ${s.name} »${what} ?`)) emit("scenario", "remove", s.id);
}

function summary(s) {
  const n = `${s.trains.length} train${s.trains.length > 1 ? "s" : ""}`;
  return s.route ? `${s.route.from} ⇄ ${s.route.to} · ${n}` : n;
}
</script>

<template>
  <div class="sb">
    <div class="sb-tabs" role="tablist" aria-label="Scénarios">
      <button
        v-for="s in scenarios" :key="s.id"
        class="sb-tab" :class="{ 'is-active': s.id === activeId }"
        role="tab" :aria-selected="s.id === activeId" :title="summary(s)"
        @click="emit('scenario', 'select', s.id)"
      >
        {{ s.name }} <span class="sb-count">{{ s.trains.length }}</span>
      </button>
    </div>

    <form v-if="editing" class="sb-edit" @submit.prevent="confirmEdit">
      <input
        ref="inputEl" v-model="editing.value" class="sb-input" :maxlength="SCENARIO_NAME_MAX"
        :placeholder="editing.mode === 'rename' ? 'Nom du scénario' : 'Nom du nouveau scénario'"
        aria-label="Nom du scénario" @keydown.esc="cancelEdit"
      />
      <button class="sb-btn is-primary" type="submit">
        {{ editing.mode === "rename" ? "Renommer" : editing.mode === "duplicate" ? "Dupliquer" : "Créer" }}
      </button>
      <button class="sb-btn" type="button" @click="cancelEdit">Annuler</button>
    </form>
    <div v-else class="sb-actions">
      <button class="sb-btn" :disabled="full" :title="full ? `${MAX_SCENARIOS} scénarios au maximum` : 'Nouveau scénario vide'" @click="startEdit('create')">+ Nouveau</button>
      <button class="sb-btn" :disabled="full" title="Copier ce scénario (trajet et trains) pour tester une variante" @click="startEdit('duplicate')">Dupliquer</button>
      <button class="sb-btn" @click="startEdit('rename')">Renommer</button>
      <button class="sb-btn is-danger" :disabled="scenarios.length <= 1" @click="remove">Supprimer</button>
    </div>
  </div>
</template>

<style scoped>
.sb { display: flex; flex-direction: column; gap: 8px; }
.sb-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.sb-tab {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 13px; font-weight: 600; cursor: pointer;
  padding: 6px 12px; border-radius: 8px;
  background: var(--panel2); color: var(--dim); border: 1px solid var(--line2);
}
.sb-tab:hover { color: var(--text); }
.sb-tab.is-active { color: var(--text); border-color: var(--c-rerng); box-shadow: inset 0 -2px 0 var(--c-rerng); }
.sb-count {
  font-family: "IBM Plex Mono", monospace; font-size: 10px; font-weight: 600;
  padding: 1px 6px; border-radius: 8px; background: var(--line); color: var(--dim);
}
.sb-actions, .sb-edit { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.sb-input {
  width: 220px; max-width: 60vw; font-size: 13px;
  padding: 5px 10px; border-radius: 6px;
  border: 1px solid var(--line2); background: var(--panel2); color: var(--text);
}
.sb-input:focus { outline: 2px solid var(--c-rerng); outline-offset: -1px; }
.sb-btn {
  font-family: "IBM Plex Mono", monospace; font-size: 11px; cursor: pointer;
  padding: 4px 10px; border-radius: 6px;
  background: none; color: var(--dim); border: 1px solid var(--line2);
}
.sb-btn:hover:not(:disabled) { color: var(--text); background: var(--panel2); }
.sb-btn:disabled { opacity: 0.35; cursor: default; }
.sb-btn.is-primary { background: var(--c-rerng); color: #fff; border-color: transparent; }
.sb-btn.is-danger:hover:not(:disabled) { color: var(--c-canceled); border-color: var(--c-canceled); }
</style>
