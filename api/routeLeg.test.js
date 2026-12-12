"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { routeLeg, minutesBetween } = require("./routeLeg");

const route = { from: "Rosny-Bois-Perrier", to: "Haussmann Saint-Lazare" };
const stop = (position, scheduledTime, o = {}) => ({
  position, scheduledTime, realTime: null, isDelayed: 0, isDeleted: 0, ...o,
});

test("minutesBetween gère le passage de minuit", () => {
  assert.equal(minutesBetween("07:10", "07:14"), 4);
  assert.equal(minutesBetween("23:58", "00:03"), 5);
  assert.equal(minutesBetween("00:03", "23:58"), -5);
});

test("trajet aller : retard mesuré à la gare de descente", () => {
  const leg = routeLeg({
    "Rosny-Bois-Perrier":     stop(5, "07:12"),
    "Haussmann Saint-Lazare": stop(9, "07:31", { realTime: "07:37", isDelayed: 1 }),
  }, route);
  assert.deepEqual(leg, {
    board: "Rosny-Bois-Perrier", alight: "Haussmann Saint-Lazare",
    boardTime: "07:12", alightTime: "07:31", alightReal: "07:37",
    delay: 6, skipped: false,
  });
});

test("trajet retour (destination avant la gare de départ) : sens inversé", () => {
  const leg = routeLeg({
    "Haussmann Saint-Lazare": stop(2, "18:05"),
    "Rosny-Bois-Perrier":     stop(6, "18:24"),
  }, route);
  assert.equal(leg.board, "Haussmann Saint-Lazare");
  assert.equal(leg.alight, "Rosny-Bois-Perrier");
  assert.equal(leg.delay, 0);
});

test("train qui ne passe pas par les deux gares → null", () => {
  assert.equal(routeLeg({ "Rosny-Bois-Perrier": stop(5, "07:12") }, route), null);
  assert.equal(routeLeg(undefined, route), null);
});

test("arrêt supprimé → skipped ; retard inconnu → repli sur le retard du train", () => {
  const leg = routeLeg({
    "Rosny-Bois-Perrier":     stop(5, "07:12", { isDeleted: 1 }),
    "Haussmann Saint-Lazare": stop(9, "07:31", { isDelayed: 1 }),
  }, route, 8);
  assert.equal(leg.skipped, true);
  assert.equal(leg.delay, 8);
});

test("arrivée en avance → retard 0", () => {
  const leg = routeLeg({
    "Rosny-Bois-Perrier":     stop(5, "07:12"),
    "Haussmann Saint-Lazare": stop(9, "07:31", { realTime: "07:30" }),
  }, route);
  assert.equal(leg.delay, 0);
});
