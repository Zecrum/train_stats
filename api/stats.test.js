"use strict";
// Vérifie sans base de données que chaque requête SQL des routes /api/stats reçoit
// autant de paramètres qu'elle contient de placeholders « ? ». Le pool MySQL est
// remplacé par un faux qui enregistre les appels.
const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const calls = [];
let failWith = null; // si défini, la prochaine requête SQL échoue avec cette erreur
require.cache[require.resolve("./db")] = {
  exports: {
    query: async (sql, params = []) => {
      if (failWith) { const e = failWith; failWith = null; throw e; }
      calls.push({ sql, params });
      return [[{}]];
    },
  },
};
const { app } = require("./app");

const ROUTES = [
  "/api/stats/daily?date=2026-11-28",
  "/api/stats/hourly?date=2026-11-28",
  "/api/stats/hourly?date=2026-11-28&branch=Tournan",
  "/api/stats/hourly-disruptions?date=2026-11-28",
  "/api/stats/evolution?days=30&end=2026-11-28",
  "/api/stats/disruptions?days=30&end=2026-11-28",
  "/api/stats/evolution?days=30&end=2026-11-28&dayType=weekday",
  "/api/stats/disruptions?days=30&end=2026-11-28&dayType=weekend",
  "/api/stats/trains-day?date=2026-11-28",
  "/api/stats/train-detail?trainNumber=847907&date=2026-11-28",
  "/api/stats/my-trains?trainNumbers=847907,847911&days=30&end=2026-11-28",
  "/api/stats/my-trains?trainNumbers=847907&days=30&end=2026-11-28&from=Rosny-Bois-Perrier&to=Haussmann%20Saint-Lazare",
  "/api/stats/stations",
  "/api/stats/route-trains?from=Rosny-Bois-Perrier&to=Haussmann%20Saint-Lazare&end=2026-12-15",
];

test("route-trains exige deux gares différentes", async () => {
  for (const q of ["from=Rosny", "to=Rosny", "from=Rosny&to=Rosny", `from=${"x".repeat(101)}&to=Rosny`]) {
    const res = await request(app).get(`/api/stats/route-trains?${q}`);
    assert.equal(res.status, 400, q);
  }
});

test("my-trains avec trajet : renvoie le trajet et un champ route par jour", async () => {
  const res = await request(app).get(
    "/api/stats/my-trains?trainNumbers=847907&from=Rosny-Bois-Perrier&to=Haussmann%20Saint-Lazare"
  );
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.route, { from: "Rosny-Bois-Perrier", to: "Haussmann Saint-Lazare" });
});

test("my-trains refuse un numéro invalide, une liste vide ou plus de 15 numéros", async () => {
  const many = Array.from({ length: 16 }, (_, i) => 100000 + i).join(",");
  for (const q of ["trainNumbers=1' OR '1", "trainNumbers=", `trainNumbers=${many}`]) {
    const res = await request(app).get(`/api/stats/my-trains?${q}`);
    assert.equal(res.status, 400, q);
  }
});

test("my-trains renvoie une entrée par numéro, doublons fusionnés", async () => {
  const res = await request(app).get("/api/stats/my-trains?trainNumbers=847907,847911,847907");
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body.trains), ["847907", "847911"]);
  for (const t of Object.values(res.body.trains)) {
    assert.ok(Array.isArray(t.days));
    assert.ok(Array.isArray(t.successor.candidates));
  }
});

test("disruptions?dayType=weekday : filtre appliqué à chaque requête de la vue", async () => {
  calls.length = 0;
  const res = await request(app).get("/api/stats/disruptions?days=30&end=2026-12-10&dayType=weekday");
  assert.equal(res.status, 200);
  assert.ok(calls.length >= 6);
  for (const { sql } of calls) {
    assert.ok(sql.includes("DAYOFWEEK(t.date) BETWEEN 2 AND 6 AND t.date NOT IN ('2026-11-11')"), sql);
  }
});

test("disruptions : gares classées en taux (seuil > 2 min, gares peu desservies écartées) + carte de chaleur", async () => {
  calls.length = 0;
  const res = await request(app).get("/api/stats/disruptions?days=30&end=2026-12-10");
  assert.equal(res.status, 200);
  const stations = calls.find((c) => c.sql.includes("max_passages"));
  assert.ok(stations, "requête gares");
  assert.match(stations.sql, /\/ 60\) > 2/);
  assert.match(stations.sql, /ORDER BY delayed_stops \/ passages DESC/);
  assert.ok(calls.some((c) => /GROUP BY dow, hour/.test(c.sql)), "requête carte de chaleur");
  assert.ok(Array.isArray(res.body.heatmap));
});

for (const url of ROUTES) {
  test(`${url} : placeholders et paramètres concordent`, async () => {
    calls.length = 0;
    const res = await request(app).get(url);
    assert.equal(res.status, 200);
    assert.ok(calls.length > 0);
    for (const { sql, params } of calls) {
      const placeholders = (sql.match(/\?/g) || []).length;
      assert.equal(params.length, placeholders, sql);
      // EFF_DELAY / IS_DELAYED lisent sd.max_delay : la jointure stopDelayJoin doit être présente.
      if (sql.includes("sd.max_delay")) assert.match(sql, /\) sd ON /, sql);
    }
  });
}

test("une erreur SQL renvoie 500 sans exposer son message", async (t) => {
  t.mock.method(console, "error", () => {}); // évite le bruit dans la sortie des tests
  failWith = new Error("Unknown column 'secret_col' in 'field list'");
  const res = await request(app).get("/api/stats/daily?date=2026-11-28");
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { error: "internal_error" });
});

test("un JSON mal formé renvoie 400, pas 500", async () => {
  const res = await request(app)
    .post("/api/admin/login")
    .set("Content-Type", "application/json")
    .send("{pas du json");
  assert.equal(res.status, 400);
  assert.deepEqual(res.body, { error: "bad_request" });
});
