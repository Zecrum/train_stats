"use strict";
// Filtre « type de jour » des stats de période : semaine (lun.–ven. hors fériés) ou
// week-end & fériés (les jours fériés circulent avec l'offre du dimanche sur le RER E).

const DAY_TYPES = ["all", "weekday", "weekend"];
function parseDayType(v) { return DAY_TYPES.includes(v) ? v : "all"; }

function iso(y, m, d) {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}

// Dimanche de Pâques (algorithme de Meeus/Jones/Butcher, calendrier grégorien).
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

// Jours fériés légaux en métropole (hors Alsace-Moselle), au format YYYY-MM-DD.
function frenchHolidays(y) {
  const { month, day } = easter(y);
  const plus = (n) => iso(y, month, day + n);
  return [
    iso(y, 1, 1), plus(1), iso(y, 5, 1), iso(y, 5, 8), plus(39), plus(50),
    iso(y, 7, 14), iso(y, 8, 15), iso(y, 11, 1), iso(y, 11, 11), iso(y, 12, 25),
  ].sort();
}

// Fériés compris dans [end - (days - 1), end].
function holidaysInRange(end, days) {
  const endD = new Date(end + "T00:00:00Z");
  const start = new Date(endD.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const out = [];
  for (let y = Number(start.slice(0, 4)); y <= endD.getUTCFullYear(); y++) {
    for (const h of frenchHolidays(y)) if (h >= start && h <= end) out.push(h);
  }
  return out;
}

// Condition SQL sur la colonne de date `col` (sans placeholder : les dates sont générées ici,
// au format YYYY-MM-DD, jamais issues de la requête HTTP). "all" → "1 = 1".
function dayTypeWhere(dayType, end, days, col = "t.date") {
  if (dayType === "all") return "1 = 1";
  const hol = holidaysInRange(end, days);
  const list = hol.map((h) => `'${h}'`).join(",");
  if (dayType === "weekday") {
    return `DAYOFWEEK(${col}) BETWEEN 2 AND 6${hol.length ? ` AND ${col} NOT IN (${list})` : ""}`;
  }
  return `(DAYOFWEEK(${col}) IN (1, 7)${hol.length ? ` OR ${col} IN (${list})` : ""})`;
}

module.exports = { DAY_TYPES, parseDayType, frenchHolidays, holidaysInRange, dayTypeWhere };
