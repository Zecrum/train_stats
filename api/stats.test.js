"use strict";
// Vérifie sans base de données que chaque requête SQL des routes /api/stats reçoit
// autant de paramètres qu'elle contient de placeholders « ? ». Le pool MySQL est
// remplacé par un faux qui enregistre les appels.
const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const calls = [];
require.cache[require.resolve("./db")] = {
  exports: {
    query: async (sql, params = []) => {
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
];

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
