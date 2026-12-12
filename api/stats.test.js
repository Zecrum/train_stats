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
  "/api/stats/trains-day?date=2026-11-28",
  "/api/stats/train-detail?trainNumber=847907&date=2026-11-28",
  "/api/stats/train-history?trainNumber=847907&days=30&end=2026-11-28",
  "/api/stats/train-successor?trainNumber=847907&end=2026-11-28",
];

test("train-history refuse un numéro de train invalide", async () => {
  const res = await request(app).get("/api/stats/train-history?trainNumber=1' OR '1");
  assert.equal(res.status, 400);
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
