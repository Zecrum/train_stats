"use strict";
const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const statsRouter = require("./routes/stats");
const adminRouter = require("./routes/admin");

const VERSION = fs.readFileSync(path.join(__dirname, "..", "VERSION"), "utf-8").trim();

const app = express();

// En prod, nginx (aaPanel) relaie les requêtes depuis 127.0.0.1 : sans ce réglage, req.ip vaut
// 127.0.0.1 pour tout le monde et la limite de connexions admin devient globale.
// "loopback" ne fait confiance à X-Forwarded-For que si la requête vient de la machine elle-même
// (un accès direct au port de l'API ne peut donc pas usurper une IP). TRUST_PROXY permet
// d'ajuster (ex. un nombre de proxys si Cloudflare est ajouté devant nginx).
const trustProxy = process.env.TRUST_PROXY || "loopback";
app.set("trust proxy", /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);

const origins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((s) => s.trim())
  : [];
app.use(cors({ origin: origins.length ? origins : false }));
app.use(express.json());

app.use("/api/stats", statsRouter);
app.use("/api/admin", adminRouter);

app.get("/api/health", (_req, res) => res.json({ ok: true, version: VERSION }));

// Le détail de l'erreur (messages SQL, noms de tables…) reste dans les logs, jamais dans la réponse.
// Les erreurs client levées par Express (ex. JSON mal formé → 400) gardent leur code HTTP.
app.use((err, req, res, _next) => {
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(`${req.method} ${req.originalUrl}`, err);
  res.status(status).json({ error: status === 500 ? "internal_error" : "bad_request" });
});

module.exports = { app, VERSION };
