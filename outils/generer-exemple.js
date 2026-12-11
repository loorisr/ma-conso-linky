// Génère deux exports EDF fictifs (index HP/HC et puissances 30 min) sur 3 ans, dans exemples/.
// La consommation suit les vraies températures de Lyon (Open-Meteo) pour que le graphique de température soit réaliste.
// Usage : node outils/generer-exemple.js [date de fin AAAA-MM-JJ]
'use strict';
const fs = require('fs'), path = require('path');
const DAY = 86400000, out = path.join(__dirname, '..', 'exemples');
const end = Date.parse((process.argv[2] || new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10)) + 'T00:00:00Z') / DAY;
const start = end - 3 * 365 + 1;
const iso = n => new Date(n * DAY).toISOString().slice(0, 10), fr = n => iso(n).split('-').reverse().join('/');
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => rnd() + rnd() + rnd() + rnd() - 2;

(async () => {
  const r = await fetch(`https://archive-api.open-meteo.com/v1/archive?latitude=45.76&longitude=4.84&start_date=${iso(start)}&end_date=${iso(end)}&daily=temperature_2m_mean&timezone=Europe%2FParis`);
  if (!r.ok) throw new Error('Open-Meteo : ' + r.status);
  const j = await r.json(), temp = {};
  j.daily.time.forEach((t, i) => { temp[t] = j.daily.temperature_2m_mean[i]; });

  // Répartition du chauffage dans la journée (48 demi-heures) : réduit la nuit, plus fort le matin et le soir.
  const heatW = Array.from({ length: 48 }, (_, i) => { const h = i / 2; return h < 5.5 ? 0.6 : h < 9 ? 1.5 : h < 17 ? 0.8 : h < 23 ? 1.4 : 0.7; });
  const heatSum = heatW.reduce((a, b) => a + b, 0);
  const days = [];
  for (let d = start; d <= end; d++) {
    const D = iso(d), m = +D.slice(5, 7), dd = +D.slice(8, 10), wd = (new Date(d * DAY).getUTCDay() + 6) % 7, we = wd >= 5;
    const t = temp[D] ?? 12, away = (m === 8 && dd >= 3 && dd <= 19) || (m === 2 && dd >= 14 && dd <= 20 && D.startsWith('2025'));
    const year = (d - start) / 365, slope = year < 2 ? 2.5 : 2.1;      // dernière année : meilleure isolation
    const heatKwh = Math.max(0, 16.5 - t) * slope * (away ? 0.25 : 1) * (1 + gauss() * 0.08);
    const w = [];
    for (let i = 0; i < 48; i++) {
      const h = i / 2; let p = 160 + 60 * (m >= 6 && m <= 8 ? 1.4 : 1);   // veille + froid
      if (!away) {
        if (!we && h >= 6.5 && h < 8.5) p += 450;
        if (we && h >= 8 && h < 13) p += 500;
        if ((we || wd === 2) && h >= 12 && h < 13.5) p += 900;
        if (h >= 18 && h < 23) p += 550;
        if (h >= 19 && h < 20.5) p += 1300;                                 // cuisine
        if (h >= 23 || h < 1.5) p += m >= 5 && m <= 9 ? 1300 : 2200;        // ballon d'eau chaude en heures creuses
        if (h >= 23.5 && we && (i % 3 === 0)) p += 1800;                    // lave-linge programmé
      }
      p += heatKwh * 1000 / (heatSum / 2) * heatW[i] / 2 * 2;               // kWh -> W moyen sur la demi-heure
      w.push(Math.max(80, Math.round(p * (1 + gauss() * 0.18))));
    }
    days.push({ d, w });
  }

  // Fichier 30 min, comme EDF : jours du plus récent au plus ancien, 00:00 (fin du jour) puis 23:30 ... 00:30.
  const L = ['', 'Récapitulatif de mes puissances atteintes en W', '', 'Date et heure de relève par le distributeur;Puissance atteinte (W);Nature de la donnée', ''];
  for (const { d, w } of [...days].reverse()) {
    L.push(fr(d) + ';;');
    for (let i = 47; i >= 0; i--) { const mins = (i + 1) * 30 % 1440; L.push(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${mins % 60 ? '30' : '00'}:00;${w[i]};Réelle`); }
  }
  // Index : relevé au début de chaque jour. HC de 23 h à 7 h.
  let hc = 18500, hp = 31200; const I = [];
  for (const { d, w } of days) {
    I.push([fr(d), Math.floor(hc), Math.floor(hp)]);
    w.forEach((p, i) => { const k = p / 2000, h = i / 2; if (h >= 23 || h < 7) hc += k; else hp += k; });
  }
  I.push([fr(end + 1), Math.floor(hc), Math.floor(hp)]);
  const X = ['', 'Récapitulatif de mes index', '', "Date de relevé de l'index;Type d'index;Index Heures Creuses (kWh);Index Heures Pleines (kWh)", '',
    ...I.reverse().map(r => `${r[0]};Index transmis par le distributeur;${r[1]};${r[2]}`)];
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'mes-puissances-atteintes-30min-exemple.csv'), Buffer.from(L.join('\r\n') + '\r\n', 'latin1'));
  fs.writeFileSync(path.join(out, 'mes-index-elec-exemple.csv'), Buffer.from(X.join('\r\n') + '\r\n', 'latin1'));
  console.log(`exemples/ : ${days.length} jours, du ${fr(start)} au ${fr(end)}, ${Math.round(hc + hp - 49700)} kWh.`);
})().catch(e => { console.error(e.message); process.exit(1); });
