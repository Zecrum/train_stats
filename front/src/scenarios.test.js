import { describe, it, expect } from "vitest";
import {
  normalizeScenarios, activeScenario, selectScenario, createScenario, renameScenario,
  removeScenario, updateScenario, nextName, MAX_SCENARIOS, DEFAULT_SCENARIO_NAME,
} from "./scenarios.js";

const route = { from: "Rosny-Bois-Perrier", to: "Haussmann Saint-Lazare" };

describe("normalizeScenarios", () => {
  it("reprend l'ancien trajet et les anciens trains comme premier scénario", () => {
    const s = normalizeScenarios(null, { route, trains: ["847907", "847911"] });
    expect(s.list).toHaveLength(1);
    expect(activeScenario(s)).toMatchObject({ name: DEFAULT_SCENARIO_NAME, route, trains: ["847907", "847911"] });
  });

  it("nettoie un stockage corrompu", () => {
    const s = normalizeScenarios({
      active: "inconnu",
      list: [
        { id: "a", name: "  Boulot  ", route: { from: "X", to: "X" }, trains: ["1", "1", "bad id!", 3] },
        null,
        { id: "a", name: "doublon" },
        { id: "b", name: "x".repeat(50), trains: "pas un tableau" },
      ],
    });
    expect(s.list.map((x) => x.id)).toEqual(["a", "b"]);
    expect(s.list[0]).toEqual({ id: "a", name: "Boulot", route: null, trains: ["1"] });
    expect(s.list[1].name).toHaveLength(30);
    expect(s.list[1].trains).toEqual([]);
    expect(s.active).toBe("a"); // actif inconnu → premier
  });

  it("garde l'actif s'il existe", () => {
    const s = normalizeScenarios({ active: "b", list: [{ id: "a", name: "A" }, { id: "b", name: "B" }] });
    expect(activeScenario(s).name).toBe("B");
  });
});

describe("opérations", () => {
  const base = () => normalizeScenarios({ active: "a", list: [{ id: "a", name: "Boulot", route, trains: ["111"] }] });

  it("crée un scénario vide qui devient actif, avec un nom par défaut", () => {
    const s = createScenario(base(), "");
    expect(s.list).toHaveLength(2);
    expect(activeScenario(s)).toMatchObject({ name: "Scénario 2", route: null, trains: [] });
  });

  it("duplique un scénario (trajet + trains copiés, indépendants)", () => {
    const b = base();
    const s = createScenario(b, "Boulot bis", activeScenario(b));
    const copy = activeScenario(s);
    expect(copy).toMatchObject({ name: "Boulot bis", route, trains: ["111"] });
    expect(copy.id).not.toBe("a");
    const s2 = updateScenario(s, copy.id, { trains: ["222"] });
    expect(s2.list[0].trains).toEqual(["111"]); // l'original n'est pas touché
  });

  it("refuse au-delà de la limite", () => {
    let s = base();
    for (let i = 0; i < MAX_SCENARIOS + 3; i++) s = createScenario(s, `S${i}`);
    expect(s.list).toHaveLength(MAX_SCENARIOS);
  });

  it("renomme, sans accepter un nom vide", () => {
    expect(renameScenario(base(), "a", " Travail ").list[0].name).toBe("Travail");
    expect(renameScenario(base(), "a", "   ").list[0].name).toBe("Boulot");
  });

  it("supprime et réactive un autre scénario, mais jamais le dernier", () => {
    const s = createScenario(base(), "Week-end");
    const id = s.active;
    const after = removeScenario(s, id);
    expect(after.list.map((x) => x.name)).toEqual(["Boulot"]);
    expect(after.active).toBe("a");
    expect(removeScenario(after, "a")).toBe(after);
  });

  it("sélectionne seulement un scénario existant", () => {
    const s = createScenario(base(), "Week-end");
    expect(selectScenario(s, "a").active).toBe("a");
    expect(selectScenario(s, "nope")).toBe(s);
  });

  it("met à jour trajet et trains en les validant", () => {
    const s = updateScenario(base(), "a", { route: null, trains: ["999", "999", "x y"] });
    expect(s.list[0]).toMatchObject({ route: null, trains: ["999"] });
  });

  it("nextName saute les noms déjà pris", () => {
    const s = createScenario(createScenario(base(), ""), "");
    expect(s.list.map((x) => x.name)).toEqual(["Boulot", "Scénario 2", "Scénario 3"]);
    expect(nextName(s)).toBe("Scénario 4");
  });
});
