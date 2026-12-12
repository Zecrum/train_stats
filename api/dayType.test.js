"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseDayType, frenchHolidays, holidaysInRange, dayTypeWhere } = require("./dayType");

test("jours fériés 2027 (Pâques le 28 mars)", () => {
  assert.deepEqual(frenchHolidays(2027), [
    "2027-01-01", "2027-03-29", "2027-05-01", "2027-05-06", "2027-05-08", "2027-05-17",
    "2027-07-14", "2027-08-15", "2027-11-01", "2027-11-11", "2027-12-25",
  ]);
});

test("Pâques 2026 (5 avril) : lundi de Pâques, Ascension, Pentecôte", () => {
  const h = frenchHolidays(2026);
  for (const d of ["2026-04-06", "2026-05-14", "2026-05-25"]) assert.ok(h.includes(d), d);
});

test("fériés d'une période à cheval sur deux années", () => {
  assert.deepEqual(holidaysInRange("2027-01-05", 30), ["2026-12-25", "2027-01-01"]);
  assert.deepEqual(holidaysInRange("2026-12-10", 30), ["2026-11-11"]);
});

test("type de jour inconnu → tous les jours", () => {
  assert.equal(parseDayType("weekday"), "weekday");
  assert.equal(parseDayType("1; DROP TABLE trains"), "all");
  assert.equal(parseDayType(undefined), "all");
  assert.equal(dayTypeWhere("all", "2026-12-10", 30), "1 = 1");
});

test("filtre SQL semaine / week-end avec et sans férié", () => {
  assert.equal(
    dayTypeWhere("weekday", "2026-12-10", 30),
    "DAYOFWEEK(t.date) BETWEEN 2 AND 6 AND t.date NOT IN ('2026-11-11')"
  );
  assert.equal(
    dayTypeWhere("weekend", "2026-12-10", 30),
    "(DAYOFWEEK(t.date) IN (1, 7) OR t.date IN ('2026-11-11'))"
  );
  assert.equal(dayTypeWhere("weekend", "2026-12-10", 7), "(DAYOFWEEK(t.date) IN (1, 7))");
});
