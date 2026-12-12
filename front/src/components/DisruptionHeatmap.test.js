import { describe, it, expect } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import DisruptionHeatmap from "./DisruptionHeatmap.vue";

const render = (cells) => renderToString(createSSRApp({ render: () => h(DisruptionHeatmap, { cells }) }));

describe("DisruptionHeatmap", () => {
  it("affiche une case par jour × heure, hachure les cases peu fournies", async () => {
    const html = await render([
      { dow: 2, hour: 7, total: 40, canceled: 2, delayed: 10 },
      { dow: 2, hour: 8, total: 3,  canceled: 0, delayed: 1 },
      { dow: 7, hour: 9, total: 20, canceled: 0, delayed: 2 },
    ]);
    expect(html.match(/class="[^"]*\bhm-cell\b/g)).toHaveLength(6); // 2 jours × 3 heures (7h → 9h)
    expect(html).toContain("lun. 7h–8h · 40 trains · 25 % en retard · 5 % supprimés");
    expect(html).toContain("trop peu de trains pour un taux fiable");
    expect(html).toMatch(/class="(?=[^"]*\bhm-hatch\b)(?=[^"]*\bhm-cell\b)/);
    expect(html).toContain("25 %"); // maximum de l'échelle
  });

  it("sans données : message, pas de grille", async () => {
    const html = await render([]);
    expect(html).toContain("Aucune donnée sur la période");
    expect(html).not.toContain("hm-grid");
  });
});
