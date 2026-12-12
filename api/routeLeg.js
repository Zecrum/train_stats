"use strict";
// Trajet personnalisé (« Mes trains ») : à partir des arrêts d'un train un jour donné,
// calcule le tronçon entre la gare de montée et la gare de descente de l'usager.
// Le trajet vaut dans les deux sens : si le train passe par `to` avant `from`
// (trajet retour du soir), on monte à `to` et on descend à `from`.

// "HH:MM" → minutes ; écart b - a en minutes, en gérant le passage de minuit.
function toMin(hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
}
function minutesBetween(a, b) {
  let d = toMin(b) - toMin(a);
  if (d < -720) d += 1440;
  if (d > 720) d -= 1440;
  return d;
}

/**
 * @param stops  { [station]: { position, scheduledTime: "HH:MM", realTime: "HH:MM"|null, isDelayed, isDeleted } }
 * @param route  { from, to } — gares choisies par l'usager
 * @param trainDelay retard du train (min) — repli si l'arrêt est marqué en retard sans heure réelle
 * @returns null si le train ne passe pas par les deux gares, sinon le tronçon
 */
function routeLeg(stops, { from, to }, trainDelay = null) {
  const a = stops?.[from];
  const b = stops?.[to];
  if (!a || !b) return null;
  const [board, alight] = a.position < b.position ? [a, b] : [b, a];
  const delay = alight.realTime
    ? Math.max(0, minutesBetween(alight.scheduledTime, alight.realTime))
    : alight.isDelayed ? trainDelay : 0;
  return {
    board:      board === a ? from : to,
    alight:     alight === a ? from : to,
    boardTime:  board.scheduledTime,
    alightTime: alight.scheduledTime,
    alightReal: alight.realTime || null,
    delay,                                         // minutes de retard à la gare de descente (null = inconnu)
    skipped:    !!(board.isDeleted || alight.isDeleted), // l'une des deux gares n'est pas desservie ce jour-là
  };
}

module.exports = { routeLeg, minutesBetween };
