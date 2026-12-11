"use strict";
// La limite de tentatives de connexion admin doit s'appliquer par client (IP fournie par
// nginx dans X-Forwarded-For), et non globalement à toutes les requêtes relayées par le proxy.
const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { app } = require("./app");

const login = (ip) =>
  request(app).post("/api/admin/login").set("X-Forwarded-For", ip).send({ password: "mauvais" });

test("POST /api/admin/login : la limite de tentatives est propre à chaque IP cliente", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login("203.0.113.1")).status, 401);
  assert.equal((await login("203.0.113.1")).status, 429);
  assert.equal((await login("203.0.113.2")).status, 401);
});
