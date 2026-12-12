"use strict";
const express = require("express");
const pool = require("../db");
const { routeLeg } = require("../routeLeg");
const { parseDayType, dayTypeWhere } = require("../dayType");

const router = express.Router();

// Source unique pour les branches — BRANCH_CASE, KNOWN_MISSIONS, BRANCH_MISSIONS et BRANCHES en sont dérivés.
// outbound = missions partant de Paris (Haussmann) vers le terminus de branche.
// TAPA/TOPU/PAVU, COPI/CIPI/POCI, VOPE/POVE = trains détournés via Paris Est pendant travaux.
// TAVA/TUVA/HAVA/HUVA, COHI/HOCI, VONE/NOVE = trains au départ de Haussmann/Magenta pendant travaux.
// TONU/NOTU, TINC/NATI = trains Tournan détournés via Villiers/Magenta pendant travaux.
// DONY/NODY = circulation Villiers détournée via Magenta/Nanterre (même relation que NOMY/MONY).
// CINY (Haussmann → Chelles), TANE/TONE (Magenta → Tournan), VINY (→ Villiers) = travaux fin nov. 2026.
// Service annuel 2027 (13/12/2026) : NATU → NETU, TANU → TENU, TYNU = vers Tournan avec arrêt à Pantin
// (pointe du soir). NATU/TANU restent pour l'historique.
const BRANCH_DEF = [
  { key: "Chelles",  label: "Chelles–Gournay",   short: "Chelles",  outbound: ["CONY","COPI","CIPI","COHI","CINY"], missions: ["NOCY","CONY","COPI","CIPI","POCI","COHI","HOCI","CINY"]       },
  { key: "Tournan",  label: "Tournan",            short: "Tournan",  outbound: ["TANU","TINU","TAPA","TOPU","TAVA","TUVA","TONU","TINC","TANE","TONE","TENU","TYNU"], missions: ["NATU","NUTU","TANU","TINU","TAPA","TOPU","PAVU","TAVA","TUVA","HAVA","HUVA","TONU","NOTU","TINC","NATI","TANE","TONE","NETU","TENU","TYNU"] },
  { key: "Villiers", label: "Villiers-sur-Marne", short: "Villiers", outbound: ["VONY","VOPE","VONE","VOPI","DONY","VINY"],   missions: ["NOVY","VONY","VOPE","POVE","VONE","NOVE","NOPI","VOPI","DONY","NODY","VINY"]       },
  { key: "Central",  label: "Tronçon central",    short: "Central",  outbound: ["MONY"],                            missions: ["NOMY","MONY"]                                                 },
];
// Table mission → { direction: 'outbound'|'inbound', branchShort }
const MISSION_DIR = {};
for (const b of BRANCH_DEF) {
  const out = new Set(b.outbound);
  for (const m of b.missions) {
    MISSION_DIR[m] = { direction: out.has(m) ? "outbound" : "inbound", branchShort: b.short };
  }
}
function mIn(ms) { return `mission IN (${ms.map(m => `'${m}'`).join(",")})`; }
const BRANCHES        = Object.fromEntries(BRANCH_DEF.map(b => [b.key, { label: b.label, missions: b.missions.join(" · ") }]));
const BRANCH_CASE     = `CASE ${BRANCH_DEF.map(b => `WHEN ${mIn(b.missions)} THEN '${b.key}'`).join(" ")} END`;
const KNOWN_MISSIONS  = mIn(BRANCH_DEF.flatMap(b => b.missions));
const BRANCH_MISSIONS = Object.fromEntries(BRANCH_DEF.map(b => [b.key, mIn(b.missions)]));

// Retard effectif d'un train : delayMinutes (SNCF) s'il est > 0, sinon le pire retard
// observé aux arrêts (sd.max_delay — nécessite stopDelayJoin dans la requête).
const EFF_DELAY = "COALESCE(NULLIF(GREATEST(td.delayMinutes, 0), 0), sd.max_delay)";
// Définition unique d'un « train en retard » (non supprimé, > 2 min) — à utiliser partout.
const IS_DELAYED = `td.isDelayed = 1 AND td.canceled = 0 AND ${EFF_DELAY} > 2`;

// LEFT JOIN « sd » : pire retard observé aux arrêts, par train. `where` porte sur train_stops et
// doit restreindre au jour/à la période demandés — sinon MySQL agrège tout l'historique à chaque appel.
// Ses placeholders précèdent ceux du WHERE principal dans le tableau de paramètres.
function stopDelayJoin(where) {
  return `LEFT JOIN (
           SELECT trainNumber, date,
                  MAX(CASE WHEN TIME_TO_SEC(realTime) > TIME_TO_SEC(scheduledTime)
                           THEN ROUND((TIME_TO_SEC(realTime) - TIME_TO_SEC(scheduledTime)) / 60)
                           ELSE NULL END) AS max_delay
             FROM train_stops
            WHERE realTime IS NOT NULL AND isDelayed = 1 AND ${where}
            GROUP BY trainNumber, date
         ) sd ON sd.trainNumber = t.trainNumber AND sd.date = t.date`;
}
// Classement des gares : seuil minimal de passages, en part de la gare la plus desservie.
const STATION_MIN_SHARE = 0.1;

const ON_DAY   = "date = ?";                              // params : [date]
const IN_RANGE = "date BETWEEN (? - INTERVAL ? DAY) AND ?"; // params : [end, days - 1, end]

// train_sets.rollingStock = ENUM('RERNG','MI2N','NAT') — valeurs déjà normalisées.
const MAT_KEY = { RERNG: "RERNG", NAT: "NAT", MI2N: "MI2N" };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function parseDate(d) { return DATE_RE.test(d) ? d : today(); }

function today() { return new Date().toLocaleDateString("en-CA"); }
function emptyMat()  { return { RERNG: 0, NAT: 0, MI2N: 0 }; }
function emptyCoup() { return { um: 0, us: 0 }; }

/* -------------------------------------------------------------------------- */
/* GET /api/stats/daily?date=YYYY-MM-DD                                        */
/* -------------------------------------------------------------------------- */
router.get("/daily", async (req, res, next) => {
  try {
    const date = parseDate(req.query.date);

    // "unknownCanceled" : équipement non récupéré mais train supprimé — rien d'anormal,
    // il n'y a simplement pas de composition à aller chercher pour un train qui n'a pas circulé.
    const [[totals]] = await pool.query(
      `SELECT COUNT(*)                                                          AS total,
              SUM(t.equipmentStatus = 'ok')                                    AS resolved,
              SUM(t.equipmentStatus = 'unknown')                               AS unknown,
              SUM(t.equipmentStatus = 'unknown' AND IFNULL(td.canceled,0) = 1) AS unknownCanceled,
              SUM(t.equipmentStatus = 'pending')                               AS pending,
              SUM(t.detailStatus = 'ok')                                       AS detailResolved,
              SUM(t.detailStatus = 'unknown')                                  AS detailUnknown,
              SUM(t.detailStatus = 'pending')                                  AS detailPending
         FROM trains t
         LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
        WHERE t.date = ?`,
      [date]
    );

    // Matériel : on joint train_sets (position = 1 = rame de tête) pour obtenir rollingStock.
    // Exclut les trains supprimés (td.canceled) — un train annulé n'a pas réellement circulé.
    const [matRows] = await pool.query(
      `SELECT ts.rollingStock AS materiel, COUNT(*) AS n
         FROM trains t
         JOIN train_sets ts USING (trainNumber, date)
         LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
        WHERE t.date = ? AND t.equipmentStatus = 'ok' AND ts.position = 1
          AND IFNULL(td.canceled, 0) = 0
        GROUP BY materiel`,
      [date]
    );

    // Couplage : la colonne formation (US/UM) est sur la table trains.
    const [coupRows] = await pool.query(
      `SELECT LOWER(t.formation) AS couplage, COUNT(*) AS n
         FROM trains t
         LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
        WHERE t.date = ? AND t.equipmentStatus = 'ok'
          AND IFNULL(td.canceled, 0) = 0
        GROUP BY couplage`,
      [date]
    );

    // Une seule requête branche — GROUP BY 1 (positionnel) évite les ambiguïtés
    // d'alias dans GROUP BY selon la version MySQL/MariaDB.
    const [brRows] = await pool.query(
      `SELECT ${BRANCH_CASE}            AS branche,
              COUNT(*)                  AS total,
              SUM(ts.rollingStock = 'RERNG') AS n_rerng,
              SUM(ts.rollingStock = 'NAT')   AS n_nat,
              SUM(ts.rollingStock = 'MI2N')  AS n_mi2n,
              SUM(t.formation = 'UM')        AS n_um
         FROM trains t
         JOIN train_sets ts USING (trainNumber, date)
         LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
        WHERE t.date = ? AND t.equipmentStatus = 'ok' AND ts.position = 1 AND ${KNOWN_MISSIONS}
          AND IFNULL(td.canceled, 0) = 0
        GROUP BY 1`,
      [date]
    );

    // Perturbations — source SNCF Connect/Voyageurs (detailStatus = 'ok').
    // "n_delayed" évite le mot réservé DELAYED en MariaDB.
    const [[disruptRow]] = await pool.query(
      `SELECT COUNT(*)                                                 AS detail_total,
              SUM(td.canceled)                                        AS canceled,
              SUM(${IS_DELAYED}) AS n_delayed,
              SUM(td.courseModified = 1 AND td.canceled = 0)         AS n_modified
         FROM trains t
         JOIN train_details td USING (trainNumber, date)
         ${stopDelayJoin(ON_DAY)}
        WHERE t.date = ? AND t.detailStatus = 'ok'`,
      [date, date]
    );

    // Retard médian (plutôt que moyen) : robuste aux incidents isolés qui faussent
    // une moyenne (ex. un train à +90 min ne doit pas donner l'impression que
    // "les trains retardés perdent ~20 min en moyenne").
    // Médiane portable (MySQL 8 / MariaDB) via ROW_NUMBER()+COUNT() OVER() — la
    // fonction agrégée MEDIAN() n'existe que sur MariaDB et n'est pas disponible ici.
    const [medianRows] = await pool.query(
      `SELECT AVG(eff_delay) AS median_delay
         FROM (
           SELECT eff_delay,
                  ROW_NUMBER() OVER (ORDER BY eff_delay) AS rn,
                  COUNT(*)     OVER ()                   AS cnt
             FROM (
               SELECT ${EFF_DELAY} AS eff_delay
                 FROM trains t
                 JOIN train_details td USING (trainNumber, date)
                 ${stopDelayJoin(ON_DAY)}
                WHERE t.date = ? AND t.detailStatus = 'ok'
                  AND td.isDelayed = 1 AND td.canceled = 0
             ) base
            WHERE eff_delay > 2
         ) ranked
        WHERE rn IN (FLOOR((cnt + 1) / 2), FLOOR((cnt + 2) / 2))`,
      [date, date]
    );
    const medianDelay = medianRows[0]?.median_delay ?? null;

    // Mêmes perturbations, ventilées par branche.
    const [brDisruptRows] = await pool.query(
      `SELECT ${BRANCH_CASE}                                            AS branche,
              SUM(td.canceled)                                        AS canceled,
              SUM(${IS_DELAYED}) AS n_delayed,
              SUM(td.courseModified = 1 AND td.canceled = 0)         AS n_modified
         FROM trains t
         JOIN train_details td USING (trainNumber, date)
         ${stopDelayJoin(ON_DAY)}
        WHERE t.date = ? AND t.detailStatus = 'ok' AND ${KNOWN_MISSIONS}
        GROUP BY 1`,
      [date, date]
    );

    const material = emptyMat();
    matRows.forEach((r) => { if (MAT_KEY[r.materiel]) material[MAT_KEY[r.materiel]] += Number(r.n); });

    const coupling = emptyCoup();
    coupRows.forEach((r) => { coupling[r.couplage] = Number(r.n); });

    const branches = {};
    for (const key of Object.keys(BRANCHES)) {
      branches[key] = {
        label: BRANCHES[key].label, missions: BRANCHES[key].missions, total: 0,
        material: emptyMat(), coupling: emptyCoup(),
        canceled: 0, delayed: 0, modified: 0,
      };
    }
    brRows.forEach((r) => {
      const b = branches[r.branche];
      if (!b) return;
      const total = Number(r.total);
      const um    = Number(r.n_um) || 0;
      b.total          = total;
      b.material.RERNG = Number(r.n_rerng) || 0;
      b.material.NAT   = Number(r.n_nat)   || 0;
      b.material.MI2N  = Number(r.n_mi2n)  || 0;
      b.coupling.um    = um;
      b.coupling.us    = total - um;
    });
    brDisruptRows.forEach((r) => {
      const b = branches[r.branche];
      if (!b) return;
      b.canceled = Number(r.canceled)   || 0;
      b.delayed  = Number(r.n_delayed)  || 0;
      b.modified = Number(r.n_modified) || 0;
    });

    const resolved  = Number(totals.resolved) || 0;
    const unknown   = Number(totals.unknown)  || 0;
    const pending   = Number(totals.pending)  || 0;
    const collected = resolved + unknown;

    res.set("Cache-Control", cacheFor(date));
    res.json({
      date,
      total: Number(totals.total) || 0,
      collected,
      resolved,
      unknown,
      pending,
      material,
      coupling,
      branches,
      disruptions: {
        detail_total:    Number(disruptRow.detail_total) || 0,
        canceled:        Number(disruptRow.canceled)     || 0,
        delayed:         Number(disruptRow.n_delayed)    || 0,
        modified:        Number(disruptRow.n_modified)   || 0,
        median_delay:    medianDelay != null ? Number(medianDelay) : null,
        detail_resolved:    Number(totals.detailResolved) || 0,
        detail_unknown:     Number(totals.detailUnknown)  || 0,
        detail_pending:     Number(totals.detailPending)  || 0,
        equipment_unknown:          unknown,
        equipment_unknown_canceled: Number(totals.unknownCanceled) || 0,
        equipment_pending:          pending,
      },
    });
  } catch (e) { next(e); }
});

/* -------------------------------------------------------------------------- */
/* GET /api/stats/hourly?date=YYYY-MM-DD                                       */
/* -------------------------------------------------------------------------- */
router.get("/hourly", async (req, res, next) => {
  try {
    const date = parseDate(req.query.date);
    const branchFilter = BRANCH_MISSIONS[req.query.branch] ? `AND ${BRANCH_MISSIONS[req.query.branch]}` : "";
    // 96 tranches de 15 min (slot 0 = 0h00, slot 95 = 23h45).
    // Un train est compté dans le slot S s'il est EN CIRCULATION à ce moment.
    // Cas passant minuit : arrivalTime < departureTime → en service jusqu'au slot 95.
    const [rows] = await pool.query(
      `SELECT s.slot, ts.rollingStock AS materiel, COUNT(*) AS total
         FROM (
           SELECT a.n * 16 + b.n AS slot
           FROM (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2
                 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5) AS a
           CROSS JOIN (
             SELECT 0 AS n UNION ALL SELECT 1  UNION ALL SELECT 2  UNION ALL SELECT 3
             UNION ALL SELECT 4  UNION ALL SELECT 5  UNION ALL SELECT 6  UNION ALL SELECT 7
             UNION ALL SELECT 8  UNION ALL SELECT 9  UNION ALL SELECT 10 UNION ALL SELECT 11
             UNION ALL SELECT 12 UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15
           ) AS b
         ) AS s
         JOIN trains t ON (
           (TIME(t.arrivalTime) >= TIME(t.departureTime)
            AND FLOOR((HOUR(t.departureTime) * 60 + MINUTE(t.departureTime)) / 15) <= s.slot
            AND FLOOR((HOUR(t.arrivalTime)   * 60 + MINUTE(t.arrivalTime))   / 15) >= s.slot)
           OR
           (TIME(t.arrivalTime) < TIME(t.departureTime)
            AND FLOOR((HOUR(t.departureTime) * 60 + MINUTE(t.departureTime)) / 15) <= s.slot)
         )
         JOIN train_sets ts ON ts.trainNumber = t.trainNumber AND ts.date = t.date AND ts.position = 1
         LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
        WHERE t.date = ? AND t.equipmentStatus = 'ok' ${branchFilter}
          AND IFNULL(td.canceled, 0) = 0  -- comme /daily et /evolution : un train supprimé n'a pas circulé
        GROUP BY s.slot, materiel
        ORDER BY s.slot`,
      [date]
    );
    res.set("Cache-Control", cacheFor(date));
    res.json(rows.map((r) => ({ slot: Number(r.slot), materiel: r.materiel, total: Number(r.total) })));
  } catch (e) { next(e); }
});

/* -------------------------------------------------------------------------- */
/* GET /api/stats/hourly-disruptions?date=YYYY-MM-DD                          */
/* -------------------------------------------------------------------------- */
router.get("/hourly-disruptions", async (req, res, next) => {
  try {
    const date = parseDate(req.query.date);
    const [rows] = await pool.query(
      `SELECT FLOOR((HOUR(t.departureTime) * 60 + MINUTE(t.departureTime)) / 15) AS slot,
              SUM(td.canceled)                                                    AS n_canceled,
              SUM(${IS_DELAYED})  AS n_delayed,
              SUM(CASE WHEN td.isDelayed = 1 AND td.canceled = 0
                       THEN NULLIF(${EFF_DELAY}, 0)
                       ELSE 0 END)                                               AS total_delay
         FROM trains t
         JOIN train_details td USING (trainNumber, date)
         ${stopDelayJoin(ON_DAY)}
        WHERE t.date = ? AND t.detailStatus = 'ok'
        GROUP BY slot
        ORDER BY slot`,
      [date, date]
    );
    res.set("Cache-Control", cacheFor(date));
    res.json(rows.map((r) => ({
      slot:        Number(r.slot),
      n_canceled:  Number(r.n_canceled)  || 0,
      n_delayed:   Number(r.n_delayed)   || 0,
      total_delay: Number(r.total_delay) || 0,
    })));
  } catch (e) { next(e); }
});

/* -------------------------------------------------------------------------- */
/* GET /api/stats/evolution?days=30&end=YYYY-MM-DD&dayType=all|weekday|weekend */
/* -------------------------------------------------------------------------- */
router.get("/evolution", async (req, res, next) => {
  try {
    const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
    const end  = parseDate(req.query.end);
    const dayFilter = dayTypeWhere(parseDayType(req.query.dayType), end, days);
    const [rows] = await pool.query(
      `SELECT t.date,
              ROUND(100 * SUM(ts.rollingStock = 'RERNG') / COUNT(*)) AS pctRERNG,
              ROUND(100 * SUM(ts.rollingStock = 'NAT')   / COUNT(*)) AS pctNAT,
              ROUND(100 * SUM(ts.rollingStock = 'MI2N')  / COUNT(*)) AS pctMI2N,
              ROUND(100 * SUM(t.formation = 'UM')        / COUNT(*)) AS pctCoupled,
              COUNT(*) AS total
         FROM trains t
         JOIN train_sets ts ON ts.trainNumber = t.trainNumber AND ts.date = t.date AND ts.position = 1
         LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
        WHERE t.date BETWEEN (? - INTERVAL ? DAY) AND ?
          AND ${dayFilter}
          AND t.equipmentStatus = 'ok'
          AND IFNULL(td.canceled, 0) = 0
        GROUP BY t.date
        ORDER BY t.date`,
      [end, days - 1, end]
    );
    res.json(rows.map((r) => ({
      date:       r.date,
      pctRERNG:   Number(r.pctRERNG),
      pctNAT:     Number(r.pctNAT),
      pctMI2N:    Number(r.pctMI2N),
      pctCoupled: Number(r.pctCoupled),
      total:      Number(r.total),
    })));
  } catch (e) { next(e); }
});

/* -------------------------------------------------------------------------- */
/* GET /api/stats/disruptions?days=30&end=YYYY-MM-DD&dayType=all|weekday|weekend */
/* -------------------------------------------------------------------------- */
router.get("/disruptions", async (req, res, next) => {
  try {
    const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
    const end  = parseDate(req.query.end);
    // Semaine / week-end & fériés : appliqué à toutes les requêtes de la vue.
    const dayFilter = dayTypeWhere(parseDayType(req.query.dayType), end, days);

    const [evoRows] = await pool.query(
      `SELECT t.date,
              COUNT(*)                                                 AS total,
              SUM(td.canceled)                                        AS canceled,
              SUM(${IS_DELAYED}) AS n_delayed,
              SUM(td.courseModified = 1 AND td.canceled = 0)         AS n_modified
         FROM trains t
         JOIN train_details td USING (trainNumber, date)
         ${stopDelayJoin(IN_RANGE)}
        WHERE t.date BETWEEN (? - INTERVAL ? DAY) AND ?
          AND ${dayFilter}
          AND t.detailStatus = 'ok'
        GROUP BY t.date
        ORDER BY t.date`,
      [end, days - 1, end, end, days - 1, end]
    );

    // Retard médian par jour (plutôt que moyen — cf. /daily, robuste aux incidents isolés).
    // Médiane portable (MySQL 8 / MariaDB) via ROW_NUMBER()+COUNT() OVER(), partitionnés par date.
    const [medianRows] = await pool.query(
      `SELECT date, AVG(eff_delay) AS median_delay
         FROM (
           SELECT date, eff_delay,
                  ROW_NUMBER() OVER (PARTITION BY date ORDER BY eff_delay) AS rn,
                  COUNT(*)     OVER (PARTITION BY date)                   AS cnt
             FROM (
               SELECT t.date,
                      ${EFF_DELAY} AS eff_delay
                 FROM trains t
                 JOIN train_details td USING (trainNumber, date)
                 ${stopDelayJoin(IN_RANGE)}
                WHERE t.date BETWEEN (? - INTERVAL ? DAY) AND ?
                  AND ${dayFilter}
                  AND t.detailStatus = 'ok'
                  AND td.isDelayed = 1 AND td.canceled = 0
             ) base
            WHERE eff_delay > 2
         ) ranked
        WHERE rn IN (FLOOR((cnt + 1) / 2), FLOOR((cnt + 2) / 2))
        GROUP BY date`,
      [end, days - 1, end, end, days - 1, end]
    );
    const medianByDate = new Map(medianRows.map((r) => [String(r.date), Number(r.median_delay)]));

    const [[distrib]] = await pool.query(
      `SELECT SUM(eff_delay BETWEEN 3  AND 5)  AS d3_5,
              SUM(eff_delay BETWEEN 6  AND 10) AS d6_10,
              SUM(eff_delay BETWEEN 11 AND 20) AS d11_20,
              SUM(eff_delay > 20)              AS d20plus
         FROM (
           SELECT ${EFF_DELAY} AS eff_delay
             FROM trains t
             JOIN train_details td USING (trainNumber, date)
             ${stopDelayJoin(IN_RANGE)}
            WHERE t.date BETWEEN (? - INTERVAL ? DAY) AND ?
              AND ${dayFilter}
              AND t.detailStatus = 'ok'
              AND td.isDelayed = 1 AND td.canceled = 0
         ) sub
         WHERE eff_delay IS NOT NULL AND eff_delay > 0`,
      [end, days - 1, end, end, days - 1, end]
    );

    // Gares les plus touchées, en taux : part des passages (arrêts desservis de trains non
    // supprimés) avec plus de 2 min de retard — même seuil que IS_DELAYED. Le collecteur marque
    // isDelayed dès 1 min, d'où le calcul du retard ici. Les gares peu desservies (moins de
    // STATION_MIN_SHARE des passages de la gare la plus fréquentée) sont écartées : 2 trains
    // sur 2 en retard ne font pas un classement.
    const [stationRows] = await pool.query(
      `SELECT station, passages, delayed_stops
         FROM (
           SELECT stops.station,
                  COUNT(*) AS passages,
                  SUM(stops.isDelayed = 1 AND stops.realTime IS NOT NULL
                      AND ROUND((TIME_TO_SEC(stops.realTime) - TIME_TO_SEC(stops.scheduledTime)) / 60) > 2
                  ) AS delayed_stops,
                  MAX(COUNT(*)) OVER () AS max_passages
             FROM trains t
             JOIN train_details td   USING (trainNumber, date)
             JOIN train_stops   stops USING (trainNumber, date)
            WHERE t.date BETWEEN (? - INTERVAL ? DAY) AND ?
              AND ${dayFilter}
              AND t.detailStatus = 'ok'
              AND td.canceled = 0
              AND stops.isDeleted = 0
              AND stops.station IS NOT NULL
            GROUP BY stops.station
         ) s
        WHERE passages >= ${STATION_MIN_SHARE} * max_passages
          AND delayed_stops > 0
        ORDER BY delayed_stops / passages DESC, passages DESC
        LIMIT 8`,
      [end, days - 1, end]
    );

    const [[dowRows], [branchDisruptRows], [heatRows]] = await Promise.all([
      pool.query(
        `SELECT DAYOFWEEK(t.date) AS dow,
                COUNT(*) AS total,
                SUM(td.canceled) AS canceled,
                SUM(${IS_DELAYED}) AS n_delayed
           FROM trains t
           JOIN train_details td USING (trainNumber, date)
           ${stopDelayJoin(IN_RANGE)}
          WHERE t.date BETWEEN (? - INTERVAL ? DAY) AND ?
            AND ${dayFilter}
            AND t.detailStatus = 'ok'
          GROUP BY dow ORDER BY dow`,
        [end, days - 1, end, end, days - 1, end]
      ),
      pool.query(
        `SELECT ${BRANCH_CASE} AS branche,
                COUNT(*) AS total,
                SUM(td.canceled) AS canceled,
                SUM(${IS_DELAYED}) AS n_delayed
           FROM trains t
           JOIN train_details td USING (trainNumber, date)
           ${stopDelayJoin(IN_RANGE)}
          WHERE t.date BETWEEN (? - INTERVAL ? DAY) AND ?
            AND ${dayFilter}
            AND t.detailStatus = 'ok' AND ${KNOWN_MISSIONS}
          GROUP BY branche`,
        [end, days - 1, end, end, days - 1, end]
      ),
      // Carte de chaleur jour de semaine × heure de départ.
      pool.query(
        `SELECT DAYOFWEEK(t.date)      AS dow,
                HOUR(t.departureTime)  AS hour,
                COUNT(*)               AS total,
                SUM(td.canceled)       AS canceled,
                SUM(${IS_DELAYED})     AS n_delayed
           FROM trains t
           JOIN train_details td USING (trainNumber, date)
           ${stopDelayJoin(IN_RANGE)}
          WHERE t.date BETWEEN (? - INTERVAL ? DAY) AND ?
            AND ${dayFilter}
            AND t.detailStatus = 'ok'
            AND t.departureTime IS NOT NULL
          GROUP BY dow, hour`,
        [end, days - 1, end, end, days - 1, end]
      ),
    ]);

    res.set("Cache-Control", cacheFor(end));
    res.json({
      evolution: evoRows.map((r) => ({
        date:         r.date,
        total:        Number(r.total)      || 0,
        canceled:     Number(r.canceled)   || 0,
        delayed:      Number(r.n_delayed)  || 0,
        modified:     Number(r.n_modified) || 0,
        median_delay: medianByDate.has(String(r.date)) ? medianByDate.get(String(r.date)) : null,
      })),
      distribution: {
        d3_5:    Number(distrib.d3_5)    || 0,
        d6_10:   Number(distrib.d6_10)   || 0,
        d11_20:  Number(distrib.d11_20)  || 0,
        d20plus: Number(distrib.d20plus) || 0,
      },
      stations: stationRows.map((r) => ({
        station:       r.station,
        passages:      Number(r.passages)      || 0,
        delayed_stops: Number(r.delayed_stops) || 0,
      })),
      heatmap: heatRows.map((r) => ({
        dow:      Number(r.dow),
        hour:     Number(r.hour),
        total:    Number(r.total)     || 0,
        canceled: Number(r.canceled)  || 0,
        delayed:  Number(r.n_delayed) || 0,
      })),
      byWeekday: dowRows.map((r) => ({
        dow:     r.dow,
        total:   Number(r.total)     || 0,
        canceled: Number(r.canceled) || 0,
        delayed: Number(r.n_delayed) || 0,
      })),
      byBranch: branchDisruptRows.map((r) => ({
        branch:  r.branche,
        label:   BRANCHES[r.branche]?.label || r.branche,
        total:   Number(r.total)     || 0,
        canceled: Number(r.canceled) || 0,
        delayed: Number(r.n_delayed) || 0,
      })),
    });
  } catch (e) { next(e); }
});

/* -------------------------------------------------------------------------- */
/* GET /api/stats/trains-day?date=YYYY-MM-DD                                  */
/* -------------------------------------------------------------------------- */
router.get("/trains-day", async (req, res, next) => {
  try {
    const date = parseDate(req.query.date);
    const [rows] = await pool.query(
      `SELECT t.trainNumber,
              t.mission,
              ${BRANCH_CASE}                        AS branche,
              TIME_FORMAT(t.departureTime, '%H:%i') AS departureTime,
              TIME_FORMAT(t.arrivalTime,   '%H:%i') AS arrivalTime,
              LOWER(t.formation)                    AS formation,
              ts.rollingStock                       AS material,
              IFNULL(td.canceled, 0)                AS canceled,
              IFNULL(td.courseModified, 0)          AS modified,
              CASE WHEN td.isDelayed = 1 AND IFNULL(td.canceled, 0) = 0
                   THEN NULLIF(${EFF_DELAY}, 0)
                   ELSE NULL END                    AS delayMinutes
         FROM trains t
         LEFT JOIN train_sets ts ON ts.trainNumber = t.trainNumber AND ts.date = t.date AND ts.position = 1
         LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
         ${stopDelayJoin(ON_DAY)}
        WHERE t.date = ? AND ${KNOWN_MISSIONS}
        ORDER BY t.departureTime`,
      [date, date]
    );
    res.set("Cache-Control", cacheFor(date));
    res.json(rows.map((r) => {
      const mdir = MISSION_DIR[r.mission] || {};
      return {
        trainNumber:   r.trainNumber,
        mission:       r.mission,
        branch:        r.branche,
        direction:     mdir.direction   || null,
        branchShort:   mdir.branchShort || null,
        departureTime: r.departureTime,
        arrivalTime:   r.arrivalTime,
        formation:     r.formation || null,
        material:      r.material,
        canceled:      !!r.canceled,
        modified:      !!r.modified,
        delayMinutes:  r.delayMinutes != null ? Number(r.delayMinutes) : null,
      };
    }));
  } catch (e) { next(e); }
});

/* -------------------------------------------------------------------------- */
/* GET /api/stats/train-detail?trainNumber=&date=YYYY-MM-DD                   */
/* -------------------------------------------------------------------------- */
router.get("/train-detail", async (req, res, next) => {
  try {
    const date        = parseDate(req.query.date);
    const trainNumber = (req.query.trainNumber || "").trim();
    if (!trainNumber) return res.status(400).json({ error: "trainNumber requis" });

    const [[metaRows], [stops]] = await Promise.all([
      pool.query(
        `SELECT t.trainNumber, t.mission, LOWER(t.formation) AS formation,
                ts.rollingStock AS material,
                IFNULL(td.canceled, 0)       AS canceled,
                IFNULL(td.courseModified, 0) AS modified,
                td.isDelayed,
                ${EFF_DELAY} AS delayMinutes
           FROM trains t
           LEFT JOIN train_sets ts ON ts.trainNumber = t.trainNumber AND ts.date = t.date AND ts.position = 1
           LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
           ${stopDelayJoin("trainNumber = ? AND date = ?")}
          WHERE t.trainNumber = ? AND t.date = ?`,
        [trainNumber, date, trainNumber, date]
      ),
      pool.query(
        `SELECT position, station,
                TIME_FORMAT(scheduledTime, '%H:%i') AS scheduledTime,
                TIME_FORMAT(realTime,      '%H:%i') AS realTime,
                isDelayed, isDeleted
           FROM train_stops
          WHERE trainNumber = ? AND date = ?
          ORDER BY position`,
        [trainNumber, date]
      ),
    ]);

    const meta = metaRows[0];
    if (!meta) return res.status(404).json({ error: "Train introuvable" });

    const mdir = MISSION_DIR[meta.mission] || {};
    res.set("Cache-Control", cacheFor(date));
    res.json({
      trainNumber: meta.trainNumber,
      mission:     meta.mission,
      formation:   meta.formation || null,
      material:    meta.material,
      direction:   mdir.direction   || null,
      branchShort: mdir.branchShort || null,
      canceled:    !!meta.canceled,
      modified:    !!meta.modified,
      delayMinutes: meta.isDelayed && !meta.canceled && meta.delayMinutes
        ? Number(meta.delayMinutes) : null,
      stops: stops.map((s) => ({
        position:      Number(s.position),
        station:       s.station,
        scheduledTime: s.scheduledTime,
        realTime:      s.realTime || null,
        isDelayed:     !!s.isDelayed,
        isDeleted:     !!s.isDeleted,
      })),
    });
  } catch (e) { next(e); }
});

/* -------------------------------------------------------------------------- */
/* GET /api/stats/my-trains?trainNumbers=a,b,c&days=30&end=YYYY-MM-DD          */
/* -------------------------------------------------------------------------- */
// Vue « Mes trains » : en un seul appel, pour chaque numéro suivi, son historique jour par
// jour sur la période et ses successeurs probables s'il ne circule plus.
// Les numéros sont stables d'un jour à l'autre pour un même sillon, mais changent
// au service annuel et souvent le week-end / en travaux.
const TRAIN_NUMBER_RE = /^[0-9A-Za-z]{1,20}$/;
const MAX_MY_TRAINS = 15;

// Historique : une ligne par (train, jour) sur la période.
async function trainHistoryRows(trainNumbers, days, end) {
  const [rows] = await pool.query(
    `SELECT t.trainNumber,
            t.date,
            t.mission,
            ${BRANCH_CASE}                        AS branche,
            t.departureStation,
            t.arrivalStation,
            TIME_FORMAT(t.departureTime, '%H:%i') AS departureTime,
            TIME_FORMAT(t.arrivalTime,   '%H:%i') AS arrivalTime,
            LOWER(t.formation)                    AS formation,
            ts.rollingStock                       AS material,
            t.detailStatus = 'ok'                 AS hasDetail,
            IFNULL(td.canceled, 0)                AS canceled,
            IFNULL(td.courseModified, 0)          AS modified,
            CASE WHEN td.isDelayed = 1 AND IFNULL(td.canceled, 0) = 0
                 THEN NULLIF(${EFF_DELAY}, 0)
                 ELSE NULL END                    AS delayMinutes
       FROM trains t
       LEFT JOIN train_sets ts ON ts.trainNumber = t.trainNumber AND ts.date = t.date AND ts.position = 1
       LEFT JOIN train_details td ON td.trainNumber = t.trainNumber AND td.date = t.date
       ${stopDelayJoin(`trainNumber IN (?) AND ${IN_RANGE}`)}
      WHERE t.trainNumber IN (?) AND t.date BETWEEN (? - INTERVAL ? DAY) AND ?
      ORDER BY t.trainNumber, t.date DESC`,
    [trainNumbers, end, days - 1, end, trainNumbers, end, days - 1, end]
  );
  return rows.map((r) => {
    const mdir = MISSION_DIR[r.mission] || {};
    return {
      trainNumber:      r.trainNumber,
      date:             r.date,
      mission:          r.mission,
      branch:           r.branche,
      direction:        mdir.direction || null,
      departureStation: r.departureStation,
      arrivalStation:   r.arrivalStation,
      departureTime:    r.departureTime,
      arrivalTime:      r.arrivalTime,
      formation:        r.formation || null,
      material:         r.material || null,
      hasDetail:        !!r.hasDetail,
      canceled:         !!r.canceled,
      modified:         !!r.modified,
      delayMinutes:     r.delayMinutes != null ? Number(r.delayMinutes) : null,
    };
  });
}

// Successeurs d'un numéro qui ne circule plus (changement de service, travaux) : trains
// apparus après sa dernière circulation, même gare de départ, ±15 min, mêmes types de jours
// (semaine / samedi / dimanche). Un candidat qui circulait déjà le dernier jour de l'ancien
// train est un voisin (ex. le train du quart d'heure suivant), pas un successeur : exclu.
const DOW_BY_KIND = { weekday: [2, 3, 4, 5, 6], saturday: [7], sunday: [1] }; // DAYOFWEEK MySQL
function dayKind(dow) { return dow === 1 ? "sunday" : dow === 7 ? "saturday" : "weekday"; }
const SUCCESSOR_WINDOW_SEC = 15 * 60;
const SUCCESSOR_LOOKBACK_DAYS = 30;

async function findSuccessors(trainNumber, end) {
  // Profil : 20 dernières circulations prévues jusqu'à `end`.
  const [profile] = await pool.query(
    `SELECT date, mission, departureStation,
            TIME_TO_SEC(TIME(departureTime)) AS depSec,
            DAYOFWEEK(date)                  AS dow
       FROM trains
      WHERE trainNumber = ? AND date <= ?
      ORDER BY date DESC
      LIMIT 20`,
    [trainNumber, end]
  );
  if (!profile.length) return { lastRun: null, candidates: [] };

  const last = profile[0];
  const dows = [...new Set(profile.map((p) => dayKind(Number(p.dow))))].flatMap((k) => DOW_BY_KIND[k]);

  const [rows] = await pool.query(
    `SELECT trainNumber,
            COUNT(*)                                                    AS days,
            SUM(mission = ?) / COUNT(*)                                 AS sameMission,
            CASE WHEN SUM(mission = ?) > 0 THEN ? ELSE MAX(mission) END AS mission,
            MAX(departureStation)                                       AS departureStation,
            MAX(arrivalStation)                                         AS arrivalStation,
            TIME_FORMAT(SEC_TO_TIME(ROUND(AVG(TIME_TO_SEC(TIME(departureTime))))), '%H:%i') AS departureTime,
            AVG(ABS(TIME_TO_SEC(TIME(departureTime)) - ?))             AS diffSec
       FROM trains
      WHERE date > ? AND date <= ?
        AND date > (? - INTERVAL ${SUCCESSOR_LOOKBACK_DAYS} DAY)
        AND departureStation = ?
        AND DAYOFWEEK(date) IN (?)
        AND ABS(TIME_TO_SEC(TIME(departureTime)) - ?) <= ${SUCCESSOR_WINDOW_SEC}
        AND trainNumber NOT IN (SELECT trainNumber FROM trains WHERE date = ?)
      GROUP BY trainNumber
      ORDER BY sameMission DESC, diffSec ASC, days DESC
      LIMIT 3`,
    [
      last.mission, last.mission, last.mission, last.depSec,
      last.date, end, end, last.departureStation, dows, last.depSec, last.date,
    ]
  );

  return {
    lastRun: last.date,
    candidates: rows.map((r) => ({
      trainNumber:      r.trainNumber,
      mission:          r.mission,
      departureStation: r.departureStation,
      arrivalStation:   r.arrivalStation,
      departureTime:    r.departureTime,
      days:             Number(r.days),
      sameMission:      Number(r.sameMission) === 1,
    })),
  };
}

router.get("/my-trains", async (req, res, next) => {
  try {
    const trainNumbers = [...new Set(
      String(req.query.trainNumbers || "").split(",").map((s) => s.trim()).filter(Boolean)
    )];
    if (!trainNumbers.length || trainNumbers.length > MAX_MY_TRAINS || !trainNumbers.every((n) => TRAIN_NUMBER_RE.test(n))) {
      return res.status(400).json({ error: `trainNumbers : 1 à ${MAX_MY_TRAINS} numéros valides, séparés par des virgules` });
    }
    const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
    const end  = parseDate(req.query.end);
    const route = parseRoute(req.query);

    const [historyRows, successors, stopRows] = await Promise.all([
      trainHistoryRows(trainNumbers, days, end),
      Promise.all(trainNumbers.map((n) => findSuccessors(n, end))),
      route ? routeStopRows(trainNumbers, days, end, route) : [],
    ]);

    // Arrêts aux deux gares du trajet, par (train, jour).
    const stopsByDay = new Map();
    for (const s of stopRows) {
      const key = `${s.trainNumber}|${s.date}`;
      if (!stopsByDay.has(key)) stopsByDay.set(key, {});
      stopsByDay.get(key)[s.station] = s;
    }

    const trains = Object.fromEntries(trainNumbers.map((n, i) => [n, { days: [], successor: successors[i] }]));
    for (const { trainNumber, ...day } of historyRows) {
      if (route) day.route = routeLeg(stopsByDay.get(`${trainNumber}|${day.date}`), route, day.delayMinutes);
      trains[trainNumber]?.days.push(day);
    }

    res.set("Cache-Control", cacheFor(end));
    res.json(route ? { route, trains } : { trains });
  } catch (e) { next(e); }
});

/* ── Trajet personnalisé : gares de montée / descente de l'usager ─────────── */
// Valable dans les deux sens (voir routeLeg). Les noms viennent de /stations.
const STATION_MAX_LEN = 100;
function parseStation(v) {
  const s = String(v || "").trim();
  return s && s.length <= STATION_MAX_LEN ? s : null;
}
function parseRoute(query) {
  const from = parseStation(query.from);
  const to   = parseStation(query.to);
  return from && to && from !== to ? { from, to } : null;
}

// Arrêts des trains suivis aux deux gares du trajet, sur la période.
async function routeStopRows(trainNumbers, days, end, { from, to }) {
  const [rows] = await pool.query(
    `SELECT trainNumber, date, station, position,
            TIME_FORMAT(scheduledTime, '%H:%i') AS scheduledTime,
            TIME_FORMAT(realTime,      '%H:%i') AS realTime,
            isDelayed, isDeleted
       FROM train_stops
      WHERE trainNumber IN (?) AND ${IN_RANGE} AND station IN (?, ?)`,
    [trainNumbers, end, days - 1, end, from, to]
  );
  return rows;
}

/* -------------------------------------------------------------------------- */
/* GET /api/stats/stations                                                     */
/* -------------------------------------------------------------------------- */
// Gares desservies ces 30 derniers jours (noms tels qu'enregistrés dans train_stops).
router.get("/stations", async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT DISTINCT station
         FROM train_stops
        WHERE date >= (CURDATE() - INTERVAL 30 DAY) AND station IS NOT NULL AND station <> ''
        ORDER BY station`
    );
    res.set("Cache-Control", "public, max-age=86400");
    res.json(rows.map((r) => r.station));
  } catch (e) { next(e); }
});

/* -------------------------------------------------------------------------- */
/* GET /api/stats/route-trains?from=&to=&end=YYYY-MM-DD                         */
/* -------------------------------------------------------------------------- */
// Trains qui desservent `from` puis `to` (dans cet ordre), avec leur horaire habituel aux
// deux gares — pour le sélecteur de « Mes trains ». Fenêtre : 14 jours jusqu'à `end`,
// mêmes types de jours que `end` (semaine / samedi / dimanche). Seuls les trains vus lors
// des derniers jours de ce type sont gardés, pour ne pas mêler l'ancienne grille
// (ex. avant un changement de service) à la nouvelle.
const ROUTE_TRAINS_WINDOW_DAYS = 14;

function shiftDate(dateStr, n) {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

router.get("/route-trains", async (req, res, next) => {
  try {
    const route = parseRoute(req.query);
    if (!route) return res.status(400).json({ error: "from et to requis (deux gares différentes)" });
    const end  = parseDate(req.query.end);
    const kind = dayKind(new Date(end + "T12:00:00Z").getUTCDay() + 1); // getUTCDay 0 = dim. ; DAYOFWEEK 1 = dim.

    const [rows] = await pool.query(
      `SELECT a.trainNumber,
              MAX(t.mission) AS mission,
              COUNT(*)       AS days,
              MAX(a.date)    AS lastDate,
              TIME_FORMAT(SEC_TO_TIME(ROUND(AVG(TIME_TO_SEC(a.scheduledTime)))), '%H:%i') AS boardTime,
              TIME_FORMAT(SEC_TO_TIME(ROUND(AVG(TIME_TO_SEC(b.scheduledTime)))), '%H:%i') AS alightTime
         FROM train_stops a
         JOIN train_stops b ON b.trainNumber = a.trainNumber AND b.date = a.date
                           AND b.station = ? AND b.position > a.position
         JOIN trains t ON t.trainNumber = a.trainNumber AND t.date = a.date
        WHERE a.station = ?
          AND a.date BETWEEN (? - INTERVAL ${ROUTE_TRAINS_WINDOW_DAYS - 1} DAY) AND ?
          AND DAYOFWEEK(a.date) IN (?)
        GROUP BY a.trainNumber
        ORDER BY boardTime`,
      [route.to, route.from, end, end, DOW_BY_KIND[kind]]
    );

    const latest = rows.reduce((m, r) => (r.lastDate > m ? r.lastDate : m), "");
    const cutoff = latest ? shiftDate(latest, -3) : "";

    res.set("Cache-Control", cacheFor(end));
    res.json({
      ...route,
      dayKind: kind,
      trains: rows
        .filter((r) => !cutoff || r.lastDate >= cutoff)
        .map((r) => ({
          trainNumber: r.trainNumber,
          mission:     r.mission,
          branch:      MISSION_DIR[r.mission]?.branchShort || null, // (pas de BRANCH_CASE : GROUP BY strict MySQL 8)
          boardTime:   r.boardTime,
          alightTime:  r.alightTime,
          days:        Number(r.days),
        })),
    });
  } catch (e) { next(e); }
});

function cacheFor(date) {
  const ageDays = (Date.now() - new Date(date + "T12:00:00").getTime()) / 86_400_000;
  if (ageDays < 1)  return "public, max-age=60";       // aujourd'hui : 1 min
  if (ageDays < 3)  return "public, max-age=300";      // 48h : 5 min (collecte en cours)
  if (ageDays < 8)  return "public, max-age=3600";     // semaine : 1h
  return "public, max-age=86400";                      // plus ancien : 24h
}

module.exports = router;
